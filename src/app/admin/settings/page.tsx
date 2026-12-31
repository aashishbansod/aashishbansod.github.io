"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";

import {
  Settings,
  Building2,
  Bell,
  ShieldCheck,
  ShieldAlert,
  Users,
  RefreshCw,
  Save,
  Search,
  CheckCircle2,
  AlertCircle,
  LockKeyhole,
  ChevronLeft,
  ChevronRight,
  X,
  Clock3,
  GraduationCap,
  CreditCard,
  UserCheck,
  UserX,
  KeyRound,
  Mail,
  Phone,
  MapPin,
  Loader2,
  SlidersHorizontal,
  Check,
} from "lucide-react";

type SettingsState = {
  companyName: string;
  supportEmail: string;
  supportPhone: string;
  officeLocation: string;
  emailNotifications: boolean;
  applicationAlerts: boolean;
  paymentAlerts: boolean;
  certificateAlerts: boolean;
  maintenanceMode: boolean;
  placementModuleEnabled: boolean;
};

type ApiMeta = {
  authenticated?: boolean;
  adminId?: string;
  role?: string;
  generatedAt?: string;
  updatedBy?: string;
};

type Capabilities = {
  manageSettings: boolean;
  manageMaintenanceMode: boolean;
  managePlacementModule: boolean;
  manageStudentOperationsAdmins: boolean;
  manageStudentOperationsPermissions: boolean;
};

type InternshipPlan = {
  code: string;
  name: string;
  durationMonths: number;
  durationDays: number;
  amount: number;
  amountInPaise: number;
  currency: string;
};

type FlowLimits = {
  planSelectionHours: number;
  checkoutMinutes: number;
  initialCredentialsDays: number;
};

type AssessmentPolicy = { totalQuestions: number; passingMarks: number; totalMarks: number; durationMinutes: number; codingEnabled: boolean };

function normalizeAssessmentPolicy(value: unknown): AssessmentPolicy | null {
  if (!isRecord(value) || value.totalQuestions !== 90 || value.passingMarks !== 36 || value.totalMarks !== 90 || value.durationMinutes !== 90 || value.codingEnabled !== false) return null;
  return { totalQuestions: 90, passingMarks: 36, totalMarks: 90, durationMinutes: 90, codingEnabled: false };
}

type ApiResponse<T> = {
  success?: boolean;
  message?: string;
  code?: string;
  requestId?: string;
  data?: T;
  meta?: ApiMeta;
  capabilities?: Capabilities;
  internshipPlans?: InternshipPlan[];
  flowLimits?: FlowLimits;
  assessmentPolicy?: AssessmentPolicy;
};

const API_URL = "/api/admin/settings";

const OPERATIONS_API =
  "/api/admin/settings?resource=student-admins";

const PAGE_SIZE = 15;

const DEFAULT_SETTINGS: SettingsState = {
  companyName: "CyberNet Technology Systems",
  supportEmail: "contact@cybernetsystems.tech",
  supportPhone: "",
  officeLocation: "Amravati, Maharashtra, India",
  emailNotifications: true,
  applicationAlerts: true,
  paymentAlerts: true,
  certificateAlerts: true,
  maintenanceMode: false,
  placementModuleEnabled: false,
};

const DEFAULT_CAPABILITIES: Capabilities = {
  manageSettings: false,
  manageMaintenanceMode: false,
  managePlacementModule: false,
  manageStudentOperationsAdmins: false,
  manageStudentOperationsPermissions: false,
};

const PERMISSION_KEYS = [
  "dashboard",
  "students",
  "applications",
  "internships",
  "payments",
  "certificates",
  "reports",
  "settings",
  "reviewVerifiedPayments",
  "approveInternships",
  "rejectInternships",
  "generateDashboardCredentials",
  "activateStudentDashboard",
  "suspendStudentDashboard",
  "manageInternshipTasks",
  "manageInternshipProjects",
  "reviewCertificates",
  "viewAuditHistory",
  "manageInternshipAssessments",
  "evaluateInternshipAssessments",
  "manageInternshipCoding",
  "evaluateInternshipCoding",
  "evaluateInternshipTasks",
  "evaluateInternshipProjects",
  "manageMentorConnect",
  "manageInternshipPlacement",
  "issueInternshipCertificates",
  "revokeInternshipCertificates",
] as const;

type PermissionKey = (typeof PERMISSION_KEYS)[number];

type PermissionMap = Record<PermissionKey, boolean>;

type PermissionDependencies = Partial<
  Record<PermissionKey, PermissionKey[]>
>;

type ApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "revoked";

type OperationsAction =
  | "approve"
  | "reject"
  | "revoke"
  | "update-permissions"
  | "revoke-sessions";

type ActiveTab =
  | "general"
  | "operations"
  | "plans"
  | "security";

type OperationsAdmin = {
  id: string;
  adminId: string;
  fullName: string;
  username: string;
  email: string;
  role: string;
  designation?: string;
  department?: string;
  registrationStatus: string;
  isActive: boolean;
  isEmailVerified: boolean;
  emailVerifiedAt?: string | null;
  mainAdminApprovalStatus: ApprovalStatus;
  mainAdminApprovedAt?: string | null;
  mainAdminApprovedBy?: string;
  mainAdminReviewedAt?: string | null;
  mainAdminReviewedBy?: string;
  mainAdminApprovalReason?: string;
  mainAdminRejectedAt?: string | null;
  mainAdminRejectedBy?: string;
  mainAdminRevokedAt?: string | null;
  mainAdminRevokedBy?: string;
  mainAdminRevocationReason?: string;
  permissions: Partial<PermissionMap>;
  effectivePermissions: Partial<PermissionMap>;
  permissionsVersion: number;
  permissionsUpdatedAt?: string | null;
  permissionsUpdatedBy?: string;
  permissionsUpdateReason?: string;
  sessionsRevokedAt?: string | null;
  authorizationVerified: boolean;
  accountVerified: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
};

type OperationsList = {
  administrators: OperationsAdmin[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  permissionKeys: PermissionKey[];
  permissionDependencies: PermissionDependencies;
  sensitivePermissions: PermissionKey[];
};

type OperationsResult = {
  administrator: OperationsAdmin;
  action: OperationsAction;
  previousApprovalStatus: ApprovalStatus;
  approvalStatus: ApprovalStatus;
  requiresFreshLogin: boolean;
};

type Notice = {
  type: "success" | "error" | "warning";
  message: string;
  requestId?: string;
};

type ReviewState = {
  administrator: OperationsAdmin;
  action: OperationsAction;
};

const PERMISSION_LABELS: Record<
  PermissionKey,
  string
> = {
  dashboard: "Access dashboard",
  students: "View students",
  applications: "View applications",
  internships: "Access internships",
  payments: "View payments",
  certificates: "Access certificates",
  reports: "Access reports",
  settings: "Access settings",
  reviewVerifiedPayments: "Review verified payments",
  approveInternships: "Approve student internships",
  rejectInternships: "Reject student internships",
  generateDashboardCredentials:
    "Generate dashboard credentials",
  activateStudentDashboard:
    "Activate student dashboards",
  suspendStudentDashboard:
    "Suspend student dashboards",
  manageInternshipTasks: "Manage internship tasks",
  manageInternshipProjects:
    "Manage internship projects",
  reviewCertificates: "Review certificates",
  viewAuditHistory: "View audit history",
  manageInternshipAssessments: "Manage internship assessments",
  evaluateInternshipAssessments: "Evaluate internship assessments",
  manageInternshipCoding: "Manage internship coding",
  evaluateInternshipCoding: "Evaluate internship coding",
  evaluateInternshipTasks: "Evaluate internship tasks",
  evaluateInternshipProjects: "Evaluate internship projects",
  manageMentorConnect: "Mentor Connect",
  manageInternshipPlacement: "Manage internship placement",
  issueInternshipCertificates: "Issue internship certificates",
  revokeInternshipCertificates: "Revoke internship certificates",
};

const PERMISSION_DESCRIPTIONS: Record<
  PermissionKey,
  string
> = {
  dashboard: "Access the operations overview.",
  students: "Read student records.",
  applications: "Access student application records.",
  internships: "Access internship records.",
  payments: "Read payment information.",
  certificates: "Access certificate records.",
  reports: "Read operational reports.",
  settings: "Access operations settings.",
  reviewVerifiedPayments:
    "Review payment evidence before internship approval.",
  approveInternships:
    "Approve eligible students after verified payment.",
  rejectInternships:
    "Reject internship applications with a recorded reason.",
  generateDashboardCredentials:
    "Authorize server-side generation of student IDs and credentials.",
  activateStudentDashboard:
    "Authorize eligible student dashboard activation.",
  suspendStudentDashboard:
    "Suspend student dashboard access.",
  manageInternshipTasks:
    "Assign and review internship learning tasks.",
  manageInternshipProjects:
    "Manage project submissions and reviews.",
  reviewCertificates:
    "Review eligible internship certificates.",
  viewAuditHistory:
    "Access authorized operational audit records.",
  manageInternshipAssessments: "Manage internship assessments for authorized students.",
  evaluateInternshipAssessments: "Evaluate internship assessments for authorized students.",
  manageInternshipCoding: "Manage internship coding for authorized students.",
  evaluateInternshipCoding: "Evaluate internship coding for authorized students.",
  evaluateInternshipTasks: "Evaluate internship tasks for authorized students.",
  evaluateInternshipProjects: "Evaluate internship projects for authorized students.",
  manageMentorConnect: "Read and reply to private student conversations.",
  manageInternshipPlacement: "Manage internship placement for authorized students.",
  issueInternshipCertificates: "Issue internship certificates for authorized students.",
  revokeInternshipCertificates: "Revoke internship certificates for authorized students.",
};

const SENSITIVE_PERMISSIONS: PermissionKey[] = [
  "settings",
  "reviewVerifiedPayments",
  "approveInternships",
  "rejectInternships",
  "generateDashboardCredentials",
  "activateStudentDashboard",
  "suspendStudentDashboard",
  "manageInternshipTasks",
  "manageInternshipProjects",
  "reviewCertificates",
  "viewAuditHistory",
  "manageInternshipAssessments",
  "evaluateInternshipAssessments",
  "manageInternshipCoding",
  "evaluateInternshipCoding",
  "evaluateInternshipTasks",
  "evaluateInternshipProjects",
  "manageMentorConnect",
  "manageInternshipPlacement",
  "issueInternshipCertificates",
  "revokeInternshipCertificates",
];

const DEFAULT_DEPENDENCIES: PermissionDependencies = {
  reviewVerifiedPayments: ["payments"],
  approveInternships: [
    "students",
    "internships",
    "payments",
    "reviewVerifiedPayments",
  ],
  rejectInternships: ["students", "internships"],
  generateDashboardCredentials: [
    "students",
    "internships",
    "approveInternships",
  ],
  activateStudentDashboard: [
    "dashboard",
    "generateDashboardCredentials",
  ],
  suspendStudentDashboard: ["students"],
  manageInternshipTasks: ["internships"],
  manageInternshipProjects: ["internships"],
  reviewCertificates: ["certificates"],
  manageInternshipAssessments: ["internships"],
  evaluateInternshipAssessments: ["manageInternshipAssessments"],
  manageInternshipCoding: ["internships"],
  evaluateInternshipCoding: ["manageInternshipCoding"],
  evaluateInternshipTasks: ["manageInternshipTasks"],
  evaluateInternshipProjects: ["manageInternshipProjects"],
  manageMentorConnect: ["students", "internships"], manageInternshipPlacement: ["students", "internships"],
  issueInternshipCertificates: ["reviewCertificates"],
  revokeInternshipCertificates: ["reviewCertificates"],

};

const WORKFLOW_PERMISSIONS: PermissionKey[] = [
  "dashboard",
  "students",
  "applications",
  "internships",
  "payments",
  "reviewVerifiedPayments",
  "approveInternships",
  "rejectInternships",
  "generateDashboardCredentials",
  "activateStudentDashboard",
];

const ACTION_LABELS: Record<OperationsAction, string> = {
  approve: "Approve administrator",
  reject: "Reject administrator",
  revoke: "Revoke authorization",
  "update-permissions": "Update permissions",
  "revoke-sessions": "Revoke sessions",
};

const ACTION_DESCRIPTIONS: Record<
  OperationsAction,
  string
> = {
  approve:
    "Authorize this verified Student Operations Admin and grant the explicitly selected permissions.",
  reject:
    "Reject this pending administrator registration and remove its permissions.",
  revoke:
    "Remove the administrator's Main Admin authorization and operational permissions.",
  "update-permissions":
    "Replace the selected operational permissions. Existing sessions will require fresh authentication.",
  "revoke-sessions":
    "Record session revocation without changing the administrator's assigned permissions.",
};

const WORKFLOW_STEPS = [
  {
    title: "Application and email verification",
    description:
      "The student completes registration and verifies their email address.",
  },
  {
    title: "Main Admin approval",
    description:
      "An authorized Main Admin reviews the student application.",
  },
  {
    title: "Assessment qualification",
    description:
      "The student completes and passes the required assessment.",
  },
  {
    title: "Internship plan selection",
    description:
      "The student selects an eligible internship domain and duration.",
  },
  {
    title: "Verified payment",
    description:
      "The backend verifies payment ownership, amount and gateway evidence.",
  },
  {
    title: "Student Operations review",
    description:
      "An authorized operations administrator reviews the verified application.",
  },
  {
    title: "Dashboard credentials",
    description:
      "The backend generates a unique student dashboard identity and temporary credentials.",
  },
  {
    title: "Internship activation",
    description:
      "The eligible student receives dashboard access for the selected internship period.",
  },
];

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500";

const primaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-40";

const secondaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-40";

const dangerButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-100 disabled:cursor-not-allowed disabled:opacity-40";

class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(
    message: string,
    status: number,
    code = "REQUEST_FAILED",
    requestId?: string
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function normalizePermissions(
  value: unknown
): PermissionMap {
  const source = isRecord(value) ? value : {};

  return Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      source[key] === true,
    ])
  ) as PermissionMap;
}

