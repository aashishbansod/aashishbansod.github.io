"use client";

import { useSearchParams } from "next/navigation";
import { OperationsHeader, EnrollmentFilters } from "../EnrollmentControls";
import {
  Suspense,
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
type Action = "approve" | "reject" | "regenerate-credentials" | "sync-enrollment";

interface EnrollmentSync {
  eligible?: boolean;
  canSync?: boolean;
  required?: boolean;
  synchronized?: boolean;
  requiresReason?: boolean;
  reasons?: string[];
  blockers?: string[];
}

interface CredentialRecovery {
  eligible?: boolean;
  canRegenerate?: boolean;
  credentialReissueRequired?: boolean;
  validityPolicy?: string;
  validUntil?: string;
  reasons?: string[];
  preservesInternId?: boolean;
  requiresReason?: boolean;
}

interface ReviewEligibility {
  dateOfBirthRecorded?: boolean;
  expectedReviewHours?: number;
  domainVerified?: boolean;
  applicationDomain?: string;
  passingMarks?: number;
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
  flowVersion?: number;
  applicantId?: string;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  selectionAssessmentId?: string;
  selectionAttemptId?: string;
  enrollmentId?: string;
  enrolledDomain?: string;
  enrollmentSync?: EnrollmentSync | null;
  credentialRecovery?: CredentialRecovery;
  reviewEligibility?: ReviewEligibility;
  internshipApplicationAllowed?: boolean;
  internshipId?: string;
  dashboardCredentialsExpiresAt?: string;
  dashboardCredentialsGeneratedAt?: string;
  dashboardCredentialsRegeneratedAt?: string;
  dashboardCredentialsRegenerationCount?: number;
  dashboardCredentialsRegeneratedBy?: string;
  dashboardSessionVersion?: number;
  dashboardAccountLocked?: boolean;
  paymentCompletedAt?: string;
  id: string;
  studentId?: string;
  applicationId?: string;
  applicationDate?: string;
  fullName?: string;
  name?: string;
  email?: string;
  phone?: string;
  collegeName?: string; university?: string; course?: string; branchStream?: string;
  dateOfBirth?: string;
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
  reviewDeadlineAt?: string | null;
  reviewOverdue?: boolean;
  paymentReviewQueuedAt?: string;
  paymentVerificationSource?: string;
  paymentGatewayOrderStatus?: string;
  paymentGatewayPaymentStatus?: string;
  paymentReconciliationRequired?: boolean;
  paymentRefundAmount?: number;
  studentOpsApprovalStatus?: string;
  studentOpsApprovedBy?: string;
  studentOpsApprovedByName?: string;
  operationsApprovedBy?: string;
  operationsApprovedAt?: string;
  operationsSyncStatus?: string;
  dashboardMustChangePassword?: boolean;
  studentOpsApprovedAt?: string;
  studentOpsRejectionReason?: string;
  dashboardStudentId?: string;
  internId?: string;
  dashboardStatus?: string;
  dashboardCredentialsGenerated?: boolean;
  dashboardCredentialsEmailSent?: boolean;
  dashboardCredentialDispatch?: string;
  dashboardCredentialsEmailSentAt?: string;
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
  data?: Partial<Queue> & { reviewSynchronized?: boolean; provisioning?: Provisioning; credentialsSent?: boolean; credentialRecovery?: CredentialRecovery; enrollmentSync?: EnrollmentSync; student?: Student };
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

function formatBirthDate(value?: string): string {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" }).format(date) : "Not recorded";
}

function sameOptionalDate(a?: string, b?: string): boolean {
  return (!a && !b) || sameDate(a, b);
}

function sameDate(a?: string, b?: string): boolean {
  const first = Date.parse(a || "");
  return Number.isFinite(first) && first === Date.parse(b || "");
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
  return student.enrolledDomain || student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain || student.applicationDomain || "Not selected";
}

function studentName(student: Student): string {
  return student.fullName || student.name || "Unnamed student";
}

function reviewStatus(student: Student): string {
  return normalize(student.studentOpsApprovalStatus) || "unknown";
}

function domainKey(value: unknown): string {
  return normalize(value).normalize("NFKC").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function selectionIdentityValid(student: Student): boolean {
  if (student.flowVersion !== 2) return student.flowVersion === undefined || student.flowVersion === 1;
  const applicationDomain = domainKey(student.applicationDomain);
  const assessmentDomain = domainKey(student.selectionAssessmentDomain);
  const domain = applicationDomain || assessmentDomain;
  const selectedDomain = domainKey(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain);
  const score = student.assessmentScore;
  const threshold = student.assessmentPassingScore;
  return Boolean(domain && student.applicantId && student.applicationId &&
    /^[a-f0-9]{24}$/i.test(student.selectionAssessmentId || "") &&
    /^[a-f0-9]{24}$/i.test(student.selectionAttemptId || "") &&
    domain === assessmentDomain && domain === selectedDomain &&
    student.reviewEligibility?.domainVerified === true && typeof score === "number" && Number.isInteger(score) &&
    typeof threshold === "number" && Number.isInteger(threshold) && threshold >= 1 && score >= threshold &&
    student.reviewEligibility.passingMarks === threshold);
}

function independentInternIdentity(student: Student): boolean {
  const intern = normalize(student.dashboardStudentId || student.internId);
  const applicant = normalize(student.applicantId);
  if (!intern || !applicant || intern === applicant || !/^cnt-(?!app(?:licant)?-)[a-z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(intern) || intern === normalize(student.studentId)) return false;
  return !student.dashboardStudentId || !student.internId ||
    normalize(student.dashboardStudentId) === normalize(student.internId);
}

function verifiedPayment(student: Student): boolean {
  return normalize(student.paymentStatus) === "paid" &&
    student.reviewEligibility?.paymentEvidencePresent === true &&
    student.paymentReconciliationRequired !== true &&
    (student.paymentRefundAmount === undefined || student.paymentRefundAmount === 0);
}

function getChecks(student: Student) {
  const evidence = student.reviewEligibility;
  return [
    { label: "Main Admin approval", passed: evidence?.mainAdminApproved === true },
    { label: "Verified email", passed: evidence?.emailVerified === true },
    { label: "Domain and selection identity", passed: selectionIdentityValid(student) },
    { label: "Date of birth verification", passed: student.flowVersion !== 2 || evidence?.dateOfBirthRecorded === true },
    { label: "Assessment qualification", passed: evidence?.assessmentPassed === true },
    { label: "Internship plan validation", passed: evidence?.validPlan === true },
    { label: "Payment verification evidence", passed: verifiedPayment(student) },
    { label: "Pending Operations review", passed: evidence?.pendingReview === true },
    { label: "Internship enrollment authorization", passed: student.internshipApplicationAllowed === true },
  ];
}

function canReview(student: Student, action: "approve" | "reject"): boolean {
  return reviewStatus(student) === "pending" && student.flowVersion === 2 && verifiedPayment(student) && !student.dashboardStudentId && !student.internId && student.dashboardCredentialsGenerated !== true && student.dashboardLoginEnabled !== true && selectionIdentityValid(student) && student.reviewEligibility?.reconciliationRequired === false && student.reviewEligibility?.eligible === true &&
    student.internshipApplicationAllowed === true &&
    (action === "approve" ? student.reviewEligibility.canApprove === true : student.reviewEligibility.canReject === true);
}

function canRecover(student: Student): boolean {
  return reviewStatus(student) === "approved" && independentInternIdentity(student) && Number.isFinite(Date.parse(student.internshipEndsAt || "")) && Date.parse(student.internshipEndsAt || "") > Date.now() && student.credentialRecovery?.eligible === true && student.credentialRecovery.canRegenerate === true && student.credentialRecovery.preservesInternId === true && student.credentialRecovery.requiresReason === true && /^CNT-[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(student.dashboardStudentId || "");
}

function canSyncStudent(student: Student): boolean {
  const sync = student.enrollmentSync;
  return (reviewStatus(student) === "approved" || (student.flowVersion === 2 && reviewStatus(student) === "pending")) && sync?.eligible === true && sync.canSync === true && sync.required === true && sync.synchronized === false && sync.requiresReason === true;
}

function blockerMessage(code: string): string {
  const messages: Record<string, string> = {
    DATE_OF_BIRTH_REQUIRED: "A valid date of birth must be recorded before onboarding.",
    APPLICATION_ENROLLMENT_MISMATCH: "The Main Admin application and enrollment records require synchronization.",
    ASSESSMENT_IDENTITY_MISMATCH: "The approved application and official assessment identity do not match.",
    PAYMENT_SELECTION_IDENTITY_MISMATCH: "Payment does not match the official selection attempt. Request reconciliation.",
    ENROLLMENT_SYNC_REQUIRED: "Enrollment records do not match. Use authorized synchronization if eligible, or request Main Admin review.",
    APPLICANT_CREDENTIALS_EXPIRED: "Applicant access has expired. Verified payment and admission eligibility must be reviewed independently by the server.",
    INITIAL_CREDENTIALS_EXPIRED: "Stored dashboard credential validity requires enrollment synchronization.",
    ENROLLMENT_SYNC_BLOCKED: "Synchronization requires additional administrator review.",
    OPERATIONS_STATE_CONFLICT: "Conflicting enrollment identity or security state requires Main Admin review.",
    OPERATIONS_RECORD_MISSING: "The Student Operations record is missing.",
    OPERATIONS_APPROVAL_REQUIRED: "Student Operations approval evidence is missing or inconsistent.",
    CREDENTIAL_RECOVERY_NOT_REQUIRED: "Credentials have not been provisioned for this enrollment.",
    EMAIL_NOT_VERIFIED: "Verified email evidence is required. Ask Main Admin to review the existing verification record.",
    ENROLLMENT_REVIEW_REQUIRED: "The enrollment or dashboard state requires an authorized review.",
    PERMANENT_ID_REQUIRED: "A verified permanent Intern ID is required.",
    INSUFFICIENT_PERMISSIONS: "Your account lacks the required Main Admin delegated permissions.",
    APPLICATION_ALREADY_REVIEWED: "This application has already been reviewed.",
    INCOMPLETE_PROFILE: "Required contact or education details are missing.",
    DASHBOARD_ALREADY_PROVISIONED: "Dashboard credentials have already been provisioned.",
  };
  return messages[code] ?? code.replace(/_/g, " ");
}

function CredentialValidity({ student }: { student: Student }) {
  const end = Date.parse(student.internshipEndsAt || "");
  const recordedEnd = Date.parse(student.dashboardCredentialsExpiresAt || "");
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const updateNow = () => setNow(Date.now());
    const initialUpdate = window.setTimeout(updateNow, 0);
    const interval = window.setInterval(updateNow, 60_000);

    return () => {
      window.clearTimeout(initialUpdate);
      window.clearInterval(interval);
    };
  }, []);
  const active = Number.isFinite(end) && now !== null && end > now;
  const consistent = Number.isFinite(end) && end === recordedEnd;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Dashboard credential lifecycle</p>
        <Status value={!Number.isFinite(end) || now === null ? "unverified" : !active ? "expired" : !consistent ? "sync_required" : student.dashboardLoginEnabled === true && student.dashboardAccountLocked !== true && student.dashboardCredentialsGenerated === true && student.dashboardCredentialsEmailSent === true && student.dashboardStatus === "active" && student.operationsSyncStatus === "synced" && student.enrollmentSync?.synchronized === true ? "active" : "restricted"} />
      </div>
      <p className="mt-2 text-sm text-slate-600">Access ends with the internship on {formatDate(student.internshipEndsAt)} IST.</p>
      <p className="mt-2 text-xs text-slate-500">{student.dashboardMustChangePassword === true ? "Password change required on next sign-in." : student.dashboardMustChangePassword === false ? "Initial password change completed." : "Password change status not confirmed."}</p>
      {Number.isFinite(end) && !consistent && <p className="mt-2 text-xs font-medium text-amber-800">Stored credential validity differs from the internship end. Request authorized enrollment synchronization before relying on access.</p>}
    </div>
  );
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
    "verified",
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
  return <Suspense fallback={<div className="m-4 h-36 animate-pulse rounded-xl bg-slate-100"/>}><Applications/></Suspense>;
}

function Applications() {
  const status = useSearchParams().get("status");
  const confirmation = useRef<HTMLFormElement>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [reviewer, setReviewer] = useState<Reviewer | null>(null);
  const [domain, setDomain] = useState("");
  const [sort, setSort] = useState("newest");
  const [planFilter, setPlanFilter] = useState("");
  const [filter, setFilter] = useState<Filter>(status === "approved" || status === "rejected" || status === "all" ? status : "pending");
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

  const canApprove = reviewer?.mainAdminApproved === true && reviewer.readOnly !== true && permissions?.applications === true && permissions?.reviewVerifiedPayments === true && permissions?.approveInternships === true && permissions?.generateDashboardCredentials === true;
  const canReject = reviewer?.mainAdminApproved === true && reviewer.readOnly !== true && permissions?.applications === true && permissions?.reviewVerifiedPayments === true && permissions?.rejectInternships === true;

  const canRegenerate = reviewer?.mainAdminApproved === true && reviewer.readOnly !== true && permissions?.applications === true && permissions?.reviewVerifiedPayments === true && permissions?.generateDashboardCredentials === true;

  const canSync = reviewer?.mainAdminApproved === true && reviewer.readOnly !== true && permissions?.applications === true && permissions?.reviewVerifiedPayments === true && permissions?.syncEnrollment === true;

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
        setAction(null);
        setConfirmed(false);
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
        if (domain) params.set("domain", domain);
        params.set("sort", sort);
        if (planFilter) params.set("internshipPlanCode", planFilter);

        if (filter !== "all") {
          params.set("studentOpsApprovalStatus", filter);
        }

        const result = await request(`${API}?${params}`, {
          signal: controller.signal,
        });

        if (sequence !== sequenceRef.current) return;

        const data = result.data ?? result;
        const authorizedReviewer = data.reviewer ?? data.administrator;
        const granted = authorizedReviewer?.effectivePermissions ?? authorizedReviewer?.permissions;
        if (authorizedReviewer?.mainAdminApproved !== true || granted?.applications !== true || granted?.reviewVerifiedPayments !== true) {
          throw new Error("Main Admin authorization could not be confirmed.");
        }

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
        setReviewer(authorizedReviewer);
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
    [filter, page, query, domain, planFilter, sort],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.normalize("NFKC").trim().slice(0, 120));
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
    if (selected || submitting || submissionRef.current) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !submissionRef.current) {
        void load(true);
      }
    }, 60000);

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

  useEffect(() => {
    if (action) dialogRef.current?.querySelector("form")?.scrollIntoView({ block: "nearest" });
  }, [action]);

  useEffect(() => {
    if (action) confirmation.current?.scrollIntoView({block:"start"});
  }, [action]);

  function rowActions(student: Student) {
    const pending = reviewStatus(student) === "pending";
    const approved = reviewStatus(student) === "approved";
    return <div className="flex flex-wrap gap-2">
      <button type="button" className={buttonClass} disabled={busy || Boolean(error)} onClick={() => openStudent(student)}>View details</button>
      {pending && canApprove && <button type="button"
        className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
        disabled={busy || Boolean(error) || !canReview(student, "approve") || !getChecks(student).every(check => check.passed)}
        onClick={() => openStudent(student, "approve")}>Approve</button>}
      {approved && canRegenerate && <button type="button"
        className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40"
        disabled={busy || Boolean(error) || !canRecover(student)}
        onClick={() => openStudent(student, "regenerate-credentials")}>Resend credentials</button>}
    </div>;
  }

  function openStudent(student: Student, next: Action | null = null) {
    setSelected(student);
    setAction(next);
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
    if (submissionRef.current || busy || error || !selected) return;
    setAction(next);
    setReason("");
    setConfirmed(false);
    setActionError("");
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selected || !action || submissionRef.current || busy || error) return;

    setActionError("");

    if (!confirmed) {
      setActionError("Confirm the review decision before continuing.");
      return;
    }

    if ((action === "approve" || action === "reject") && reviewStatus(selected) !== "pending") {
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

    if (action === "regenerate-credentials" && (!canRegenerate || !canRecover(selected))) {
      setActionError("Credential recovery is not authorized by the latest server eligibility check.");
      return;
    }

    if (action === "sync-enrollment" && (!canSync || !canSyncStudent(selected))) {
      setActionError("Enrollment synchronization is not authorized by the latest server eligibility check.");
      return;
    }

    const cleanReason = reason.normalize("NFKC").trim();

    if (action !== "approve") {
      if (action === "reject" && (!canReject || !canReview(selected, "reject"))) {
        setActionError("Internship rejection permission is required.");
        return;
      }

      if (
        cleanReason.length < 10 ||
        cleanReason.length > 500 ||
        /[\u0000-\u001F\u007F]/.test(cleanReason)
      ) {
        setActionError(
          "Enter a valid single-line decision reason of 10–500 characters.",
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
          ...(action !== "approve" ? { reason: cleanReason } : {}),
        }),
      });

      if (action === "sync-enrollment") {
        const sync = result.data?.enrollmentSync;
        const updated = result.data?.student;
        const pending = reviewStatus(selected) === "pending";
        const verified = result.code === "ENROLLMENT_SYNCED" && sync?.synchronized === true && sync.required === false && updated?.id === selected.id && updated.dashboardStudentId === selected.dashboardStudentId && updated.dashboardSessionVersion === selected.dashboardSessionVersion && reviewStatus(updated) === reviewStatus(selected) && sameOptionalDate(updated.internshipStartedAt, selected.internshipStartedAt) && sameOptionalDate(updated.internshipEndsAt, selected.internshipEndsAt) && (pending ? updated.dashboardLoginEnabled !== true && updated.dashboardCredentialsGenerated !== true : sameDate(updated.dashboardCredentialsExpiresAt, updated.internshipEndsAt));
        setNoticeWarning(!verified);
        setNotice(verified ? (pending ? "Verified enrollment synchronized. Recheck eligibility before approval." : "Enrollment synchronized. Existing credentials and internship dates are unchanged.") : "Synchronization is not fully confirmed. Recheck the saved enrollment before retrying.");
        setAction(null);
        setConfirmed(false);
        setReason("");
        await load(true);
        return;
      }
      const provisioning = result.data?.provisioning;
      const attention = result.data?.reviewSynchronized === false || (action === "regenerate-credentials" && (result.code !== "CREDENTIALS_REGENERATED" || result.data?.credentialsSent !== true || result.data?.student?.dashboardStudentId !== selected.dashboardStudentId || !sameDate(result.data?.student?.internshipEndsAt, selected.internshipEndsAt) || !sameDate(result.data?.student?.internshipStartedAt, selected.internshipStartedAt) || !sameDate(result.data?.student?.dashboardCredentialsExpiresAt, selected.internshipEndsAt) || result.data?.student?.dashboardMustChangePassword !== true || result.data?.student?.id !== selected.id || typeof selected.dashboardSessionVersion !== "number" || result.data?.student?.dashboardSessionVersion !== selected.dashboardSessionVersion + 1)) || Boolean(result.warning) || provisioning?.requiresAttention === true || (action === "approve" && (!provisioning || provisioning.credentialEmailConfirmed !== true || provisioning.permanentIdAvailable !== true || provisioning.credentialsGenerated !== true || provisioning.dashboardActivated !== true || !selected.applicantId || !normalize(provisioning.dashboardStudentId || provisioning.internId) || normalize(provisioning.dashboardStudentId || provisioning.internId) === normalize(selected.applicantId) || normalize(provisioning.dashboardStudentId || provisioning.internId) === normalize(selected.studentId) || !/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/i.test(provisioning.dashboardStudentId || provisioning.internId || "") || Boolean(provisioning.dashboardStudentId && provisioning.internId && normalize(provisioning.dashboardStudentId) !== normalize(provisioning.internId))));
      setNoticeWarning(attention);
      const assignedId = provisioning?.dashboardStudentId || provisioning?.internId;
      setNotice(
        action === "regenerate-credentials" ? (attention ? "Credential recovery is not fully confirmed. Refresh the saved record before retrying." : `Provider accepted the new credential email. Permanent Intern ID unchanged: ${selected.dashboardStudentId}.`) : attention ? `${result.message || "Review saved."} ${result.warning || "Refresh the saved record before taking further action. Do not repeat approval to regenerate credentials."}` : assignedId ? `Internship approved. Permanent Intern ID: ${assignedId}. Email accepted by provider.` : result.message ||
          (action === "approve"
            ? "Internship application approved successfully."
            : "Internship application rejected successfully."),
      );

      if (action !== "regenerate-credentials") setSelected(null);
      setAction(null);
      setConfirmed(false);
      setReason("");

      await load(true);
    } catch (caught) {
      setActionError(`${errorMessage(caught)} Refresh the saved application before retrying; the decision may already have been recorded.`);
      setSelected(null);
      setNoticeWarning(true);
      setNotice(`${errorMessage(caught)} The decision may already have been recorded. Refresh and verify the saved state before retrying.`);
      await load(true);
    } finally {
      window.clearTimeout(timeout);
      submissionRef.current = false;
      setSubmitting(false);
    }
  }

  function exportCsv() {
    if (!students.length || busy || error || reviewer?.mainAdminApproved !== true || permissions?.applications !== true || permissions?.reviewVerifiedPayments !== true) return;

    const rows = [
      [
        "Application ID",
        "Applicant ID",
        "Assessment score",
        "Passing marks",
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
        student.applicantId,
        student.assessmentScore,
        student.assessmentPassingScore,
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
  const busy = loading || refreshing || submitting || search.normalize("NFKC").trim().slice(0, 120) !== query;

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-6">
      <div className="w-full space-y-5">
        <OperationsHeader title="Applications" subtitle="Review paid applications and approve enrollment.">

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
              disabled={busy || !students.length || Boolean(error) || reviewer?.mainAdminApproved !== true || permissions?.applications !== true}
              onClick={exportCsv}
            >
              Export page
            </button>
          </div>
        </OperationsHeader>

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

        <section aria-label="Current page overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["Matching paid records", total],
            ["Ready on this page", students.filter((student) => canReview(student, "approve") && getChecks(student).every((check) => check.passed)).length],
            ["Restricted on this page", students.filter((student) => reviewStatus(student) === "pending" && !(canReview(student, "approve") && getChecks(student).every((check) => check.passed))).length],
            ["Approved on this page", students.filter((student) => reviewStatus(student) === "approved").length],
          ].map(([label, count]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">{label}</p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{busy || error ? "—" : count}</p>
            </div>
          ))}
        </section>
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="space-y-4 border-b border-slate-200 p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="font-bold">Paid application review queue</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {total} matching paid applications
                </p>
              </div>

              <input
                type="search"
                aria-label="Search applications"
                value={search}
                maxLength={120}
                disabled={submitting}
                onChange={(event) => { setSearch(event.target.value); setSelected(null); setAction(null); setConfirmed(false); }}
                placeholder="Name, email, application or applicant ID"
                className="w-full rounded-lg border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 lg:max-w-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <select aria-label="Sort applications" disabled={submitting} value={sort}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                onChange={event => {
                  setLoading(true); setSort(event.target.value); setPage(1);
                  setSelected(null); setAction(null); setConfirmed(false);
                }}>
                <option value="newest">Latest payment</option>
                <option value="oldest">Earliest payment</option>
                <option value="review-deadline">Review deadline</option>
                <option value="name">Name A–Z</option>
              </select>
              <EnrollmentFilters domain={domain} plan={planFilter} disabled={submitting} onFilter={(next, code) => {
                setDomain(next); setPlanFilter(code); setPage(1); setSelected(null); setAction(null); setConfirmed(false);
              }}/>
              {(["pending", "approved", "rejected", "all"] as const).map(
                (item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={filter === item}
                    disabled={submitting}
                    onClick={() => {
                      if (item !== filter || page !== 1) { setLoading(true); setSelected(null); setReviewer(null); }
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
                  : "No paid internship applications match these filters. Unverified payments may not appear until the payment API reconciles them."}
              </p>
            </div>
          ) : (
            <>
            <div className="grid gap-3 bg-slate-50 p-3 md:grid-cols-2 xl:hidden">
              {students.map(student => <article key={student.id} className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="break-words">{studentName(student)}</strong>
                  <p className="text-xs text-slate-500">{student.applicantId} · {formatDate(student.applicationDate)}</p>
                  <Status value={reviewStatus(student)}/>
                </div>
                <p className="break-all text-sm text-slate-600">{student.email}</p>
                <p className="text-sm font-medium">{domainName(student)} · {getPlan(student)?.name}</p>
                <p className="text-xs text-slate-500">{verifiedPayment(student) ? 'Verified' : 'Check payment'} {formatDate(student.paymentVerifiedAt)} {student.dashboardStudentId}</p>
                {rowActions(student)}
              </article>)}
            </div>
            <div className="hidden overflow-x-auto xl:block">
              <table className="w-full min-w-[1100px] text-left text-sm" aria-label="Paid internship applications">
                <thead className="bg-blue-50/70 text-xs uppercase tracking-wide text-slate-600">
                  <tr>
                    {[
                      "Student",
                      "Application",
                      "Internship plan",
                      "Payment",
                      "Review",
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
                            <span className="block text-xs font-normal text-slate-500">{formatDate(student.applicationDate)}</span>
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {student.applicantId || "Not assigned"}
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
                          <p className="mb-1 text-xs text-slate-500">{formatDate(student.paymentVerifiedAt)}</p>
                          <Status value={verifiedPayment(student) ? "verified" : student.paymentReconciliationRequired === true ? "reconciliation_required" : "unverified"} />
                          {reviewStatus(student) === "pending" && <p className={`mt-1 text-xs font-semibold ${student.reviewOverdue ? "text-red-700" : "text-slate-500"}`}>{student.reviewOverdue ? "Review overdue" : "Review by"} {formatDate(student.reviewDeadlineAt || undefined)}</p>}
                          <p className="mt-1 text-xs font-medium">
                            {typeof student.paymentAmount === "number" &&
                            Number.isFinite(student.paymentAmount)
                              ? money.format(student.paymentAmount)
                              : "Not available"}
                          </p>
                        </td>

                        <td className="px-4 py-4">
                          <Status value={reviewStatus(student)} />
                          {reviewStatus(student) === "pending" && <p className={`mt-1 text-xs font-semibold ${canReview(student, "approve") && getChecks(student).every(check => check.passed) ? "text-emerald-700" : "text-amber-700"}`}>{canReview(student, "approve") && getChecks(student).every(check => check.passed) ? "Ready for review" : "Review restricted"}</p>}
                        </td>

                        <td className="px-4 py-4 text-xs font-medium">
                          {student.dashboardStudentId ||
                            student.internId ||
                            "Awaiting assignment"}
                        </td>

                        <td className="px-4 py-4">
                          <Status value={reviewStatus(student) === "approved" ? student.dashboardStatus || "locked" : "locked"} />
                        </td>

                        <td className="px-4 py-4">
                          {rowActions(student)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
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
                onClick={() => { setLoading(true); setPage((current) => Math.max(1, current - 1)); }}
              >
                Previous
              </button>

              <button
                type="button"
                className={buttonClass}
                disabled={page >= totalPages || busy}
                onClick={() => { setLoading(true); setPage((current) => Math.min(totalPages, current + 1)); }}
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
        aria-describedby="application-review-description"
        onCancel={(event) => {
          event.preventDefault();
          closeStudent();
        }}
        className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-[820px] overflow-hidden border-l border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50"
      >
        {selected && (
          <div className="flex h-full min-h-0 flex-col">
            <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-white p-5">
              <div>
                <h2 id="application-review-title" className="text-xl font-bold">
                  Application review
                </h2>
                <p id="application-review-description" className="mt-1 text-sm text-slate-500">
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
              <button type="button" className={buttonClass} disabled={loading || refreshing || submitting} onClick={() => void load(true)}>{refreshing ? "Rechecking…" : "Recheck eligibility"}</button>
            </header>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain bg-slate-50 p-4 sm:p-6">
              {notice && <p role="status" className={`rounded-xl border p-3 text-sm ${noticeWarning ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{notice}</p>}
              <section>
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-700">Student information</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
                  <Field label="Full name" value={studentName(selected)} />
                  <Field label="Email" value={selected.email} />
                  <Field label="Phone" value={selected.phone} />
                   <Field label="Date of birth" value={formatBirthDate(selected.dateOfBirth)} />
                  <Field label="College or university" value={selected.collegeName || selected.university} />
                  <Field label="Course" value={selected.course} />
                  <Field label="Branch" value={selected.branchStream} />
                  <Field label="Applied on" value={formatDate(selected.applicationDate)} />
                  <Field label="Application ID" value={selected.applicationId} />
                  <Field label="Applicant ID" value={selected.applicantId} />
                  <Field label="Approved application domain" value={selected.applicationDomain || selected.selectionAssessmentDomain || "Not verified"} />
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
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-700">Main Admin and assessment</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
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
                  <Field label="Assessment score" value={typeof selected.assessmentScore === "number" ? String(selected.assessmentScore) : null} />
                  <Field label="Assessment domain" value={selected.selectionAssessmentDomain} />

                  <Field
                    label="Passing score"
                    value={selected.assessmentPassingScore}
                  />
                </dl>
              </section>

              <section>
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-700">Internship plan</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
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
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-700">Payment verification</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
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
                  <Field label="48-hour review target" value={formatDate(selected.reviewDeadlineAt || undefined)} />
                  <Field label="Review deadline" value={selected.reviewOverdue ? "Overdue · pending review" : reviewStatus(selected) === "pending" ? "Within target" : "Not pending"} />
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
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Server review eligibility</h3><span className={`rounded-full px-3 py-1 text-xs font-semibold ${eligible ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{reviewStatus(selected) === "approved" ? "Review completed" : eligible ? "Eligible for approval" : "Approval unavailable"}</span></div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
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
                        {check.passed ? "Passed" : reviewStatus(selected) === "approved" && ["Pending Operations review", "Internship enrollment authorization"].includes(check.label) ? "Review completed" : "Not satisfied"}
                      </span>
                    </div>
                  ))}
                </div>

                {selected.reviewEligibility?.reasons?.length ? (
                  <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                    {Array.from(new Set(selected.reviewEligibility.reasons.filter((reason) => typeof reason === "string"))).map((reason) => <p key={reason} className="break-words font-mono text-xs">{blockerMessage(reason)}</p>)}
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
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-700">Operations and dashboard</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
                  <Field label="Review status" value={reviewStatus(selected)} />
                  {selected.paymentReviewQueuedAt && Number.isFinite(Date.parse(selected.paymentReviewQueuedAt)) && (
                    <>
                      <Field label="Submitted for review" value={formatDate(selected.paymentReviewQueuedAt)} />
                      <Field label="Review target (48 hours)" value={formatDate(new Date(Date.parse(selected.paymentReviewQueuedAt) + 48 * 3600000).toISOString())} />
                    </>
                  )}
                  <Field label="Reviewed by" value={selected.studentOpsApprovedByName || selected.studentOpsApprovedBy || selected.operationsApprovedBy} />
                  <Field
                    label="Approval date"
                    value={formatDate(selected.studentOpsApprovedAt || selected.operationsApprovedAt)}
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
                    value={selected.dashboardCredentialsEmailSent === true ? "Provider accepted · " + formatDate(selected.dashboardCredentialsEmailSentAt) : selected.dashboardCredentialDispatch || "Not confirmed"}
                  />
                  <Field
                    label="Dashboard status"
                    value={selected.dashboardStatus || "locked"}
                  />
                  <Field
                    label="Dashboard login"
                    value={selected.dashboardLoginEnabled ? "Enabled" : "Disabled"}
                  />
                  <Field label="Stored synchronization status" value={selected.operationsSyncStatus || "Not reported"} />
                   <Field label="Dashboard access ends" value={formatDate(selected.internshipEndsAt)} />
                  <Field label="Credentials generated at" value={formatDate(selected.dashboardCredentialsGeneratedAt)} />
                  <Field label="Last regeneration" value={formatDate(selected.dashboardCredentialsRegeneratedAt)} />
                  <Field label="Regeneration count" value={selected.dashboardCredentialsRegenerationCount} />
                  <Field label="Regenerated by" value={selected.dashboardCredentialsRegeneratedBy} />
                  <Field
                    label="Dashboard activated"
                    value={formatDate(selected.dashboardActivatedAt)}
                  />
                </dl>
                <div className="mt-4"><CredentialValidity student={selected} /></div>
              </section>

              {(reviewStatus(selected) === "pending" || reviewStatus(selected) === "approved") && (
                <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                  <h3 className="font-bold">{reviewStatus(selected) === "approved" ? "Enrollment and credential actions" : "Record review decision"}</h3>

                  <p className="mt-2 text-sm text-slate-500">
                    {reviewStatus(selected) === "pending" ? "Approval issues a permanent Intern ID and emails login instructions. Rejection does not issue a refund." : "Resend issues a new temporary password for the same Intern ID."}
                  </p>

                  <div className="mt-4 flex flex-wrap gap-3">
                    {reviewStatus(selected) === "pending" ? <>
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
                    <button type="button" className={buttonClass} disabled={!canSync || !canSyncStudent(selected) || busy || Boolean(error)} onClick={() => chooseAction("sync-enrollment")}>Synchronize verified enrollment</button>
                     </> : <>
                      <button type="button" className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40" disabled={!canSync || !canSyncStudent(selected) || busy || Boolean(error)} onClick={() => chooseAction("sync-enrollment")}>Synchronize enrollment</button>
                      <button type="button" className={buttonClass} disabled={!canRegenerate || !canRecover(selected) || busy || Boolean(error)} onClick={() => chooseAction("regenerate-credentials")}>Resend credentials</button>
                    </>}
                  </div>

                  {reviewStatus(selected) === "pending" && <div className="mt-4 rounded-lg border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900"><p className="font-semibold">Enrollment review and recovery</p><p className="mt-1">{selected.enrollmentSync?.required === true ? "Synchronization required before review. Do not request another payment." : selected.enrollmentSync?.synchronized === true ? "Verified enrollment synchronized. Admission is subject to authorized review." : "Synchronization status not confirmed."}</p>{(selected.enrollmentSync?.reasons ?? []).map((item) => <p key={item} className="mt-1 text-xs">{blockerMessage(item)}</p>)}</div>}
                  {reviewStatus(selected) === "approved" && <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
                    <p>Authorized regeneration replaces the dashboard password, revokes previous sessions and requires a password change at next sign-in. The permanent Intern ID, payment and internship dates remain unchanged. New credentials are sent only to the registered email.</p>
                    {selected.credentialRecovery?.reasons?.length ? <p className="mt-2 break-words text-xs">{Array.from(new Set(selected.credentialRecovery.reasons)).map(blockerMessage).join(" · ")}</p> : null}
                    
                     <div className="mt-4 border-t border-slate-200 pt-3">
                       <p className="font-semibold">Enrollment synchronization</p>
                       <p className="mt-1">{selected.enrollmentSync?.required === true ? (canSyncStudent(selected) && canSync ? "Synchronization available" : "Synchronization required · administrator review needed") : selected.enrollmentSync?.synchronized === true ? "Synchronized" : "Server eligibility unavailable"}</p>
                       {Array.from(new Set([...(selected.enrollmentSync?.reasons ?? []), ...(selected.enrollmentSync?.blockers ?? [])])).filter((item) => typeof item === "string").map((item) => <p key={item} className="mt-1 break-words text-xs text-amber-800">{blockerMessage(item)}</p>)}
                       <p className="mt-2 text-xs">Synchronization repairs eligible legacy credential validity without resetting passwords, repeating payment or extending internship dates. If unavailable, request Main Admin review.</p>
                     </div>
                     {selected.credentialRecovery?.credentialReissueRequired === true && <p className="mt-2 text-xs font-semibold text-amber-800">Credential delivery requires attention. Recheck eligibility before regeneration.</p>}
                      {!selected.credentialRecovery && <p className="mt-2">Recovery eligibility unavailable. Recheck the application.</p>}
                  </div>}
                  {action && (
                    <form
                      ref={confirmation}
                      onSubmit={submitReview}
                      className="mt-5 space-y-4 border-t border-slate-200 pt-5"
                    >
                      <h4 className="font-semibold capitalize">
                        Confirm {action === "approve" ? "approval" : action === "reject" ? "rejection" : action === "sync-enrollment" ? "enrollment synchronization" : "credential resend"}
                      </h4>

                      {action === "regenerate-credentials" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Send a new temporary password to {selected.email}. This invalidates the previous password and sessions. The permanent Intern ID and internship dates stay unchanged.</p>}
                      {action !== "approve" && (
                        <div>
                          <label
                            htmlFor="rejection-reason"
                            className="text-sm font-medium"
                          >
                            {action === "reject" ? "Rejection reason" : action === "sync-enrollment" ? "Synchronization reason" : "Credential recovery reason"}
                          </label>

                          <input
                            id="rejection-reason"
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            minLength={10}
                            maxLength={500}
                            required
                            disabled={submitting}
                            className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-3 text-sm outline-none focus:border-blue-500"
                            placeholder="Enter the reason for this action"
                          />

                          <p className="mt-1 text-right text-xs text-slate-500">
                            {reason.length}/500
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
                          {action === "regenerate-credentials" ? "I authorize replacing the dashboard password and revoking previous sessions without changing the Intern ID or internship dates." : "I have reviewed this application and authorize the selected decision under my Student Operations Admin permissions."}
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
                            (action === "approve" ? !canApprove || !eligible : action === "reject" ? !canReject || !canReview(selected, "reject") : action === "sync-enrollment" ? !canSync || !canSyncStudent(selected) : !canRegenerate || !canRecover(selected)) ||
                            (action !== "approve" && (reason.normalize("NFKC").trim().length < 10 || reason.normalize("NFKC").trim().length > 500))
                          }
                          className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 ${
                            action === "approve"
                              ? "bg-emerald-600 hover:bg-emerald-700"
                              : action === "reject" ? "bg-red-600 hover:bg-red-700" : "bg-blue-600 hover:bg-blue-700"
                          }`}
                        >
                          {submitting
                            ? "Submitting decision…"
                            : action === "approve"
                              ? "Confirm approval"
                              : action === "reject" ? "Confirm rejection" : action === "sync-enrollment" ? "Confirm synchronization" : "Confirm resend"}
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