function normalizeSettings(
  value: unknown
): SettingsState {
  if (!isRecord(value)) {
    throw new Error(
      "The server returned an invalid settings record."
    );
  }

  const textKeys = [
    "companyName",
    "supportEmail",
    "supportPhone",
    "officeLocation",
  ] as const;

  const booleanKeys = [
    "emailNotifications",
    "applicationAlerts",
    "paymentAlerts",
    "certificateAlerts",
    "maintenanceMode",
    "placementModuleEnabled",
  ] as const;

  const result = { ...DEFAULT_SETTINGS };

  for (const key of textKeys) {
    if (typeof value[key] !== "string") {
      throw new Error(
        `Invalid settings field: ${key}.`
      );
    }

    result[key] = value[key];
  }

  for (const key of booleanKeys) {
    if (typeof value[key] !== "boolean") {
      throw new Error(
        `Invalid settings field: ${key}.`
      );
    }

    result[key] = value[key];
  }

  return result;
}

function normalizeCapabilities(
  value: unknown
): Capabilities {
  if (!isRecord(value)) {
    return { ...DEFAULT_CAPABILITIES };
  }

  return {
    manageSettings:
      value.manageSettings === true,
    manageMaintenanceMode:
      value.manageMaintenanceMode === true,
    managePlacementModule:
      value.managePlacementModule === true,
    manageStudentOperationsAdmins:
      value.manageStudentOperationsAdmins === true,
    manageStudentOperationsPermissions:
      value.manageStudentOperationsPermissions === true,
  };
}

function isValidPlan(
  value: unknown
): value is InternshipPlan {
  if (!isRecord(value)) {
    return false;
  }

  const expected = {
    ONE_MONTH: {
      months: 1,
      days: 30,
      amount: 499,
    },
    THREE_MONTHS: {
      months: 3,
      days: 90,
      amount: 999,
    },
    SIX_MONTHS: {
      months: 6,
      days: 180,
      amount: 1699,
    },
  };

  const code = value.code;

  if (
    typeof code !== "string" ||
    !Object.prototype.hasOwnProperty.call(
      expected,
      code
    )
  ) {
    return false;
  }

  const plan = expected[
    code as keyof typeof expected
  ];

  return (
    typeof value.name === "string" &&
    value.durationMonths === plan.months &&
    value.durationDays === plan.days &&
    value.amount === plan.amount &&
    value.amountInPaise === plan.amount * 100 &&
    value.currency === "INR"
  );
}

function normalizePlans(
  value: unknown
): InternshipPlan[] {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !value.every(isValidPlan)
  ) {
    return [];
  }

  const codes = new Set(
    value.map((plan) => plan.code)
  );

  if (codes.size !== 3) {
    return [];
  }

  return [...value].sort(
    (a, b) => a.durationDays - b.durationDays
  );
}

function normalizeFlowLimits(
  value: unknown
): FlowLimits | null {
  if (!isRecord(value)) {
    return null;
  }

  if (
    value.planSelectionHours !== 72 ||
    value.checkoutMinutes !== 10 ||
    value.initialCredentialsDays !== 3
  ) {
    return null;
  }

  return {
    planSelectionHours: 72,
    checkoutMinutes: 10,
    initialCredentialsDays: 3,
  };
}

function formatDate(
  value?: string | null
): string {
  if (!value) {
    return "Not available";
  }

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Not available";
  }

  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function getErrorNotice(error: unknown): Notice {
  if (error instanceof ApiError) {
    return {
      type: "error",
      message: error.message,
      requestId: error.requestId,
    };
  }

  return {
    type: "error",
    message:
      error instanceof Error
        ? error.message
        : "An unexpected error occurred.",
  };
}

async function requestApi<T>(
  url: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const controller = new AbortController();

  const parentSignal = options.signal;

  const abortRequest = () => controller.abort();

  if (parentSignal?.aborted) {
    controller.abort();
  } else {
    parentSignal?.addEventListener(
      "abort",
      abortRequest,
      { once: true }
    );
  }

  let timedOut = false;

  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 20000);

  try {
    const headers = new Headers(options.headers);

    headers.set("Accept", "application/json");

    if (options.body) {
      headers.set(
        "Content-Type",
        "application/json"
      );
    }

    const response = await fetch(url, {
      ...options,
      credentials: "include",
      cache: "no-store",
      headers,
      signal: controller.signal,
    });

    let result: ApiResponse<T>;

    try {
      result =
        (await response.json()) as ApiResponse<T>;
    } catch {
      throw new ApiError(
        `The server returned an invalid response. HTTP ${response.status}.`,
        response.status
      );
    }

    if (
      !isRecord(result) ||
      !response.ok ||
      result.success !== true
    ) {
      throw new ApiError(
        typeof result?.message === "string"
          ? result.message
          : `Request failed with HTTP ${response.status}.`,
        response.status,
        result?.code,
        result?.requestId
      );
    }

    return result;
  } catch (error) {
    if (timedOut) {
      throw new ApiError(
        "The request timed out. Refresh the current record before retrying any changes.",
        408,
        "REQUEST_TIMEOUT"
      );
    }

    throw error;
  } finally {
    window.clearTimeout(timeout);

    parentSignal?.removeEventListener(
      "abort",
      abortRequest
    );
  }
}

function validateSettings(
  settings: SettingsState
): string {
  const company = settings.companyName
    .normalize("NFKC")
    .trim();

  const email = settings.supportEmail
    .normalize("NFKC")
    .trim();

  const phone = settings.supportPhone
    .normalize("NFKC")
    .trim();

  const location = settings.officeLocation
    .normalize("NFKC")
    .trim();

  const controlCharacters =
    /[\u0000-\u001f\u007f]/;

  if (
    company.length < 2 ||
    company.length > 120 ||
    controlCharacters.test(company)
  ) {
    return "Enter a valid company name between 2 and 120 characters.";
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    controlCharacters.test(email)
  ) {
    return "Enter a valid support email address.";
  }

  if (
    phone.length > 40 ||
    controlCharacters.test(phone) ||
    (phone && !/^[+\d\s().-]+$/.test(phone))
  ) {
    return "Enter a valid support phone number.";
  }

  if (
    location.length < 2 ||
    location.length > 180 ||
    controlCharacters.test(location)
  ) {
    return "Enter a valid office location between 2 and 180 characters.";
  }

  return "";
}

function applyPermissionChange(
  current: PermissionMap,
  key: PermissionKey,
  enabled: boolean,
  dependencies: PermissionDependencies
): PermissionMap {
  const next = { ...current };

  const visited = new Set<PermissionKey>();

  function enable(permission: PermissionKey) {
    if (visited.has(permission)) {
      return;
    }

    visited.add(permission);

    next[permission] = true;

    for (const dependency of
      dependencies[permission] ?? []) {
      enable(dependency);
    }
  }

  function disable(permission: PermissionKey) {
    if (visited.has(permission)) {
      return;
    }

    visited.add(permission);

    next[permission] = false;

    for (const candidate of PERMISSION_KEYS) {
      if (
        dependencies[candidate]?.includes(
          permission
        )
      ) {
        disable(candidate);
      }
    }
  }

  if (enabled) {
    enable(key);
  } else {
    disable(key);
  }

  return next;
}

function getDependencyError(
  permissions: PermissionMap,
  dependencies: PermissionDependencies
): string {
  for (const key of PERMISSION_KEYS) {
    if (!permissions[key]) {
      continue;
    }

    for (const dependency of
      dependencies[key] ?? []) {
      if (!permissions[dependency]) {
        return `${PERMISSION_LABELS[key]} requires ${PERMISSION_LABELS[dependency]}.`;
      }
    }
  }

  return "";
}

function Panel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}
    >
      {children}
    </section>
  );
}

function PanelHeading({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-4 border-b border-slate-100 p-5 sm:p-6">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
        {icon}
      </div>

      <div className="min-w-0">
        <h2 className="text-lg font-bold text-slate-950">
          {title}
        </h2>

        <p className="mt-1 text-sm leading-6 text-slate-500">
          {description}
        </p>
      </div>
    </div>
  );
}

function NoticeBanner({
  notice,
  onClose,
}: {
  notice: Notice;
  onClose?: () => void;
}) {
  const styles = {
    success:
      "border-emerald-200 bg-emerald-50 text-emerald-800",
    error:
      "border-red-200 bg-red-50 text-red-800",
    warning:
      "border-amber-200 bg-amber-50 text-amber-800",
  };

  return (
    <div
      role={
        notice.type === "error"
          ? "alert"
          : "status"
      }
      className={`flex items-start gap-3 rounded-xl border p-4 ${styles[notice.type]}`}
    >
      {notice.type === "success" ? (
        <CheckCircle2
          size={19}
          className="mt-0.5 shrink-0"
        />
      ) : (
        <AlertCircle
          size={19}
          className="mt-0.5 shrink-0"
        />
      )}

      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium">
          {notice.message}
        </p>

        {notice.requestId && (
          <p className="mt-2 break-all text-xs opacity-75">
            Request ID: {notice.requestId}
          </p>
        )}
      </div>

      {onClose && (
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={onClose}
          className="rounded-md p-1 hover:bg-black/5"
        >
          <X size={17} />
        </button>
      )}
    </div>
  );
}

function StatusBadge({
  status,
}: {
  status: string;
}) {
  const styles: Record<string, string> = {
    approved:
      "border-emerald-200 bg-emerald-50 text-emerald-700",
    pending:
      "border-amber-200 bg-amber-50 text-amber-700",
    rejected:
      "border-red-200 bg-red-50 text-red-700",
    revoked:
      "border-red-200 bg-red-50 text-red-700",
    active:
      "border-emerald-200 bg-emerald-50 text-emerald-700",
    verified:
      "border-emerald-200 bg-emerald-50 text-emerald-700",
  };

  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold capitalize ${
        styles[status] ??
        "border-slate-200 bg-slate-50 text-slate-600"
      }`}
    >
      {status.replace(/-/g, " ")}
    </span>
  );
}

function TextField({
  name,
  label,
  value,
  onChange,
  disabled,
  type = "text",
  maxLength,
  icon,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  type?: string;
  maxLength: number;
  icon?: ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={name}
        className="mb-2 block text-sm font-semibold text-slate-800"
      >
        {label}
      </label>

      <div className="relative">
        {icon && (
          <div className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
            {icon}
          </div>
        )}

        <input
          id={name}
          name={name}
          type={type}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          autoComplete="off"
          onChange={(event) =>
            onChange(event.target.value)
          }
          className={`${inputClass} ${
            icon ? "pl-11" : ""
          }`}
        />
      </div>
    </div>
  );
}

function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-40 ${
        checked
          ? "bg-blue-600"
          : "bg-slate-300"
      }`}
    >
      <span
        className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
          checked
            ? "translate-x-5"
            : "translate-x-0"
        }`}
      />
    </button>
  );
}

function PreferenceRow({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-5 sm:px-6">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-900">
          {title}
        </p>

        <p className="mt-1 text-xs leading-5 text-slate-500">
          {description}
        </p>
      </div>

      <Toggle
        label={title}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

function DetailRow({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-3 last:border-b-0">
      <span className="text-sm text-slate-500">
        {label}
      </span>

      <span className="max-w-[65%] break-words text-right text-sm font-semibold text-slate-800">
        {value}
      </span>
    </div>
  );
}

function LoadingState({
  message,
}: {
  message: string;
}) {
  return (
    <div
      role="status"
      className="flex min-h-48 flex-col items-center justify-center gap-3 p-8 text-slate-500"
    >
      <Loader2
        size={28}
        className="animate-spin text-blue-600"
      />

      <p className="text-sm font-medium">
        {message}
      </p>
    </div>
  );
}

function OperationsReviewDialog({
  review,
  dependencies,
  onClose,
  onCompleted,
  onConflict,
}: {
  review: ReviewState;
  dependencies: PermissionDependencies;
  onClose: () => void;
  onCompleted: (
    administrator: OperationsAdmin,
    message: string
  ) => void;
  onConflict: () => void;
}) {
  const { administrator, action } = review;

  const dialogRef =
    useRef<HTMLDialogElement | null>(null);

  const mountedRef = useRef(false);

  const submittingRef = useRef(false);

  const controllerRef =
    useRef<AbortController | null>(null);

  const [permissions, setPermissions] =
    useState<PermissionMap>(() => {
      const current = normalizePermissions(
        administrator.permissions
      );

      if (action === "approve") {
        for (const key of SENSITIVE_PERMISSIONS) {
          current[key] = false;
        }
      }

      return current;
    });

  const [reason, setReason] = useState("");

  const [confirmed, setConfirmed] =
    useState(false);

  const [submitting, setSubmitting] =
    useState(false);

  const [notice, setNotice] =
    useState<Notice | null>(null);

  const [requiresRefresh, setRequiresRefresh] =
    useState(false);

  const editsPermissions =
    action === "approve" ||
    action === "update-permissions";

  const destructive =
    action === "reject" ||
    action === "revoke" ||
    action === "revoke-sessions";

  const selectedCount = PERMISSION_KEYS.filter(
    (key) => permissions[key]
  ).length;

  const dependencyError = getDependencyError(
    permissions,
    dependencies
  );

  useEffect(() => {
    mountedRef.current = true;

    const dialog = dialogRef.current;

    dialog?.showModal();

    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
      dialog?.close();
    };
  }, []);

  function selectWorkflowPermissions() {
    setPermissions((current) => {
      let next = { ...current };

      for (const key of WORKFLOW_PERMISSIONS) {
        next = applyPermissionChange(
          next,
          key,
          true,
          dependencies
        );
      }

      return next;
    });

    setConfirmed(false);
  }

  function clearSensitivePermissions() {
    setPermissions((current) => {
      let next = { ...current };

      for (const key of SENSITIVE_PERMISSIONS) {
        next = applyPermissionChange(
          next,
          key,
          false,
          dependencies
        );
      }

      return next;
    });

    setConfirmed(false);
  }

  function changePermission(
    key: PermissionKey,
    checked: boolean
  ) {
    setPermissions((current) =>
      applyPermissionChange(
        current,
        key,
        checked,
        dependencies
      )
    );

    setConfirmed(false);
  }

  async function submit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (
      submittingRef.current ||
      requiresRefresh
    ) {
      return;
    }

    const normalizedReason = reason
      .normalize("NFKC")
      .trim();

    if (
      normalizedReason.length < 10 ||
      normalizedReason.length > 500 ||
      /[\u0000-\u001f\u007f]/.test(
        normalizedReason
      )
    ) {
      setNotice({
        type: "error",
        message:
          "Enter a valid single-line reason between 10 and 500 characters.",
      });

      return;
    }

    if (!confirmed) {
      setNotice({
        type: "error",
        message:
          "Confirm that you have reviewed this authorization change.",
      });

      return;
    }

    if (
      !Number.isSafeInteger(
        administrator.permissionsVersion
      ) ||
      administrator.permissionsVersion < 1
    ) {
      setNotice({
        type: "error",
        message:
          "The administrator permission version is invalid. Refresh the record.",
      });

      setRequiresRefresh(true);

      return;
    }

    if (
      editsPermissions &&
      dependencyError
    ) {
      setNotice({
        type: "error",
        message: dependencyError,
      });

      return;
    }

    if (
      action === "approve" &&
      (
        !administrator.accountVerified ||
        !administrator.isActive ||
        !administrator.isEmailVerified
      )
    ) {
      setNotice({
        type: "error",
        message:
          "This administrator has not completed the required account verification.",
      });

      return;
    }

    submittingRef.current = true;

    setSubmitting(true);
    setNotice(null);

    const controller = new AbortController();

    controllerRef.current = controller;

    const payload = {
      action,
      adminId: administrator.adminId,
      reason: normalizedReason,
      expectedPermissionsVersion:
        administrator.permissionsVersion,
      ...(editsPermissions
        ? { permissions }
        : {}),
    };

    try {
      const result =
        await requestApi<OperationsResult>(
          OPERATIONS_API,
          {
            method: "POST",
            body: JSON.stringify(payload),
            signal: controller.signal,
          }
        );

      const updated =
        result.data?.administrator;

      if (
        !updated ||
        updated.adminId !==
          administrator.adminId ||
        updated.permissionsVersion !==
          administrator.permissionsVersion + 1
      ) {
        setRequiresRefresh(true);

        throw new Error(
          "The updated authorization state could not be confirmed. Refresh before making another change."
        );
      }

      if (!mountedRef.current) {
        return;
      }

      onCompleted(
        updated,
        result.message ??
          "Administrator authorization updated."
      );
    } catch (error) {
      if (
        !mountedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      setNotice(getErrorNotice(error));

      if (
        !(error instanceof ApiError) ||
        [401, 403, 408, 409].includes(
          error.status
        ) ||
        error.status >= 500
      ) {
        setRequiresRefresh(true);
      }
    } finally {
      submittingRef.current = false;

      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="operations-review-title"
      onCancel={(event) => {
        event.preventDefault();

        if (!submittingRef.current) {
          onClose();
        }
      }}
      className="m-auto max-h-[92dvh] w-[calc(100%-24px)] max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60"
    >
      <form
        onSubmit={submit}
        className="flex max-h-[92dvh] flex-col"
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 p-5 sm:p-6">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-600">
              <ShieldCheck size={15} />
              Main Admin authorization
            </div>

            <h2
              id="operations-review-title"
              className="text-xl font-bold text-slate-950"
            >
              {ACTION_LABELS[action]}
            </h2>

            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
              {ACTION_DESCRIPTIONS[action]}
            </p>
          </div>

          <button
            type="button"
            aria-label="Close authorization review"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          >
            <X size={21} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
          {notice && (
            <NoticeBanner notice={notice} />
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="break-words font-bold text-slate-950">
                  {administrator.fullName}
                </h3>

                <p className="mt-1 break-all text-sm text-slate-500">
                  {administrator.email}
                </p>

                <p className="mt-2 break-all font-mono text-xs font-semibold text-blue-700">
                  {administrator.adminId}
                </p>
              </div>

              <StatusBadge
                status={
                  administrator.mainAdminApprovalStatus
                }
              />
            </div>

            <div className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-slate-500">
                  Email verification
                </p>

                <p className="mt-1 text-sm font-semibold">
                  {administrator.isEmailVerified
                    ? "Verified"
                    : "Not verified"}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-500">
                  Account status
                </p>

                <p className="mt-1 text-sm font-semibold">
                  {administrator.isActive
                    ? "Active"
                    : "Inactive"}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-500">
                  Permissions version
                </p>

                <p className="mt-1 text-sm font-semibold">
                  {administrator.permissionsVersion}
                </p>
              </div>
            </div>
          </div>

          {editsPermissions && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-900">
                    Operational permissions
                  </h3>

                  <p className="mt-1 text-xs text-slate-500">
                    {selectedCount} of{" "}
                    {PERMISSION_KEYS.length} permissions selected
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      requiresRefresh
                    }
                    onClick={
                      selectWorkflowPermissions
                    }
                    className={secondaryButton}
                  >
                    <Check size={15} />
                    Internship workflow
                  </button>

                  <button
                    type="button"
                    disabled={
                      submitting ||
                      requiresRefresh
                    }
                    onClick={
                      clearSensitivePermissions
                    }
                    className={secondaryButton}
                  >
                    Clear sensitive access
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-6 text-blue-800">
                Required permission dependencies are selected automatically. Review every granted permission before confirming. The internship workflow preset includes payment review, approval, rejection, credential generation and dashboard activation.
              </div>

              {[
                {
                  title: "Workspace access",
                  keys: PERMISSION_KEYS.filter(
                    (key) =>
                      !SENSITIVE_PERMISSIONS.includes(
                        key
                      )
                  ),
                },
                {
                  title: "Protected operational access",
                  keys: SENSITIVE_PERMISSIONS,
                },
              ].map((group) => (
                <div
                  key={group.title}
                  className="overflow-hidden rounded-xl border border-slate-200"
                >
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                    <h4 className="text-sm font-bold text-slate-800">
                      {group.title}
                    </h4>
                  </div>

                  <div className="grid gap-px bg-slate-100 sm:grid-cols-2">
                    {group.keys.map((key) => (
                      <label
                        key={key}
                        className={`flex cursor-pointer items-start gap-3 bg-white p-4 transition hover:bg-blue-50/50 ${
                          submitting ||
                          requiresRefresh
                            ? "cursor-not-allowed opacity-60"
                            : ""
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={
                            permissions[key]
                          }
                          disabled={
                            submitting ||
                            requiresRefresh
                          }
                          onChange={(event) =>
                            changePermission(
                              key,
                              event.target.checked
                            )
                          }
                          className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 accent-blue-600"
                        />

                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">
                            {
                              PERMISSION_LABELS[
                                key
                              ]
                            }
                          </p>

                          <p className="mt-1 text-xs leading-5 text-slate-500">
                            {
                              PERMISSION_DESCRIPTIONS[
                                key
                              ]
                            }
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              ))}

              {dependencyError && (
                <NoticeBanner
                  notice={{
                    type: "error",
                    message: dependencyError,
                  }}
                />
              )}
            </section>
          )}

          {destructive && (
            <NoticeBanner
              notice={{
                type: "warning",
                message:
                  action === "revoke-sessions"
                    ? "The backend will record session revocation. Protected endpoints must enforce the updated session version."
                    : "This action changes administrator authorization. Review the target account carefully before proceeding.",
              }}
            />
          )}

          <div>
            <label
              htmlFor="authorization-reason"
              className="mb-2 block text-sm font-bold text-slate-800"
            >
              Authorization reason
              <span className="ml-1 text-red-600">
                *
              </span>
            </label>

            <textarea
              id="authorization-reason"
              value={reason}
              disabled={
                submitting || requiresRefresh
              }
              minLength={10}
              maxLength={500}
              required
              rows={3}
              onChange={(event) => {
                setReason(
                  event.target.value.replace(
                    /[\r\n]+/g,
                    " "
                  )
                );

                setConfirmed(false);
              }}
              placeholder="Record the business reason for this authorization decision."
              className={`${inputClass} resize-y`}
            />

            <div className="mt-1 flex justify-between gap-3 text-xs text-slate-500">
              <span>
                Required for the authorization audit.
              </span>

              <span>{reason.length}/500</span>
            </div>
          </div>

          <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={
                submitting || requiresRefresh
              }
              onChange={(event) =>
                setConfirmed(event.target.checked)
              }
              className="mt-1 h-4 w-4 shrink-0 accent-blue-600"
            />

            <span className="text-sm leading-6 text-slate-700">
              I have verified the administrator identity and reviewed the authorization change. I understand that this action is recorded by the backend and may require the administrator to sign in again.
            </span>
          </label>
        </div>

        <footer className="flex shrink-0 flex-wrap justify-end gap-3 border-t border-slate-200 bg-white p-4 sm:p-5">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className={secondaryButton}
          >
            Cancel
          </button>

          {requiresRefresh ? (
            <button
              type="button"
              onClick={onConflict}
              className={primaryButton}
            >
              <RefreshCw size={16} />
              Refresh administrator
            </button>
          ) : (
            <button
              type="submit"
              disabled={
                submitting ||
                !confirmed ||
                reason.trim().length < 10 ||
                (editsPermissions &&
                  Boolean(dependencyError))
              }
              className={
                destructive
                  ? dangerButton
                  : primaryButton
              }
            >
              {submitting ? (
                <Loader2
                  size={16}
                  className="animate-spin"
                />
              ) : (
                <ShieldCheck size={16} />
              )}

              {submitting
                ? "Processing..."
                : ACTION_LABELS[action]}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}

function OperationsAdminCard({
  administrator,
  canManagePermissions,
  onReview,
}: {
  administrator: OperationsAdmin;
  canManagePermissions: boolean;
  onReview: (
    administrator: OperationsAdmin,
    action: OperationsAction
  ) => void;
}) {
  const [expanded, setExpanded] =
    useState(false);

  const status =
    administrator.mainAdminApprovalStatus;

  const effective = normalizePermissions(
    administrator.effectivePermissions
  );

  const permissionCount =
    PERMISSION_KEYS.filter(
      (key) => effective[key]
    ).length;

  const workflowReady =
    administrator.accountVerified &&
    administrator.authorizationVerified &&
    WORKFLOW_PERMISSIONS.every(
      (key) => effective[key]
    );

  const canApprove =
    administrator.accountVerified &&
    administrator.isActive &&
    administrator.isEmailVerified &&
    [
      "pending",
      "rejected",
      "revoked",
    ].includes(status);

  const canUpdate =
    status === "approved" &&
    administrator.authorizationVerified &&
    administrator.accountVerified;

  return (
    <article className="rounded-2xl border border-slate-200 bg-white">
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-lg font-bold text-blue-700">
              {administrator.fullName
                ?.trim()
                .slice(0, 1)
                .toUpperCase() || "A"}
            </div>

            <div className="min-w-0">
              <h3 className="break-words text-base font-bold text-slate-950">
                {administrator.fullName}
              </h3>

              <p className="mt-1 break-all text-sm text-slate-500">
                {administrator.email}
              </p>

              <p className="mt-2 break-all font-mono text-xs font-semibold text-blue-700">
                {administrator.adminId}
              </p>
            </div>
          </div>

          <StatusBadge status={status} />
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">
              Email
            </p>

            <p
              className={`mt-1 text-sm font-semibold ${
                administrator.isEmailVerified
                  ? "text-emerald-700"
                  : "text-amber-700"
              }`}
            >
              {administrator.isEmailVerified
                ? "Verified"
                : "Unverified"}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">
              Account
            </p>

            <p className="mt-1 text-sm font-semibold text-slate-800">
              {administrator.isActive
                ? "Active"
                : "Inactive"}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">
              Effective permissions
            </p>

            <p className="mt-1 text-sm font-semibold text-slate-800">
              {permissionCount}/
              {PERMISSION_KEYS.length}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">
              Internship workflow
            </p>

            <p
              className={`mt-1 text-sm font-semibold ${
                workflowReady
                  ? "text-emerald-700"
                  : "text-amber-700"
              }`}
            >
              {workflowReady
                ? "Authorized"
                : "Restricted"}
            </p>
          </div>
        </div>

        {status === "pending" &&
          administrator.accountVerified && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
              <AlertCircle
                size={16}
                className="mt-0.5 shrink-0"
              />

              This account is verified but still requires Main Admin authorization before protected internship operations are available.
            </div>
          )}

        {status === "approved" &&
          !workflowReady && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
              <LockKeyhole
                size={16}
                className="mt-0.5 shrink-0"
              />

              Some internship workflow permissions are unavailable. Review the effective permissions before assigning student applications.
            </div>
          )}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {canApprove &&
            canManagePermissions && (
              <button
                type="button"
                onClick={() =>
                  onReview(
                    administrator,
                    "approve"
                  )
                }
                className={primaryButton}
              >
                <UserCheck size={16} />
                Approve access
              </button>
            )}

          {status === "pending" && (
            <button
              type="button"
              onClick={() =>
                onReview(
                  administrator,
                  "reject"
                )
              }
              className={secondaryButton}
            >
              <UserX size={16} />
              Reject
            </button>
          )}

          {canUpdate &&
            canManagePermissions && (
              <button
                type="button"
                onClick={() =>
                  onReview(
                    administrator,
                    "update-permissions"
                  )
                }
                className={primaryButton}
              >
                <SlidersHorizontal size={16} />
                Manage permissions
              </button>
            )}

          {status === "approved" && (
            <button
              type="button"
              onClick={() =>
                onReview(
                  administrator,
                  "revoke"
                )
              }
              className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-50"
            >
              <ShieldAlert size={16} />
              Revoke access
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              onReview(
                administrator,
                "revoke-sessions"
              )
            }
            className={secondaryButton}
          >
            <KeyRound size={16} />
            Revoke sessions
          </button>

          <button
            type="button"
            aria-expanded={expanded}
            onClick={() =>
              setExpanded((current) => !current)
            }
            className={secondaryButton}
          >
            {expanded
              ? "Hide details"
              : "View details"}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-5 border-t border-slate-200 bg-slate-50 p-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h4 className="mb-2 text-sm font-bold text-slate-950">
                Account information
              </h4>

              <DetailRow
                label="Username"
                value={
                  administrator.username || "—"
                }
              />

              <DetailRow
                label="Role"
                value={administrator.role}
              />

              <DetailRow
                label="Department"
                value={
                  administrator.department ||
                  "—"
                }
              />

              <DetailRow
                label="Registration"
                value={
                  administrator.registrationStatus
                }
              />

              <DetailRow
                label="Registered"
                value={formatDate(
                  administrator.createdAt
                )}
              />

              <DetailRow
                label="Email verified"
                value={formatDate(
                  administrator.emailVerifiedAt
                )}
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h4 className="mb-2 text-sm font-bold text-slate-950">
                Main Admin authorization
              </h4>

              <DetailRow
                label="Approved by"
                value={
                  administrator.mainAdminApprovedBy ||
                  "—"
                }
              />

              <DetailRow
                label="Approved at"
                value={formatDate(
                  administrator.mainAdminApprovedAt
                )}
              />

              <DetailRow
                label="Last reviewed by"
                value={
                  administrator.mainAdminReviewedBy ||
                  "—"
                }
              />

              <DetailRow
                label="Permissions version"
                value={
                  administrator.permissionsVersion
                }
              />

              <DetailRow
                label="Permissions updated"
                value={formatDate(
                  administrator.permissionsUpdatedAt
                )}
              />

              <DetailRow
                label="Sessions revoked"
                value={formatDate(
                  administrator.sessionsRevokedAt
                )}
              />
            </div>
          </div>

          {(administrator.mainAdminApprovalReason ||
            administrator.mainAdminRevocationReason ||
            administrator.permissionsUpdateReason) && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h4 className="text-sm font-bold text-slate-900">
                Authorization record
              </h4>

              {administrator.mainAdminApprovalReason && (
                <p className="mt-3 break-words text-sm leading-6 text-slate-600">
                  Review reason:{" "}
                  {
                    administrator.mainAdminApprovalReason
                  }
                </p>
              )}

              {administrator.mainAdminRevocationReason && (
                <p className="mt-3 break-words text-sm leading-6 text-slate-600">
                  Revocation reason:{" "}
                  {
                    administrator.mainAdminRevocationReason
                  }
                </p>
              )}

              {administrator.permissionsUpdateReason && (
                <p className="mt-3 break-words text-sm leading-6 text-slate-600">
                  Permission update reason:{" "}
                  {
                    administrator.permissionsUpdateReason
                  }
                </p>
              )}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="mb-4 text-sm font-bold text-slate-950">
              Effective permissions
            </h4>

            <div className="grid gap-2 sm:grid-cols-2">
              {PERMISSION_KEYS.map((key) => (
                <div
                  key={key}
                  className="flex items-center gap-2 rounded-lg border border-slate-100 p-3 text-xs font-medium"
                >
                  {effective[key] ? (
                    <CheckCircle2
                      size={15}
                      className="shrink-0 text-emerald-600"
                    />
                  ) : (
                    <LockKeyhole
                      size={15}
                      className="shrink-0 text-slate-400"
                    />
                  )}

                  <span
                    className={
                      effective[key]
                        ? "text-slate-800"
                        : "text-slate-500"
                    }
                  >
                    {PERMISSION_LABELS[key]}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function OperationsManagement({
  canManagePermissions,
  onAuthorizationFailure,
}: {
  canManagePermissions: boolean;
  onAuthorizationFailure: () => void;
}) {
  const [administrators, setAdministrators] =
    useState<OperationsAdmin[]>([]);

  const [loading, setLoading] =
    useState(true);

  const [loaded, setLoaded] =
    useState(false);

  const [notice, setNotice] =
    useState<Notice | null>(null);

  const [search, setSearch] = useState("");

  const [query, setQuery] = useState("");

  const [status, setStatus] =
    useState("all");

  const [page, setPage] = useState(1);

  const [total, setTotal] = useState(0);

  const [totalPages, setTotalPages] =
    useState(0);

  const [dependencies, setDependencies] =
    useState<PermissionDependencies>(
      DEFAULT_DEPENDENCIES
    );

  const [review, setReview] =
    useState<ReviewState | null>(null);

  const controllerRef =
    useRef<AbortController | null>(null);

  const mountedRef = useRef(false);

  const loadAdministrators =
    useCallback(async () => {
      controllerRef.current?.abort();

      const controller =
        new AbortController();

      controllerRef.current = controller;

      setLoading(true);
      setLoaded(false);
      setNotice(null);

      const params = new URLSearchParams({
        resource: "student-admins",
        page: String(page),
        limit: String(PAGE_SIZE),
        status,
        search: query,
      });

      try {
        const result =
          await requestApi<OperationsList>(
            `${API_URL}?${params.toString()}`,
            {
              signal: controller.signal,
            }
          );

        const data = result.data;

        if (
          !data ||
          !Array.isArray(
            data.administrators
          ) ||
          !Number.isSafeInteger(data.total) ||
          data.total < 0 ||
          !Number.isSafeInteger(
            data.totalPages
          ) ||
          data.totalPages < 0
        ) {
          throw new Error(
            "The server returned an invalid administrator list."
          );
        }

        if (
          !mountedRef.current ||
          controller.signal.aborted
        ) {
          return;
        }

        if (!Array.isArray(data.permissionKeys) || data.permissionKeys.length !== PERMISSION_KEYS.length || !PERMISSION_KEYS.every((key) => data.permissionKeys.includes(key))) throw new Error("Administrator permission configuration is incompatible. Refresh after updating the backend.");
        setAdministrators(
          data.administrators
        );

        setTotal(data.total);

        setTotalPages(data.totalPages);

        setDependencies(
          data.permissionDependencies ??
            DEFAULT_DEPENDENCIES
        );

        setLoaded(true);

        if (
          data.totalPages > 0 &&
          page > data.totalPages
        ) {
          setPage(data.totalPages);
        }
      } catch (error) {
        if (
          !mountedRef.current ||
          controller.signal.aborted
        ) {
          return;
        }

        setAdministrators([]);
        setTotal(0);
        setTotalPages(0);
        setLoaded(false);

        setNotice(getErrorNotice(error));

        if (
          error instanceof ApiError &&
          [401, 403].includes(error.status)
        ) {
          onAuthorizationFailure();
        }
      } finally {
        if (
          mountedRef.current &&
          !controller.signal.aborted
        ) {
          setLoading(false);
        }
      }
    }, [
      page,
      query,
      status,
      onAuthorizationFailure,
    ]);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadAdministrators();
    }, 0);

    return () => {
      window.clearTimeout(timeout);
      controllerRef.current?.abort();
    };
  }, [loadAdministrators]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setPage(1);
      setQuery(search.trim());
    }, 350);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [search]);

  function openReview(
    administrator: OperationsAdmin,
    action: OperationsAction
  ) {
    if (loading || !loaded) {
      return;
    }

    if (
      (
        action === "approve" ||
        action === "update-permissions"
      ) &&
      !canManagePermissions
    ) {
      setNotice({
        type: "error",
        message:
          "You do not have permission to manage administrator permissions.",
      });

      return;
    }

    setReview({
      administrator,
      action,
    });
  }

  function handleCompleted(
    administrator: OperationsAdmin,
    message: string
  ) {
    setReview(null);

    setAdministrators((current) =>
      current
        .map((record) =>
          record.adminId ===
          administrator.adminId
            ? administrator
            : record
        )
        .filter(
          (record) =>
            status === "all" ||
            record.mainAdminApprovalStatus ===
              status
        )
    );

    setLoaded(false);

    void loadAdministrators().then(() => {
      if (mountedRef.current) {
        setNotice((current) =>
          current?.type === "error"
            ? current
            : {
                type: "success",
                message,
              }
        );
      }
    });
  }

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeading
          icon={<Users size={22} />}
          title="Student Operations administrators"
          description="Review administrator registrations, grant protected internship permissions and manage authorization from the Main Admin workspace."
        />

        <div className="grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Matching accounts
            </p>

            <p className="mt-2 text-3xl font-bold text-slate-950">
              {loaded ? total : "—"}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Approved on this page
            </p>

            <p className="mt-2 text-3xl font-bold text-emerald-700">
              {loaded
                ? administrators.filter(
                    (record) =>
                      record.mainAdminApprovalStatus ===
                      "approved"
                  ).length
                : "—"}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Pending on this page
            </p>

            <p className="mt-2 text-3xl font-bold text-amber-700">
              {loaded
                ? administrators.filter(
                    (record) =>
                      record.mainAdminApprovalStatus ===
                      "pending"
                  ).length
                : "—"}
            </p>
          </div>
        </div>
      </Panel>

      <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck
            size={21}
            className="mt-0.5 shrink-0 text-blue-700"
          />

          <div>
            <p className="text-sm font-bold text-blue-900">
              Main Admin permission workflow
            </p>

            <p className="mt-1 text-sm leading-6 text-blue-800">
              To authorize student internship reviews, select a verified administrator, approve access or manage permissions, and review the Internship workflow permission preset. Approval and credential generation remain protected by server-side validation.
            </p>
          </div>
        </div>
      </div>

      {notice && (
        <NoticeBanner
          notice={notice}
          onClose={() => setNotice(null)}
        />
      )}

      <Panel className="p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row">
          <div className="relative min-w-0 flex-1">
            <Search
              size={18}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />

            <input
              aria-label="Search administrators"
              value={search}
              maxLength={120}
              onChange={(event) =>
                setSearch(event.target.value)
              }
              placeholder="Search name, email, username or admin ID..."
              className={`${inputClass} pl-11`}
            />
          </div>

          <select
            aria-label="Filter approval status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
            className={`${inputClass} lg:w-52`}
          >
            <option value="all">
              All administrators
            </option>

            <option value="pending">
              Pending approval
            </option>

            <option value="approved">
              Approved
            </option>

            <option value="rejected">
              Rejected
            </option>

            <option value="revoked">
              Revoked
            </option>
          </select>

          <button
            type="button"
            disabled={loading || Boolean(review)}
            onClick={() =>
              void loadAdministrators()
            }
            className={secondaryButton}
          >
            <RefreshCw
              size={16}
              className={
                loading
                  ? "animate-spin"
                  : ""
              }
            />

            Refresh
          </button>
        </div>
      </Panel>

      {loading ? (
        <Panel>
          <LoadingState message="Loading administrator records..." />
        </Panel>
      ) : !loaded ? (
        <Panel className="p-8 text-center">
          <ShieldAlert
            size={36}
            className="mx-auto text-amber-500"
          />

          <h3 className="mt-4 font-bold text-slate-900">
            Administrator records unavailable
          </h3>

          <p className="mt-2 text-sm text-slate-500">
            Check your Main Admin authorization and retry.
          </p>

          <button
            type="button"
            onClick={() =>
              void loadAdministrators()
            }
            className={`${secondaryButton} mt-5`}
          >
            Retry
          </button>
        </Panel>
      ) : administrators.length === 0 ? (
        <Panel className="p-10 text-center">
          <Users
            size={40}
            className="mx-auto text-slate-300"
          />

          <h3 className="mt-4 font-bold text-slate-900">
            No matching administrators
          </h3>

          <p className="mt-2 text-sm text-slate-500">
            No administrator registrations match the current search and approval status.
          </p>

          <button
            type="button"
            onClick={() => {
              setSearch("");
              setQuery("");
              setStatus("all");
              setPage(1);
            }}
            className={`${secondaryButton} mt-5`}
          >
            Clear filters
          </button>
        </Panel>
      ) : (
        <div className="space-y-4">
          {administrators.map(
            (administrator) => (
              <OperationsAdminCard
                key={administrator.id}
                administrator={administrator}
                canManagePermissions={
                  canManagePermissions
                }
                onReview={openReview}
              />
            )
          )}
        </div>
      )}

      {loaded && totalPages > 0 && (
        <Panel className="flex flex-wrap items-center justify-between gap-4 p-4">
          <p className="text-sm text-slate-500">
            Page{" "}
            <strong className="text-slate-900">
              {page}
            </strong>{" "}
            of {totalPages} · {total} records
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Previous page"
              disabled={
                page <= 1 || loading
              }
              onClick={() =>
                setPage((current) =>
                  Math.max(1, current - 1)
                )
              }
              className={secondaryButton}
            >
              <ChevronLeft size={17} />
              Previous
            </button>

            <button
              type="button"
              aria-label="Next page"
              disabled={
                page >= totalPages ||
                loading
              }
              onClick={() =>
                setPage((current) =>
                  Math.min(
                    totalPages,
                    current + 1
                  )
                )
              }
              className={secondaryButton}
            >
              Next
              <ChevronRight size={17} />
            </button>
          </div>
        </Panel>
      )}

      {review && (
        <OperationsReviewDialog
          key={`${review.administrator.adminId}-${review.administrator.permissionsVersion}-${review.action}`}
          review={review}
          dependencies={dependencies}
          onClose={() => setReview(null)}
          onCompleted={handleCompleted}
          onConflict={() => {
            setReview(null);
            void loadAdministrators();
          }}
        />
      )}
    </div>
  );
}

function InternshipConfiguration({
  plans,
  flowLimits,
  assessmentPolicy,
}: {
  plans: InternshipPlan[];
  flowLimits: FlowLimits | null;
  assessmentPolicy: AssessmentPolicy | null;
}) {
  const configurationValid =
    plans.length === 3 &&
    flowLimits !== null && assessmentPolicy !== null;

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeading
          icon={<GraduationCap size={22} />}
          title="Internship plan configuration"
          description="Read-only plan configuration returned by the protected Main Admin settings API."
        />

        {!configurationValid ? (
          <div className="p-5 sm:p-6">
            <NoticeBanner
              notice={{
                type: "error",
                message:
                  "The server plan configuration is unavailable or does not match the expected internship flow. Review the backend configuration before processing new internship payments.",
              }}
            />
          </div>
        ) : (
          <div className="grid gap-4 p-5 md:grid-cols-3 sm:p-6">
            {plans.map((plan) => (
              <div
                key={plan.code}
                className="rounded-2xl border border-slate-200 p-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                    <GraduationCap size={20} />
                  </div>

                  <LockKeyhole
                    size={15}
                    className="text-slate-400"
                  />
                </div>

                <h3 className="mt-5 text-lg font-bold text-slate-950">
                  {plan.name}
                </h3>

                <p className="mt-1 text-xs text-slate-500">
                  {plan.durationDays} internship days
                </p>

                <p className="mt-4 text-4xl font-black tracking-tight text-slate-950">
                  {formatCurrency(plan.amount)}
                </p>

                <p className="mt-1 text-xs text-slate-500">
                  Configured plan amount
                </p>

                <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
                  <DetailRow
                    label="Plan code"
                    value={plan.code}
                  />

                  <DetailRow
                    label="Duration"
                    value={`${plan.durationDays} days`}
                  />

                  <DetailRow
                    label="Gateway amount"
                    value={`${plan.amountInPaise.toLocaleString("en-IN")} paise`}
                  />

                  <DetailRow
                    label="Currency"
                    value={plan.currency}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel>
        <PanelHeading
          icon={<Clock3 size={22} />}
          title="Workflow time limits"
          description="Expected server configuration for plan selection, payment checkout and temporary dashboard credentials."
        />

        <div className="grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
          {[
            {
              title: "Plan selection",
              value: flowLimits
                ? `${flowLimits.planSelectionHours} hours`
                : "Unavailable",
              description:
                "Selection window following assessment qualification.",
            },
            {
              title: "Payment checkout",
              value: flowLimits
                ? `${flowLimits.checkoutMinutes} minutes`
                : "Unavailable",
              description:
                "Maximum checkout window, subject to the original selection deadline.",
            },
            {
              title: "Initial credentials",
              value: flowLimits
                ? `${flowLimits.initialCredentialsDays} days`
                : "Unavailable",
              description:
                "Temporary credential validity before the required password change.",
            },
          ].map((item) => (
            <div
              key={item.title}
              className="rounded-xl border border-slate-200 bg-slate-50 p-5"
            >
              <p className="text-sm font-semibold text-slate-600">
                {item.title}
              </p>

              <p className="mt-3 text-2xl font-bold text-blue-700">
                {item.value}
              </p>

              <p className="mt-3 text-xs leading-5 text-slate-500">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </Panel>

      <Panel>
        <PanelHeading icon={<ShieldCheck size={22} />} title="Assessment qualification policy" description="Server-controlled admission assessment. Configuration is read-only." />
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4 sm:p-6">
          {[
            ["Questions", assessmentPolicy ? `${assessmentPolicy.totalQuestions} MCQs` : "Unavailable"],
            ["Passing score", assessmentPolicy ? `${assessmentPolicy.passingMarks}/${assessmentPolicy.totalMarks}` : "Unavailable"],
            ["Duration", assessmentPolicy ? `${assessmentPolicy.durationMinutes} minutes` : "Unavailable"],
            ["Coding assessment", assessmentPolicy ? "Disabled" : "Unavailable"],
          ].map(([label, value]) => <div key={label} className="rounded-2xl border border-slate-200 bg-slate-50 p-5"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-3 text-xl font-bold text-slate-950">{value}</p></div>)}
        </div>
      </Panel>

      <Panel>
        <PanelHeading
          icon={<CreditCard size={22} />}
          title="Student internship lifecycle"
          description="Required sequence from student registration to internship dashboard activation."
        />

        <div className="p-5 sm:p-6">
          {WORKFLOW_STEPS.map(
            (step, index) => (
              <div
                key={step.title}
                className="relative flex gap-4 pb-6 last:pb-0"
              >
                {index <
                  WORKFLOW_STEPS.length - 1 && (
                  <div className="absolute bottom-0 left-[17px] top-9 w-px bg-slate-200" />
                )}

                <div className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-sm font-bold text-blue-700">
                  {index + 1}
                </div>

                <div className="pt-1">
                  <h3 className="text-sm font-bold text-slate-900">
                    {step.title}
                  </h3>

                  <p className="mt-1 text-sm leading-6 text-slate-500">
                    {step.description}
                  </p>
                </div>
              </div>
            )
          )}
        </div>
      </Panel>

      <NoticeBanner
        notice={{
          type: "warning",
          message:
            "Plan prices and time limits are intentionally read-only. This page displays the settings API configuration; actual payment, approval and expiry enforcement belongs to the corresponding backend services.",
        }}
      />
    </div>
  );
}

export default function AdminSettingsPage() {
  const [activeTab, setActiveTab] =
    useState<ActiveTab>("general");

  const [settings, setSettings] =
    useState<SettingsState>({
      ...DEFAULT_SETTINGS,
    });

  const [savedSettings, setSavedSettings] =
    useState<SettingsState>({
      ...DEFAULT_SETTINGS,
    });

  const [capabilities, setCapabilities] =
    useState<Capabilities>({
      ...DEFAULT_CAPABILITIES,
    });

  const [meta, setMeta] =
    useState<ApiMeta>({});

  const [plans, setPlans] =
    useState<InternshipPlan[]>([]);

  const [assessmentPolicy, setAssessmentPolicy] = useState<AssessmentPolicy | null>(null);

  const [flowLimits, setFlowLimits] =
    useState<FlowLimits | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [loaded, setLoaded] =
    useState(false);

  const [saving, setSaving] =
    useState(false);

  const [notice, setNotice] =
    useState<Notice | null>(null);

  const [lastSyncedAt, setLastSyncedAt] =
    useState("");

  const [requiresReload, setRequiresReload] =
    useState(false);

  const mountedRef = useRef(false);

  const savingRef = useRef(false);

  const controllerRef =
    useRef<AbortController | null>(null);

  const saveControllerRef =
    useRef<AbortController | null>(null);

  const changedFields = useMemo(
    () =>
      (
        Object.keys(
          DEFAULT_SETTINGS
        ) as Array<keyof SettingsState>
      ).filter(
        (key) =>
          settings[key] !==
          savedSettings[key]
      ),
    [settings, savedSettings]
  );

  const hasChanges =
    changedFields.length > 0;

  const canEdit =
    loaded &&
    !loading &&
    !saving &&
    !requiresReload &&
    capabilities.manageSettings;

  const canManageOperations =
    loaded &&
    capabilities.manageStudentOperationsAdmins;

  const loadSettings =
    useCallback(async () => {
      if (savingRef.current) {
        return;
      }

      controllerRef.current?.abort();

      const controller =
        new AbortController();

      controllerRef.current = controller;

      setLoading(true);
      setLoaded(false);
      setNotice(null);

      try {
        const result =
          await requestApi<SettingsState>(
            API_URL,
            {
              signal: controller.signal,
            }
          );

        if (result.meta?.authenticated !== true) throw new ApiError("Main Admin authentication required.", 401);
        const normalized =
          normalizeSettings(result.data);

        const nextCapabilities =
          normalizeCapabilities(
            result.capabilities
          );

        if (
          !mountedRef.current ||
          controller.signal.aborted
        ) {
          return;
        }

        setSettings(normalized);
        setSavedSettings(normalized);

        setMeta(result.meta ?? {});
        setAssessmentPolicy(normalizeAssessmentPolicy(result.assessmentPolicy));

        setCapabilities(
          nextCapabilities
        );

        setPlans(
          normalizePlans(
            result.internshipPlans
          )
        );

        setFlowLimits(
          normalizeFlowLimits(
            result.flowLimits
          )
        );

        setLastSyncedAt(
          result.meta?.generatedAt ??
            new Date().toISOString()
        );

        setRequiresReload(false);
        setLoaded(true);

        if (
          !nextCapabilities.manageStudentOperationsAdmins
        ) {
          setActiveTab((current) =>
            current === "operations"
              ? "general"
              : current
          );
        }
      } catch (error) {
        if (
          !mountedRef.current ||
          controller.signal.aborted
        ) {
          return;
        }

        setLoaded(false);

        setCapabilities({
          ...DEFAULT_CAPABILITIES,
        });

        setMeta({});
        setPlans([]);
        setFlowLimits(null);
        setAssessmentPolicy(null);
        if (error instanceof ApiError && error.status === 401) window.location.replace("/admin/login");

        setNotice(getErrorNotice(error));
      } finally {
        if (
          mountedRef.current &&
          !controller.signal.aborted
        ) {
          setLoading(false);
        }
      }
    }, []);

  useEffect(() => {
    mountedRef.current = true;

    const loadTimer = window.setTimeout(() => {
      void loadSettings();
    }, 0);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(loadTimer);

      controllerRef.current?.abort();

      saveControllerRef.current?.abort();
    };
  }, [loadSettings]);

  useEffect(() => {
    if (!hasChanges && !saving) {
      return;
    }

    const handleBeforeUnload = (
      event: BeforeUnloadEvent
    ) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener(
      "beforeunload",
      handleBeforeUnload
    );

    return () => {
      window.removeEventListener(
        "beforeunload",
        handleBeforeUnload
      );
    };
  }, [hasChanges, saving]);

  const handleAuthorizationFailure =
    useCallback(() => {
      setCapabilities((current) => ({
        ...current,
        manageStudentOperationsAdmins:
          false,
        manageStudentOperationsPermissions:
          false,
      }));

      setActiveTab("general");

      setNotice({
        type: "error",
        message:
          "Student Operations management authorization is unavailable. Refresh your Main Admin session before continuing.",
      });
    }, []);

  function updateSetting<
    K extends keyof SettingsState
  >(
    key: K,
    value: SettingsState[K]
  ) {
    if (!canEdit) {
      return;
    }

    if (
      key === "maintenanceMode" &&
      !capabilities.manageMaintenanceMode
    ) {
      return;
    }
    if (
      key === "placementModuleEnabled" &&
      !capabilities.managePlacementModule
    ) {
      return;
    }

    setSettings((current) => ({
      ...current,
      [key]: value,
    }));

    setNotice(null);
  }

  function discardChanges() {
    if (savingRef.current) {
      return;
    }

    setSettings({
      ...savedSettings,
    });

    setNotice(null);
  }

  function restoreDefaults() {
    if (!canEdit) {
      return;
    }

    setSettings({
      ...DEFAULT_SETTINGS,
      maintenanceMode:
        capabilities.manageMaintenanceMode
          ? DEFAULT_SETTINGS.maintenanceMode
          : savedSettings.maintenanceMode,
      placementModuleEnabled:
        capabilities.managePlacementModule
          ? DEFAULT_SETTINGS.placementModuleEnabled
          : savedSettings.placementModuleEnabled,
    });

    setNotice({
      type: "warning",
      message:
        "Default values have been applied to the form only. Review and save to persist them.",
    });
  }

  function refreshSettings() {
    if (savingRef.current) {
      return;
    }

    if (hasChanges) {
      const confirmed = window.confirm(
        "Refreshing will discard unsaved settings changes. Continue?"
      );

      if (!confirmed) {
        return;
      }
    }

    void loadSettings();
  }

  async function saveSettings(
    event?: FormEvent<HTMLFormElement>
  ) {
    event?.preventDefault();

    if (
      !canEdit ||
      !hasChanges ||
      savingRef.current
    ) {
      return;
    }

    const validationError =
      validateSettings(settings);

    if (validationError) {
      setNotice({
        type: "error",
        message: validationError,
      });

      return;
    }

    if (
      settings.maintenanceMode !==
        savedSettings.maintenanceMode &&
      !capabilities.manageMaintenanceMode
    ) {
      setNotice({
        type: "error",
        message:
          "Only an authorized Super Admin can modify maintenance mode.",
      });

      return;
    }
    if (
      settings.placementModuleEnabled !==
        savedSettings.placementModuleEnabled &&
      !capabilities.managePlacementModule
    ) {
      setNotice({
        type: "error",
        message: "Only an authorized Super Admin can change Placement availability.",
      });
      return;
    }

    if (
      settings.maintenanceMode !==
      savedSettings.maintenanceMode
    ) {
      const confirmed = window.confirm(
        settings.maintenanceMode
          ? "Enable the stored maintenance mode preference?"
          : "Disable the stored maintenance mode preference?"
      );

      if (!confirmed) {
        return;
      }
    }
    if (
      settings.placementModuleEnabled !==
      savedSettings.placementModuleEnabled
    ) {
      const confirmed = window.confirm(
        settings.placementModuleEnabled
          ? "Enable the Student and Student Admin Placement modules?"
          : "Lock the Student and Student Admin Placement modules?"
      );
      if (!confirmed) return;
    }

    const normalized: SettingsState = {
      ...settings,
      companyName: settings.companyName
        .normalize("NFKC")
        .trim(),
      supportEmail: settings.supportEmail
        .normalize("NFKC")
        .trim()
        .toLowerCase(),
      supportPhone: settings.supportPhone
        .normalize("NFKC")
        .trim(),
      officeLocation: settings.officeLocation
        .normalize("NFKC")
        .trim(),
    };

    const payload = Object.fromEntries(
      (
        Object.keys(
          DEFAULT_SETTINGS
        ) as Array<keyof SettingsState>
      )
        .filter(
          (key) =>
            normalized[key] !==
            savedSettings[key]
        )
        .map((key) => [
          key,
          normalized[key],
        ])
    );

    if (
      Object.keys(payload).length === 0
    ) {
      setSettings({
        ...savedSettings,
      });

      return;
    }

    savingRef.current = true;

    setSaving(true);
    setNotice(null);

    controllerRef.current?.abort();

    const controller =
      new AbortController();

    saveControllerRef.current =
      controller;

    try {
      const result =
        await requestApi<SettingsState>(
          API_URL,
          {
            method: "PUT",
            body: JSON.stringify(payload),
            signal: controller.signal,
          }
        );

      const updated =
        normalizeSettings(result.data);

      if (
        !mountedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      setSettings(updated);
      setSavedSettings(updated);

      setMeta((current) => ({
        ...current,
        ...result.meta,
      }));

      if (result.internshipPlans) {
        setPlans(
          normalizePlans(
            result.internshipPlans
          )
        );
      }

      setAssessmentPolicy(normalizeAssessmentPolicy(result.assessmentPolicy));
      if (result.flowLimits) {
        setFlowLimits(
          normalizeFlowLimits(
            result.flowLimits
          )
        );
      }

      setLastSyncedAt(
        result.meta?.generatedAt ??
          new Date().toISOString()
      );

      setNotice({
        type: "success",
        message:
          result.message ??
          "Settings saved successfully.",
      });
    } catch (error) {
      if (
        !mountedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      setNotice(getErrorNotice(error));

      if (
        !(error instanceof ApiError) ||
        [401, 403, 408, 409].includes(
          error.status
        ) ||
        error.status >= 500
      ) {
        setRequiresReload(true);
      }

      if (
        error instanceof ApiError &&
        [401, 403].includes(error.status)
      ) {
        setCapabilities({
          ...DEFAULT_CAPABILITIES,
        });
      }
    } finally {
      savingRef.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  const tabs: Array<{
    key: ActiveTab;
    label: string;
    icon: ReactNode;
    visible: boolean;
  }> = [
    {
      key: "general",
      label: "General settings",
      icon: <Settings size={17} />,
      visible: true,
    },
    {
      key: "operations",
      label: "Student Operations Admins",
      icon: <Users size={17} />,
      visible: canManageOperations,
    },
    {
      key: "plans",
      label: "Internship plans",
      icon: <GraduationCap size={17} />,
      visible: loaded,
    },
    {
      key: "security",
      label: "Security & access",
      icon: <ShieldCheck size={17} />,
      visible: loaded,
    },
  ];

  return (
    <main className="min-h-full bg-slate-50 px-3 py-5 text-slate-900 sm:px-6 sm:py-7 lg:px-8">
      <div className="mx-auto max-w-[1500px] space-y-6">
        <header className="flex flex-col justify-between gap-5 xl:flex-row xl:items-end">
          <div>
            <div className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-blue-700">
              <ShieldCheck size={15} />
              CyberNet Careers · Main Admin
            </div>

            <h1 className="text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
              Settings{" "}
              <span className="text-blue-600">
                & Controls
              </span>
            </h1>

            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-500">
              Manage company configuration, Student Operations authorization, internship plans and protected platform controls.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold ${
                loaded &&
                !requiresReload
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  loaded &&
                  !requiresReload
                    ? "bg-emerald-500"
                    : "bg-amber-500"
                }`}
              />

              {loading
                ? "Connecting"
                : loaded &&
                    !requiresReload
                  ? "API connected"
                  : "Check connection"}
            </span>

            <button
              type="button"
              disabled={loading || saving}
              onClick={refreshSettings}
              className={secondaryButton}
            >
              <RefreshCw
                size={16}
                className={
                  loading
                    ? "animate-spin"
                    : ""
                }
              />

              Refresh
            </button>

            {activeTab === "general" && (
              <button
                type="button"
                disabled={
                  !canEdit ||
                  !hasChanges
                }
                onClick={() =>
                  void saveSettings()
                }
                className={primaryButton}
              >
                {saving ? (
                  <Loader2
                    size={16}
                    className="animate-spin"
                  />
                ) : (
                  <Save size={16} />
                )}

                {saving
                  ? "Saving..."
                  : "Save settings"}
              </button>
            )}
          </div>
        </header>

        {notice && (
          <NoticeBanner
            notice={notice}
            onClose={() => setNotice(null)}
          />
        )}

        {requiresReload && (
          <NoticeBanner
            notice={{
              type: "warning",
              message:
                "The latest settings state must be reloaded before further changes can be submitted.",
            }}
          />
        )}

        {loaded &&
          savedSettings.maintenanceMode && (
            <NoticeBanner
              notice={{
                type: "warning",
                message:
                  "Maintenance mode is enabled in the stored configuration. Public route restrictions depend on server-side maintenance enforcement.",
              }}
            />
          )}

        <nav
          aria-label="Settings sections"
          className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm"
        >
          {tabs
            .filter((tab) => tab.visible)
            .map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-current={
                  activeTab === tab.key
                    ? "page"
                    : undefined
                }
                disabled={saving || loading}
                onClick={() =>
                  setActiveTab(tab.key)
                }
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition disabled:opacity-50 ${
                  activeTab === tab.key
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
        </nav>

        {loading ? (
          <Panel>
            <LoadingState message="Loading Main Admin configuration..." />
          </Panel>
        ) : !loaded ? (
          <Panel className="p-10 text-center">
            <ShieldAlert
              size={44}
              className="mx-auto text-amber-500"
            />

            <h2 className="mt-4 text-xl font-bold text-slate-950">
              Settings unavailable
            </h2>

            <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-500">
              An authenticated and authorized administrator session is required. No configuration changes can be submitted until the server confirms access.
            </p>

            <button
              type="button"
              onClick={refreshSettings}
              className={`${primaryButton} mt-5`}
            >
              <RefreshCw size={16} />
              Retry connection
            </button>
          </Panel>
        ) : (
          <>
            {activeTab === "general" && (
              <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_330px]">
                <form
                  onSubmit={saveSettings}
                  className="min-w-0 space-y-5"
                >
                  {!capabilities.manageSettings && (
                    <NoticeBanner
                      notice={{
                        type: "warning",
                        message:
                          "Your current administrator role has read-only settings access.",
                      }}
                    />
                  )}

                  <Panel>
                    <PanelHeading
                      icon={<Building2 size={22} />}
                      title="Company information"
                      description="Maintain company identity and public support contact information."
                    />

                    <div className="grid gap-5 p-5 sm:grid-cols-2 sm:p-6">
                      <div className="sm:col-span-2">
                        <TextField
                          name="companyName"
                          label="Company name"
                          value={
                            settings.companyName
                          }
                          maxLength={120}
                          disabled={!canEdit}
                          icon={
                            <Building2 size={17} />
                          }
                          onChange={(value) =>
                            updateSetting(
                              "companyName",
                              value
                            )
                          }
                        />
                      </div>

                      <TextField
                        name="supportEmail"
                        label="Support email"
                        type="email"
                        value={
                          settings.supportEmail
                        }
                        maxLength={254}
                        disabled={!canEdit}
                        icon={<Mail size={17} />}
                        onChange={(value) =>
                          updateSetting(
                            "supportEmail",
                            value
                          )
                        }
                      />

                      <TextField
                        name="supportPhone"
                        label="Support phone"
                        type="tel"
                        value={
                          settings.supportPhone
                        }
                        maxLength={40}
                        disabled={!canEdit}
                        icon={<Phone size={17} />}
                        onChange={(value) =>
                          updateSetting(
                            "supportPhone",
                            value
                          )
                        }
                      />

                      <div className="sm:col-span-2">
                        <TextField
                          name="officeLocation"
                          label="Office location"
                          value={
                            settings.officeLocation
                          }
                          maxLength={180}
                          disabled={!canEdit}
                          icon={
                            <MapPin size={17} />
                          }
                          onChange={(value) =>
                            updateSetting(
                              "officeLocation",
                              value
                            )
                          }
                        />
                      </div>
                    </div>
                  </Panel>

                  <Panel>
                    <PanelHeading
                      icon={<Bell size={22} />}
                      title="Notification preferences"
                      description="Configure stored preferences for platform communication and operational alerts."
                    />

                    <div className="divide-y divide-slate-100">
                      <PreferenceRow
                        title="Email notifications"
                        description="Store the general email notification preference."
                        checked={
                          settings.emailNotifications
                        }
                        disabled={!canEdit}
                        onChange={(value) =>
                          updateSetting(
                            "emailNotifications",
                            value
                          )
                        }
                      />

                      <PreferenceRow
                        title="Application alerts"
                        description="Store the preference for internship application notifications."
                        checked={
                          settings.applicationAlerts
                        }
                        disabled={!canEdit}
                        onChange={(value) =>
                          updateSetting(
                            "applicationAlerts",
                            value
                          )
                        }
                      />

                      <PreferenceRow
                        title="Payment alerts"
                        description="Store the preference for payment-related notifications."
                        checked={
                          settings.paymentAlerts
                        }
                        disabled={!canEdit}
                        onChange={(value) =>
                          updateSetting(
                            "paymentAlerts",
                            value
                          )
                        }
                      />

                      <PreferenceRow
                        title="Certificate alerts"
                        description="Store the preference for certificate activity notifications."
                        checked={
                          settings.certificateAlerts
                        }
                        disabled={!canEdit}
                        onChange={(value) =>
                          updateSetting(
                            "certificateAlerts",
                            value
                          )
                        }
                      />
                    </div>
                  </Panel>

                  <Panel>
                    <PanelHeading
                      icon={
                        <SlidersHorizontal size={22} />
                      }
                      title="Platform controls"
                      description="Protected configuration requiring explicit administrator authorization."
                    />

                    <PreferenceRow
                      title="Maintenance mode"
                      description="Store the platform maintenance preference. Only Super Admin can change this value."
                      checked={
                        settings.maintenanceMode
                      }
                      disabled={
                        !canEdit ||
                        !capabilities.manageMaintenanceMode
                      }
                      onChange={(value) =>
                        updateSetting(
                          "maintenanceMode",
                          value
                        )
                      }
                    />

                    <PreferenceRow
                      title="Placement module"
                      description="Keep Placement locked across Student and Student Admin portals until a Super Admin enables it. Existing Placement records are preserved."
                      checked={settings.placementModuleEnabled}
                      disabled={!canEdit || !capabilities.managePlacementModule}
                      onChange={(value) => updateSetting("placementModuleEnabled", value)}
                    />

                    {!capabilities.manageMaintenanceMode && !capabilities.managePlacementModule && (
                      <div className="flex items-center gap-2 border-t border-slate-100 px-5 py-3 text-xs font-medium text-amber-700">
                        <LockKeyhole size={14} />
                        Super Admin permission required
                      </div>
                    )}
                  </Panel>

                  <Panel className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
                    <div>
                      <h2 className="font-bold text-slate-950">
                        Restore defaults
                      </h2>

                      <p className="mt-1 text-sm leading-6 text-slate-500">
                        Restore the default form values without automatically saving them.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={
                        restoreDefaults
                      }
                      className={secondaryButton}
                    >
                      Restore defaults
                    </button>
                  </Panel>

                  <Panel className="flex flex-wrap items-center justify-between gap-4 p-5">
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {hasChanges
                          ? `${changedFields.length} unsaved change${
                              changedFields.length === 1
                                ? ""
                                : "s"
                            }`
                          : "No unsaved changes"}
                      </p>

                      <p className="mt-1 text-xs text-slate-500">
                        Only modified fields are submitted to the backend.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={
                          !hasChanges ||
                          saving
                        }
                        onClick={
                          discardChanges
                        }
                        className={secondaryButton}
                      >
                        Discard
                      </button>

                      <button
                        type="submit"
                        disabled={
                          !canEdit ||
                          !hasChanges
                        }
                        className={primaryButton}
                      >
                        {saving ? (
                          <Loader2
                            size={16}
                            className="animate-spin"
                          />
                        ) : (
                          <Save size={16} />
                        )}

                        {saving
                          ? "Saving..."
                          : "Save changes"}
                      </button>
                    </div>
                  </Panel>
                </form>

                <aside className="space-y-5 xl:sticky xl:top-5">
                  <Panel className="p-5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white">
                        <ShieldCheck size={23} />
                      </div>

                      <div>
                        <h2 className="font-bold text-slate-950">
                          Admin workspace
                        </h2>

                        <p className="mt-1 text-xs text-slate-500">
                          Server authorization
                        </p>
                      </div>
                    </div>

                    <div className="mt-4">
                      <DetailRow
                        label="Role"
                        value={
                          meta.role ||
                          "Unavailable"
                        }
                      />

                      <DetailRow
                        label="Admin ID"
                        value={
                          meta.adminId ||
                          "Unavailable"
                        }
                      />

                      <DetailRow
                        label="Settings access"
                        value={
                          capabilities.manageSettings
                            ? "Read / write"
                            : "Read only"
                        }
                      />

                      <DetailRow
                        label="Operations access"
                        value={
                          canManageOperations
                            ? "Authorized"
                            : "Restricted"
                        }
                      />

                      <DetailRow
                        label="Last synchronized"
                        value={formatDate(
                          lastSyncedAt
                        )}
                      />
                    </div>
                  </Panel>

                  {canManageOperations && (
                    <Panel className="p-5">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                        <Users size={22} />
                      </div>

                      <h2 className="mt-4 font-bold text-slate-950">
                        Student Operations access
                      </h2>

                      <p className="mt-2 text-sm leading-6 text-slate-500">
                        Approve verified operations administrators and grant the permissions required for student payment review, internship approval and dashboard activation.
                      </p>

                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          setActiveTab(
                            "operations"
                          )
                        }
                        className={`${primaryButton} mt-4 w-full`}
                      >
                        Manage administrators
                      </button>
                    </Panel>
                  )}

                  <Panel className="p-5">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                      <GraduationCap size={22} />
                    </div>

                    <h2 className="mt-4 font-bold text-slate-950">
                      Internship configuration
                    </h2>

                    <div className="mt-3">
                      {plans.length === 3 ? (
                        plans.map((plan) => (
                          <DetailRow
                            key={plan.code}
                            label={`${plan.name} · ${plan.durationDays} days`}
                            value={formatCurrency(
                              plan.amount
                            )}
                          />
                        ))
                      ) : (
                        <p className="text-sm text-amber-700">
                          Configuration unavailable
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        setActiveTab("plans")
                      }
                      className={`${secondaryButton} mt-4 w-full`}
                    >
                      View plan configuration
                    </button>
                  </Panel>
                </aside>
              </div>
            )}

            {activeTab === "operations" &&
              canManageOperations && (
                <OperationsManagement
                  canManagePermissions={
                    capabilities.manageStudentOperationsPermissions
                  }
                  onAuthorizationFailure={
                    handleAuthorizationFailure
                  }
                />
              )}

            {activeTab === "plans" && (
              <InternshipConfiguration
                plans={plans}
                flowLimits={flowLimits}
                assessmentPolicy={assessmentPolicy}
              />
            )}

            {activeTab === "security" && (
              <div className="space-y-5">
                <Panel>
                  <PanelHeading
                    icon={
                      <ShieldCheck size={22} />
                    }
                    title="Authentication and authorization"
                    description="Current administrator capabilities confirmed by the protected settings API."
                  />

                  <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
                    {[
                      {
                        title:
                          "Authenticated administrator",
                        allowed:
                          meta.authenticated ===
                          true,
                      },
                      {
                        title:
                          "Update general settings",
                        allowed:
                          capabilities.manageSettings,
                      },
                      {
                        title:
                          "Manage maintenance mode",
                        allowed:
                          capabilities.manageMaintenanceMode,
                      },
                      {
                        title: "Manage Placement availability",
                        allowed: capabilities.managePlacementModule,
                      },
                      {
                        title:
                          "Manage Operations administrators",
                        allowed:
                          capabilities.manageStudentOperationsAdmins,
                      },
                      {
                        title:
                          "Grant protected permissions",
                        allowed:
                          capabilities.manageStudentOperationsPermissions,
                      },
                    ].map((item) => (
                      <div
                        key={item.title}
                        className="flex items-center gap-3 rounded-xl border border-slate-200 p-4"
                      >
                        {item.allowed ? (
                          <CheckCircle2
                            size={21}
                            className="shrink-0 text-emerald-600"
                          />
                        ) : (
                          <LockKeyhole
                            size={21}
                            className="shrink-0 text-slate-400"
                          />
                        )}

                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {item.title}
                          </p>

                          <p className="mt-1 text-xs text-slate-500">
                            {item.allowed
                              ? "Authorized"
                              : "Restricted"}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>

                <Panel>
                  <PanelHeading
                    icon={
                      <LockKeyhole size={22} />
                    }
                    title="Protected operations"
                    description="Security boundaries for administrator and student internship workflows."
                  />

                  <div className="divide-y divide-slate-100">
                    {[
                      {
                        title:
                          "Main Admin authorization",
                        description:
                          "Protected administrator permissions require authorization through the backend management endpoint.",
                      },
                      {
                        title:
                          "Verified payment review",
                        description:
                          "Student internship approval must validate authoritative payment evidence on the server.",
                      },
                      {
                        title:
                          "Unique dashboard identity",
                        description:
                          "Student dashboard IDs and temporary credentials must be generated and persisted by authorized backend services.",
                      },
                      {
                        title:
                          "Permission version checks",
                        description:
                          "Administrator management requests include the expected permission version to detect conflicting authorization updates.",
                      },
                      {
                        title:
                          "Session revocation",
                        description:
                          "Authorization changes record session revocation information. Protected routes must validate the current session version.",
                      },
                      {
                        title:
                          "Private credentials",
                        description:
                          "Database connection strings, gateway secrets, administrator passwords and temporary student passwords are not requested by this interface.",
                      },
                    ].map((item) => (
                      <div
                        key={item.title}
                        className="flex items-start gap-3 p-5 sm:px-6"
                      >
                        <ShieldCheck
                          size={19}
                          className="mt-0.5 shrink-0 text-blue-600"
                        />

                        <div>
                          <h3 className="text-sm font-bold text-slate-900">
                            {item.title}
                          </h3>

                          <p className="mt-1 text-sm leading-6 text-slate-500">
                            {item.description}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>
              </div>
            )}
          </>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-4 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <ShieldCheck size={15} />
            CyberNet Technology Systems
          </div>

          <span>
            Main Admin · Protected configuration
          </span>
        </footer>
      </div>
    </main>
  );
}
