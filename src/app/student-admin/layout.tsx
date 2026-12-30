"use client";
import { MessagesSquare } from "lucide-react";
import MentorUnreadBadge from "@/components/MentorUnreadBadge";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  Award,
  BarChart3,
  BriefcaseBusiness,
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Code2,
  Command,
  FileText,
  FolderKanban,
  GraduationCap,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  LockKeyhole,
  LogOut,
  Mail,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  UserPlus,
  UserRound,
  Users,
  Wallet,
  WifiOff,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type JsonRecord = Record<string, unknown>;

type Permission =
  | "dashboard"
  | "students"
  | "applications"
  | "internships"
  | "payments"
  | "certificates"
  | "reports"
  | "settings"
  | "reviewVerifiedPayments"
  | "approveInternships"
  | "rejectInternships"
  | "generateDashboardCredentials"
  | "activateStudentDashboard"
  | "suspendStudentDashboard"
  | "manageInternshipTasks"
  | "manageInternshipProjects"
  | "reviewCertificates"
  | "viewAuditHistory"
  | "manageInternshipAssessments"
  | "evaluateInternshipAssessments"
  | "manageInternshipCoding"
  | "evaluateInternshipCoding"
  | "evaluateInternshipTasks"
  | "evaluateInternshipProjects"
  | "manageMentorConnect"
  | "manageInternshipPlacement"
  | "issueInternshipCertificates"
  | "revokeInternshipCertificates"
  | "manageEmailCenter"
  | "sendInternshipInvitations";

type PermissionMap = Partial<
  Record<Permission, boolean>
>;

type SessionState =
  | "verifying"
  | "verified"
  | "degraded"
  | "unavailable"
  | "unauthorized"
  | "restricted"
  | "signing-out";

type Viewer = {
  id: string;
  adminId: string;
  identifier: string;
  fullName: string;
  role: "Student Operations Admin";
  mainAdminApproved: boolean | null;
  permissions: PermissionMap;
  permissionsVersion: number | null;
  expiresAt: number | null;
};

type NavigationItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  description: string;
  keywords: string;
  permissions: readonly Permission[];
};

type NavigationGroup = {
  label: string;
  items: readonly NavigationItem[];
};

type SessionSnapshot = {
  state: SessionState;
  viewer: Viewer | null;
  message: string;
  verifiedAt: number;
};

const VIEWER_ENDPOINT =
  "/api/student-admin/dashboard?page=1&limit=1";

const LOGOUT_ENDPOINT = "/api/auth/logout";

const LOGIN_ENDPOINT = "/login";

const SESSION_CHANNEL =
  "cybernet-student-operations-session-v2";

const LOGOUT_STORAGE_KEY =
  "cybernet-student-operations-logout-v2";

const SESSION_TIMEOUT_MS = 20000;

const SESSION_REFRESH_MS = 30000;

const SESSION_MIN_REFRESH_MS = 10000;

const SESSION_GRACE_MS = 180000;

const SESSION_MAX_VERIFIED_AGE_MS = SESSION_REFRESH_MS + SESSION_TIMEOUT_MS + 5000;

const SESSION_RETRY_MS = 15000;

const MAX_RETRY_DELAY_MS = 120000;

const PERMISSIONS: readonly Permission[] = [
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
  "manageEmailCenter",
  "sendInternshipInvitations",
];

const NAVIGATION_GROUPS: readonly NavigationGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        label: "Dashboard",
        href: "/student-admin/dashboard",
        icon: LayoutDashboard,
        description: "Enrollment and operations overview",
        keywords: "home analytics overview statistics",
        permissions: ["dashboard"],
      },
    ],
  },
  {
    label: "Student Operations",
    items: [
      {
        label: "Students",
        href: "/student-admin/students",
        icon: Users,
        description: "Approved interns, independent Intern IDs and internship-duration access",
        keywords:
          "students intern id credentials activation enrollment",
        permissions: ["students"],
      },
      {
        label: "Applications",
        href: "/student-admin/applications",
        icon: FileText,
        description: "Main Admin handover, verified payments and independent internship admission",
        keywords:
          "main admin assessment verified payment admission approval rejection applicant handover",
        permissions: [
          "applications",
          "reviewVerifiedPayments",
        ],
      },
      {
        label: "Registration",
        href: "/student-admin/register",
        icon: UserPlus,
        description: "Student registration and onboarding",
        keywords:
          "registration application onboarding",
        permissions: ["students"],
      },
      {
        label: "Email Center",
        href: "/student-admin/invitations",
        icon: Mail,
        description: "Internship invitations and email delivery tracking",
        keywords: "email invitations campaigns bulk recipients delivery",
        permissions: ["manageEmailCenter"],
      },
      {
        label: "Internships",
        href: "/student-admin/internships",
        icon: BriefcaseBusiness,
        description: "30, 90 and 180-day plans and verified enrollment",
        keywords:
          "plans domains one month three months six months 30 90 180 499 999 1699",
        permissions: ["internships"],
      },
      {
        label: "Payments",
        href: "/student-admin/payments",
        icon: Wallet,
        description: "Payment verification and transaction records",
        keywords:
          "razorpay checkout payment ledger refund reconciliation receipt",
        permissions: ["payments", "reviewVerifiedPayments"],
      },
    ],
  },
  {
    label: "Training & Evaluation",
    items: [
      {
        label: "Assessments",
        href: "/student-admin/assessments",
        icon: ClipboardCheck,
        description: "Internship assessments, submissions and results",
        keywords:
          "weekly 30 mcq 15 minutes answer key review release",
        permissions: ["internships", "manageInternshipAssessments"],
      },
      {
        label: "Tasks",
        href: "/student-admin/tasks",
        icon: CalendarCheck,
        description: "Daily learning tasks and submission reviews",
        keywords:
          "learning attendance assignments submissions progress",
        permissions: [
          "internships",
          "manageInternshipTasks",
        ],
      },
      {
        label: "Coding",
        href: "/student-admin/coding",
        icon: Code2,
        description: "Daily domain-wise coding practice and manual submission reviews",
        keywords:
          "programming questions coding challenges practice",
        permissions: ["internships", "manageInternshipCoding"],
      },
      {
        label: "Projects",
        href: "/student-admin/projects",
        icon: FolderKanban,
        description: "Domain-wise project PDFs, ZIP submissions and approval reviews",
        keywords:
          "project portfolio archive submission review",
        permissions: [
          "internships",
          "manageInternshipProjects",
        ],
      },
      {
        label: "Mentor Connect", href: "/student-admin/mentor", icon: MessagesSquare, description: "Student conversations", keywords: "messages inbox support", permissions: ["students","internships","manageMentorConnect"],
      },
      {
        label: "Placement",
        href: "/student-admin/placement",
        icon: GraduationCap,
        description: "Domain-wise interview questions, model answers and self-practice",
        keywords:
          "placement personal technical interview hr questions answers",
        permissions: ["students", "internships", "manageInternshipPlacement"],
      },
      {
        label: "Certificates",
        href: "/student-admin/certificates",
        icon: Award,
        description: "Verified completion, form review and Main Admin issuance",
        keywords:
          "completion certificate form pdf verification delivery",
        permissions: ["certificates"],
      },
    ],
  },
  {
    label: "Administration",
    items: [
      {
        label: "Reports",
        href: "/student-admin/reports",
        icon: BarChart3,
        description: "Operations and performance reporting",
        keywords:
          "analytics revenue exports attendance reports performance",
        permissions: ["reports"],
      },
      {
        label: "Settings",
        href: "/student-admin/settings",
        icon: Settings,
        description: "Account security and workspace preferences",
        keywords:
          "profile account settings security main admin permissions",
        permissions: ["settings"],
      },
      {
        label: "Help & Support",
        href: "/student-admin/support",
        icon: LifeBuoy,
        description: "Operations knowledge base and Main Admin escalation guidance",
        keywords: "help support troubleshooting escalation payment login certificate",
        permissions: ["dashboard"],
      },
    ],
  },
];

const NAVIGATION = NAVIGATION_GROUPS.flatMap(
  (group) => group.items,
);

const INITIAL_SESSION: SessionSnapshot = {
  state: "verifying",
  viewer: null,
  message: "",
  verifiedAt: 0,
};

function isRecord(value: unknown): value is JsonRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function cleanString(
  value: unknown,
  maxLength = 254,
): string {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function normalizeRole(value: unknown): string {
  return cleanString(value, 100)
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
}

function parseBoolean(
  value: unknown,
): boolean | null {
  return typeof value === "boolean"
    ? value
    : null;
}

function parseVersion(
  value: unknown,
): number | null {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1
  )
    ? value
    : null;
}

function parseExpiry(
  value: unknown,
): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp) &&
    timestamp > 0
    ? timestamp
    : null;
}

function parsePermissions(
  value: unknown,
): PermissionMap {
  const permissions: PermissionMap = {};

  if (!isRecord(value)) {
    return permissions;
  }

  for (const permission of PERMISSIONS) {
    if (
      Object.prototype.hasOwnProperty.call(
        value,
        permission,
      ) &&
      typeof value[permission] === "boolean"
    ) {
      permissions[permission] =
        value[permission];
    }
  }

  return permissions;
}

function parseViewer(
  value: unknown,
): Viewer | null {
  if (
    !isRecord(value) ||
    value.success !== true ||
    !isRecord(value.data)
  ) {
    return null;
  }

  const data = value.data;
  const source = data.viewer;

  if (!isRecord(source)) {
    return null;
  }

  const role = normalizeRole(
    source.adminRole ?? source.role,
  );

  if (
    role !== "student operations admin"
  ) {
    return null;
  }

  const sessionType = cleanString(
    source.sessionType,
    100,
  );

  if (
    sessionType !== "student-admin"
  ) {
    return null;
  }

  const id = cleanString(
    source.id ?? source.userId,
    150,
  );

  const adminId = cleanString(
    source.adminId,
    150,
  );

  const identifier = cleanString(
    source.identifier ??
      source.username ??
      source.email ??
      source.adminId,
  );

  const fullName = cleanString(
    source.fullName,
    150,
  );

  if (!id || !adminId) {
    return null;
  }

  const approvalStatus = cleanString(
    source.mainAdminApprovalStatus ??
      data.mainAdminApprovalStatus,
    50,
  ).toLowerCase();

  const explicitApproval = parseBoolean(
    source.mainAdminApproved ??
      data.mainAdminApproved,
  );

  if (explicitApproval !== null && approvalStatus && (explicitApproval !== (approvalStatus === "approved"))) return null;

  const mainAdminApproved =
    explicitApproval ??
    (
      approvalStatus === "approved"
        ? true
        : [
              "pending",
              "rejected",
              "revoked",
              "suspended",
            ].includes(approvalStatus)
          ? false
          : null
    );

  const permissions = parsePermissions(
    source.effectivePermissions ??
      data.effectivePermissions ??
      undefined,
  );

  const expiresAt = parseExpiry(source.expiresAt ?? data.expiresAt);
  const permissionsVersion = parseVersion(source.permissionsVersion ?? data.permissionsVersion);
  if (expiresAt === null || permissionsVersion === null || mainAdminApproved === null || PERMISSIONS.some((permission) => typeof permissions[permission] !== "boolean")) return null;

  return {
    id,
    adminId,
    identifier:
      identifier || adminId || "Student Admin",
    fullName,
    role: "Student Operations Admin",
    mainAdminApproved,
    permissions,
    permissionsVersion,
    expiresAt,
  };
}

function isActivePath(
  pathname: string,
  href: string,
): boolean {
  return (
    pathname === href ||
    pathname.startsWith(`${href}/`)
  );
}

function getNavigationItem(
  pathname: string,
): NavigationItem | undefined {
  return NAVIGATION.find(
    (item) =>
      isActivePath(pathname, item.href),
  );
}

function getInitials(
  value: string,
): string {
  return (
    value
      .trim()
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(
        (part) =>
          part.charAt(0).toUpperCase(),
      )
      .join("") || "SA"
  );
}

function getLoginPath(
  pathname: string,
): string {
  const destination =
    pathname === "/student-admin" ||
    pathname.startsWith("/student-admin/")
      ? pathname
      : "/student-admin/dashboard";

  const params = new URLSearchParams({
    next: destination,
  });

  return `${LOGIN_ENDPOINT}?${params.toString()}`;
}

function canAccessNavigation(
  viewer: Viewer | null,
  item: NavigationItem,
  now: number,
): boolean {
  if (!viewer || viewer.expiresAt === null || viewer.expiresAt <= now) {
    return false;
  }

  if (viewer.mainAdminApproved !== true) {
    return false;
  }

  return item.permissions.every(
    (permission) =>
      viewer.permissions[permission] === true,
  );
}

function formatClock(): string {
  return new Intl.DateTimeFormat(
    "en-IN",
    {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    },
  ).format(new Date());
}

function getSessionLabel(
  state: SessionState,
): string {
  switch (state) {
    case "verified":
      return "Session verified";
    case "verifying":
      return "Verifying session";
    case "degraded":
      return "Connection interrupted";
    case "unavailable":
      return "Verification unavailable";
    case "unauthorized":
      return "Session expired";
    case "restricted":
      return "Access restricted";
    case "signing-out":
      return "Signing out";
  }
}

function getSessionClass(
  state: SessionState,
): string {
  switch (state) {
    case "verified":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "verifying":
    case "signing-out":
      return "border-blue-200 bg-blue-50 text-blue-700";
    case "degraded":
    case "unavailable":
      return "border-amber-200 bg-amber-50 text-amber-700";
    default:
      return "border-red-200 bg-red-50 text-red-700";
  }
}

function getRestrictionMessage(
  code: string,
): string {
  switch (code) {
    case "MAIN_ADMIN_APPROVAL_REQUIRED":
    case "MAIN_ADMIN_AUTHORIZATION_REQUIRED":
      return "Main Admin approval is required before accessing this workspace.";

    case "PERMISSION_DENIED":
    case "INSUFFICIENT_PERMISSIONS":
      return "Main Admin has not granted the required workspace permissions.";

    case "ADMIN_ACCOUNT_LOCKED":
      return "Your administrator account is temporarily locked.";

    case "PASSWORD_CHANGE_REQUIRED":
      return "Your password must be changed before accessing Student Operations.";

    case "ADMIN_ACCOUNT_RESTRICTED":
      return "Your administrator account is inactive or restricted.";

    default:
      return "Workspace access is restricted. Contact the Main Admin or retry after your permissions are updated.";
  }
}

function getRetryDelay(
  response: Response,
): number {
  const header =
    response.headers.get("Retry-After");

  if (!header) {
    return SESSION_RETRY_MS;
  }

  const seconds = Number(header);

  if (
    Number.isFinite(seconds) &&
    seconds >= 0
  ) {
    return Math.min(
      MAX_RETRY_DELAY_MS,
      Math.max(
        SESSION_RETRY_MS,
        seconds * 1000,
      ),
    );
  }

  const date = Date.parse(header);

  if (Number.isFinite(date)) {
    return Math.min(
      MAX_RETRY_DELAY_MS,
      Math.max(
        SESSION_RETRY_MS,
        date - Date.now(),
      ),
    );
  }

  return SESSION_RETRY_MS;
}

function SessionIndicator({
  state,
}: {
  state: SessionState;
}) {
  const Icon =
    state === "verified"
      ? CheckCircle2
      : state === "verifying" ||
          state === "signing-out"
        ? Loader2
        : state === "degraded"
          ? WifiOff
          : AlertCircle;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-bold ${getSessionClass(state)}`}
    >
      <Icon
        size={13}
        className={
          state === "verifying" ||
          state === "signing-out"
            ? "animate-spin motion-reduce:animate-none"
            : ""
        }
      />
      {getSessionLabel(state)}
    </div>
  );
}

function WorkspaceGate({
  state,
  message,
  loginPath,
  checking,
  onRetry,
}: {
  state: SessionState;
  message: string;
  loginPath: string;
  checking: boolean;
  onRetry: () => void;
}) {
  const loading =
    state === "verifying" ||
    state === "signing-out";

  const Icon = loading
    ? Loader2
    : state === "unavailable"
      ? WifiOff
      : LockKeyhole;

  return (
    <div className="flex min-h-[65vh] items-center justify-center">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm sm:p-10">
        <div
          className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl ${
            loading
              ? "bg-blue-50 text-blue-600"
              : "bg-amber-50 text-amber-600"
          }`}
        >
          <Icon
            size={28}
            className={
              loading
                ? "animate-spin motion-reduce:animate-none"
                : ""
            }
          />
        </div>

        <h1 className="text-xl font-bold tracking-tight text-slate-950">
          {state === "verifying"
            ? "Verifying workspace"
            : state === "signing-out"
              ? "Signing out securely"
              : state === "unauthorized"
                ? "Session expired"
                : state === "restricted"
                  ? "Main Admin access restricted"
                  : "Workspace temporarily unavailable"}
        </h1>

        <p
          role={loading ? "status" : "alert"}
          className="mt-3 text-sm leading-6 text-slate-500"
        >
          {message ||
            (
              state === "signing-out"
                ? "Closing your administrator session."
                : "Checking your Student Operations access."
            )}
        </p>

        {!loading && (
          <div className="mt-6 flex flex-col gap-3">
            {state !== "unauthorized" && (
              <button
                type="button"
                onClick={onRetry}
                disabled={checking}
                className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-wait disabled:opacity-50"
              >
                <RefreshCw
                  size={16}
                  className={
                    checking
                      ? "animate-spin motion-reduce:animate-none"
                      : ""
                  }
                />
                {checking
                  ? "Verifying..."
                  : "Retry verification"}
              </button>
            )}

            <Link
              href={loginPath}
              prefetch={false}
              className="flex min-h-11 items-center justify-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Sign in again
            </Link>

            <a
              href="mailto:support@cncareers.me"
              className="mt-1 text-xs font-medium text-blue-600 hover:underline"
            >
              Contact support
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

export default function StudentAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const [session, setSession] =
    useState<SessionSnapshot>(
      INITIAL_SESSION,
    );

  const [checking, setChecking] =
    useState(false);

  const [sidebarOpen, setSidebarOpen] =
    useState(false);

  const [
    sidebarCollapsed,
    setSidebarCollapsed,
  ] = useState(false);

  const [profileOpen, setProfileOpen] =
    useState(false);

  const [searchOpen, setSearchOpen] =
    useState(false);

  const [search, setSearch] =
    useState("");

  const [loggingOut, setLoggingOut] =
    useState(false);

  const [logoutError, setLogoutError] =
    useState("");

  const [clock, setClock] =
    useState("");

  const [currentTime, setCurrentTime] =
    useState(0);

  const sessionRef =
    useRef<SessionSnapshot>(
      INITIAL_SESSION,
    );

  const requestControllerRef =
    useRef<AbortController | null>(null);

  const logoutControllerRef =
    useRef<AbortController | null>(null);

  const requestSequenceRef =
    useRef(0);

  const lastAttemptRef =
    useRef(0);

  const retryAfterRef =
    useRef(0);

  const logoutLockRef =
    useRef(false);

  const signedOutRef =
    useRef(false);

  const mountedRef =
    useRef(false);

  const channelRef =
    useRef<BroadcastChannel | null>(null);

  const searchInputRef =
    useRef<HTMLInputElement>(null);

  const searchTriggerRef =
    useRef<HTMLButtonElement>(null);

  const profileRef =
    useRef<HTMLDivElement>(null);

  const profileTriggerRef =
    useRef<HTMLButtonElement>(null);

  const searchDialogRef =
    useRef<HTMLDivElement>(null);

  const sidebarRef =
    useRef<HTMLElement>(null);

  const menuTriggerRef =
    useRef<HTMLButtonElement>(null);

  const sidebarCloseRef =
    useRef<HTMLButtonElement>(null);

  const currentItem =
    getNavigationItem(pathname);

  const pageTitle =
    currentItem?.label ||
    "Student Operations";

  const loginPath =
    getLoginPath(pathname);

  const viewer = session.viewer;

  const displayName =
    viewer?.fullName ||
    viewer?.identifier ||
    "Student Admin";

  const initials =
    getInitials(displayName);

  const sessionVerified =
    session.state === "verified";

  const sessionRecovering =
    session.state === "degraded";

  const workspaceAvailable =
    Boolean(viewer && viewer.expiresAt !== null && viewer.expiresAt > currentTime && viewer.mainAdminApproved === true) &&
    sessionVerified &&
    session.verifiedAt > 0 &&
    currentTime - session.verifiedAt <= SESSION_MAX_VERIFIED_AGE_MS &&
    !loggingOut;

  const routeAllowed =
    currentItem
      ? canAccessNavigation(
          viewer,
          currentItem,
          currentTime,
        )
      : pathname === "/student-admin" &&
        viewer?.mainAdminApproved === true &&
        viewer.permissions.dashboard === true;

  const availableGroups =
    useMemo(
      () =>
        !workspaceAvailable ? [] : NAVIGATION_GROUPS.map(
          (group) => ({
            ...group,
            items: group.items.filter(
              (item) =>
                canAccessNavigation(
                  viewer,
                  item,
                  currentTime,
                ),
            ),
          }),
        ).filter(
          (group) =>
            group.items.length > 0,
        ),
      [viewer, workspaceAvailable, currentTime],
    );

  const filteredGroups =
    useMemo(() => {
      const query =
        search.trim().toLowerCase();

      if (!query) {
        return availableGroups;
      }

      return availableGroups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (item) =>
              `${item.label} ${item.description} ${item.keywords}`
                .toLowerCase()
                .includes(query),
          ),
        }))
        .filter(
          (group) =>
            group.items.length > 0,
        );
    }, [availableGroups, search]);

  const searchResultCount =
    filteredGroups.reduce(
      (total, group) =>
        total + group.items.length,
      0,
    );

  const permissionCount =
    PERMISSIONS.filter(
      (permission) =>
        viewer?.permissions[permission] === true,
    ).length;

  const permissionDataAvailable =
    Boolean(
      viewer &&
      Object.keys(viewer.permissions).length,
    );

  const updateSession =
    useCallback(
      (next: SessionSnapshot) => {
        sessionRef.current = next;

        if (mountedRef.current) {
          setSession(next);
        }
      },
      [],
    );

  const closeNavigation =
    useCallback(() => {
      setSidebarOpen(false);
      setProfileOpen(false);
      setSearchOpen(false);
      setSearch("");
    }, []);

  const closeSearch =
    useCallback(() => {
      setSearchOpen(false);
      setSearch("");

      window.requestAnimationFrame(
        () => {
          searchTriggerRef.current?.focus();
        },
      );
    }, []);

  const closeSidebar =
    useCallback(() => {
      setSidebarOpen(false);

      window.requestAnimationFrame(
        () => {
          menuTriggerRef.current?.focus();
        },
      );
    }, []);

  const cancelVerification =
    useCallback(() => {
      requestSequenceRef.current += 1;

      requestControllerRef.current?.abort();

      requestControllerRef.current = null;

      if (mountedRef.current) {
        setChecking(false);
      }
    }, []);

  const invalidateSession =
    useCallback(
      (
        state:
          | "unauthorized"
          | "restricted"
          | "unavailable",
        message: string,
      ) => {
        closeNavigation();

        updateSession({
          state,
          viewer: null,
          message,
          verifiedAt: 0,
        });
      },
      [
        closeNavigation,
        updateSession,
      ],
    );

  const handleTransientFailure =
    useCallback(
      (message: string) => {
        const previous =
          sessionRef.current;

        const now = Date.now();

        const expired =
          previous.viewer?.expiresAt !== null &&
          previous.viewer?.expiresAt !== undefined &&
          previous.viewer.expiresAt <= now;

        if (expired) {
          invalidateSession(
            "unauthorized",
            "Your session has expired. Please sign in again.",
          );

          return;
        }

        const withinGrace =
          Boolean(previous.viewer) &&
          previous.verifiedAt > 0 &&
          now - previous.verifiedAt <
            SESSION_GRACE_MS;

        if (withinGrace) {
          closeNavigation();
          updateSession({
            ...previous,
            state: "degraded",
            message,
          });

          return;
        }

        invalidateSession(
          "unavailable",
          message,
        );
      },
      [
        closeNavigation,
        invalidateSession,
        updateSession,
      ],
    );

  const verifySession =
    useCallback(
      async (force = false) => {
        if (
          !mountedRef.current ||
          signedOutRef.current ||
          logoutLockRef.current ||
          requestControllerRef.current
        ) {
          return;
        }

        const previous =
          sessionRef.current;

        if (
          previous.state === "unauthorized"
        ) {
          return;
        }

        const now = Date.now();

        if (
          now < retryAfterRef.current
        ) {
          return;
        }

        if (
          !force &&
          now - lastAttemptRef.current <
            SESSION_MIN_REFRESH_MS
        ) {
          return;
        }

        if (!navigator.onLine) {
          handleTransientFailure(
            "Your internet connection is unavailable. Verification will resume when you reconnect.",
          );

          return;
        }

        const controller =
          new AbortController();

        const sequence =
          ++requestSequenceRef.current;

        requestControllerRef.current =
          controller;

        lastAttemptRef.current = now;

        setChecking(true);

        if (
          !previous.viewer &&
          previous.state !== "restricted"
        ) {
          updateSession({
            ...previous,
            state: "verifying",
            message: "",
          });
        }

        const isCurrent = () =>
          mountedRef.current &&
          requestSequenceRef.current ===
            sequence &&
          !signedOutRef.current &&
          !logoutLockRef.current;

        let timedOut = false;

        const timeout =
          window.setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, SESSION_TIMEOUT_MS);

        try {
          const viewerEndpoint = /^\/student-admin\/(dashboard|applications|students)\/?$/.test(window.location.pathname)
            ? "/api/student-admin/dashboard?view=viewer" : VIEWER_ENDPOINT;
          const response =
            await fetch(viewerEndpoint, {
              method: "GET",
              credentials: "same-origin",
              cache: "no-store",
              redirect: "error",
              signal: controller.signal,
              headers: {
                Accept: "application/json",
              },
            });

          if (!isCurrent()) {
            return;
          }

          if (response.status === 401) {
            invalidateSession(
              "unauthorized",
              "Your session has expired or been revoked. Please sign in again.",
            );

            return;
          }

          if (response.status === 403) {
            const result: unknown =
              await response
                .json()
                .catch(() => null);

            if (!isCurrent()) {
              return;
            }

            const code =
              isRecord(result)
                ? cleanString(
                    result.code,
                    100,
                  )
                : "";

            invalidateSession(
              "restricted",
              getRestrictionMessage(code),
            );

            return;
          }

          if (
            response.status === 429 ||
            response.status === 503
          ) {
            retryAfterRef.current =
              Date.now() +
              getRetryDelay(response);

            handleTransientFailure(
              response.status === 429
                ? "The workspace is temporarily rate limited. Verification will retry automatically."
                : "The authentication service is temporarily unavailable. Your session has not been signed out.",
            );

            return;
          }

          if (!response.ok) {
            handleTransientFailure(
              "The workspace service is temporarily unavailable.",
            );

            return;
          }

          const contentType =
            response.headers.get(
              "Content-Type",
            ) || "";

          if (
            !contentType
              .toLowerCase()
              .includes("application/json")
          ) {
            invalidateSession(
              "unavailable",
              "The server returned an unsupported session response.",
            );

            return;
          }

          const result: unknown =
            await response.json();

          if (!isCurrent()) {
            return;
          }

          const authenticatedViewer =
            parseViewer(result);

          if (!authenticatedViewer) {
            invalidateSession(
              "unavailable",
              "The server returned an invalid administrator session response.",
            );

            return;
          }

          if (
            authenticatedViewer.expiresAt !== null &&
            authenticatedViewer.expiresAt <=
              Date.now()
          ) {
            invalidateSession(
              "unauthorized",
              "Your session has expired. Please sign in again.",
            );

            return;
          }

          if (
            authenticatedViewer.mainAdminApproved !== true ||
            authenticatedViewer.permissions
              .dashboard !== true
          ) {
            invalidateSession(
              "restricted",
              "Main Admin has restricted dashboard access.",
            );

            return;
          }

          if (
            previous.viewer &&
            (previous.viewer.id !== authenticatedViewer.id || previous.viewer.adminId !== authenticatedViewer.adminId)
          ) {
            invalidateSession(
              "unauthorized",
              "The active administrator account has changed. Please sign in again.",
            );

            return;
          }

          if (previous.viewer?.permissionsVersion != null && authenticatedViewer.permissionsVersion != null && authenticatedViewer.permissionsVersion < previous.viewer.permissionsVersion) {
            invalidateSession("restricted", "Administrator permissions could not be verified. Please retry.");
            return;
          }

          retryAfterRef.current = 0;

          updateSession({
            state: "verified",
            viewer: authenticatedViewer,
            message: "",
            verifiedAt: Date.now(),
          });
        } catch {
          if (!isCurrent()) {
            return;
          }

          if (
            controller.signal.aborted &&
            !timedOut
          ) {
            return;
          }

          handleTransientFailure(
            timedOut
              ? "Session verification timed out. Automatic recovery is enabled."
              : "Unable to reach the workspace service. Your session has not been signed out.",
          );
        } finally {
          window.clearTimeout(timeout);

          if (
            requestControllerRef.current ===
            controller
          ) {
            requestControllerRef.current =
              null;

            if (mountedRef.current) {
              setChecking(false);
            }
          }
        }
      },
      [
        handleTransientFailure,
        invalidateSession,
        updateSession,
      ],
    );

  const completeLocalLogout =
    useCallback(() => {
      signedOutRef.current = true;

      cancelVerification();

      closeNavigation();

      updateSession({
        state: "unauthorized",
        viewer: null,
        verifiedAt: 0,
        message: "You have been signed out.",
      });

      window.location.replace(
        LOGIN_ENDPOINT,
      );
    }, [
      cancelVerification,
      closeNavigation,
      updateSession,
    ]);

  const broadcastLogout =
    useCallback(() => {
      const message = {
        type: "logout",
        timestamp: Date.now(),
        adminId: sessionRef.current.viewer?.adminId ?? null,
      };

      try {
        channelRef.current?.postMessage(
          message,
        );
      } catch {}

      try {
        window.localStorage.setItem(
          LOGOUT_STORAGE_KEY,
          JSON.stringify(message),
        );
      } catch {}
    }, []);

  const handleLogout =
    useCallback(async () => {
      if (
        logoutLockRef.current ||
        signedOutRef.current
      ) {
        return;
      }

      logoutLockRef.current = true;

      cancelVerification();

      const previous =
        sessionRef.current;

      setLoggingOut(true);
      setLogoutError("");

      closeNavigation();

      updateSession({
        ...previous,
        state: "signing-out",
        message: "",
      });

      const controller =
        new AbortController();

      logoutControllerRef.current =
        controller;

      const timeout =
        window.setTimeout(() => {
          controller.abort();
        }, SESSION_TIMEOUT_MS);

      try {
        const response =
          await fetch(LOGOUT_ENDPOINT, {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
            headers: {
              Accept: "application/json",
            },
          });

        if (
          !mountedRef.current ||
          signedOutRef.current
        ) {
          return;
        }

        if (
          !response.ok &&
          response.status !== 401
        ) {
          throw new Error(
            "Sign out failed.",
          );
        }

        if (
          response.ok &&
          response.status !== 204
        ) {
          const contentType =
            response.headers.get(
              "Content-Type",
            ) || "";

          if (
            !contentType
              .toLowerCase()
              .includes("application/json")
          ) {
            throw new Error(
              "Invalid sign out response.",
            );
          }

          const result: unknown =
            await response.json();

          if (
            !isRecord(result) ||
            result.success !== true
          ) {
            throw new Error(
              "Sign out was not confirmed.",
            );
          }
        }

        broadcastLogout();

        completeLocalLogout();
      } catch {
        if (
          mountedRef.current &&
          !signedOutRef.current
        ) {
          setLogoutError(
            "Secure sign out could not be confirmed. Please retry.",
          );

          updateSession({
            state: "unavailable",
            viewer: null,
            verifiedAt: 0,
            message:
              "Sign out was interrupted. Verify your session or retry signing out.",
          });
        }
      } finally {
        window.clearTimeout(timeout);

        if (
          logoutControllerRef.current ===
          controller
        ) {
          logoutControllerRef.current =
            null;
        }

        logoutLockRef.current = false;

        if (mountedRef.current) {
          setLoggingOut(false);
        }
      }
    }, [
      broadcastLogout,
      cancelVerification,
      closeNavigation,
      completeLocalLogout,
      updateSession,
    ]);

  const openSearch =
    useCallback(() => {
      if (
        sessionRef.current.state !==
          "verified" ||
        logoutLockRef.current
      ) {
        return;
      }

      setSidebarOpen(false);
      setProfileOpen(false);
      setSearchOpen(true);
    }, []);

  useEffect(() => {
    mountedRef.current = true;

    const initial =
      window.setTimeout(() => {
        void verifySession(true);
      }, 0);

    const refresh = () => {
      if (
        signedOutRef.current ||
        logoutLockRef.current
      ) {
        return;
      }

      const current =
        sessionRef.current;

      const now = Date.now();
      if (current.state === "verified" && now - current.verifiedAt > SESSION_MAX_VERIFIED_AGE_MS) {
        handleTransientFailure("Session verification is no longer current. Reconnecting securely.");
      }

      if (
        current.viewer?.expiresAt !== null &&
        current.viewer?.expiresAt !== undefined &&
        current.viewer.expiresAt <= now
      ) {
        cancelVerification();

        invalidateSession(
          "unauthorized",
          "Your session has expired. Please sign in again.",
        );

        return;
      }

      if (
        current.state === "degraded" &&
        now - current.verifiedAt >=
          SESSION_GRACE_MS
      ) {
        invalidateSession(
          "unavailable",
          "Session verification could not be restored. Please retry.",
        );
      }

      if (document.visibilityState !== "visible") return;

      const latest =
        sessionRef.current;

      const interval =
        latest.state === "verified"
          ? SESSION_REFRESH_MS
          : SESSION_RETRY_MS;

      if (
        now - lastAttemptRef.current >=
        interval
      ) {
        void verifySession();
      }
    };

    const onFocus = () => {
      const expiry = sessionRef.current.viewer?.expiresAt;
      if (expiry != null && expiry <= Date.now()) {
        cancelVerification();
        invalidateSession("unauthorized", "Your session has expired. Please sign in again.");
        return;
      }
      if (
        document.visibilityState ===
        "visible"
      ) {
        void verifySession();
      }
    };

    const onOnline = () => {
      void verifySession(true);
    };

    const onOffline = () => {
      if (
        signedOutRef.current ||
        logoutLockRef.current ||
        sessionRef.current.state ===
          "unauthorized" ||
        sessionRef.current.state ===
          "restricted"
      ) {
        return;
      }

      cancelVerification();

      handleTransientFailure(
        "Internet connection interrupted. Your session has not been signed out.",
      );
    };

    const interval =
      window.setInterval(
        refresh,
        1000,
      );

    window.addEventListener(
      "focus",
      onFocus,
    );

    window.addEventListener(
      "online",
      onOnline,
    );

    window.addEventListener(
      "offline",
      onOffline,
    );

    window.addEventListener(
      "pageshow",
      onFocus,
    );

    document.addEventListener(
      "visibilitychange",
      refresh,
    );

    return () => {
      mountedRef.current = false;

      window.clearTimeout(initial);
      window.clearInterval(interval);

      requestSequenceRef.current += 1;

      requestControllerRef.current?.abort();

      requestControllerRef.current = null;

      logoutControllerRef.current?.abort();

      logoutControllerRef.current = null;

      window.removeEventListener(
        "focus",
        onFocus,
      );

      window.removeEventListener(
        "online",
        onOnline,
      );

      window.removeEventListener(
        "offline",
        onOffline,
      );

      window.removeEventListener(
        "pageshow",
        onFocus,
      );

      document.removeEventListener(
        "visibilitychange",
        refresh,
      );
    };
  }, [
    cancelVerification,
    handleTransientFailure,
    invalidateSession,
    verifySession,
  ]);

  useEffect(() => {
    const expiry = session.viewer?.expiresAt;
    if (expiry == null || session.state === "unauthorized" || loggingOut) return;

    const expire = () => {
      if (sessionRef.current.viewer?.expiresAt !== expiry || logoutLockRef.current) return;
      if (Date.now() < expiry) return;
      cancelVerification();
      invalidateSession("unauthorized", "Your session has expired. Please sign in again.");
    };

    const timer = window.setTimeout(expire, Math.max(0, Math.min(expiry - Date.now(), 2147483647)));
    return () => window.clearTimeout(timer);
  }, [session.viewer?.expiresAt, session.state, loggingOut, cancelVerification, invalidateSession]);

  useEffect(() => {
    const handleRemoteLogout = (
      value: unknown,
    ) => {
      if (
        !isRecord(value) ||
        value.type !== "logout" ||
        (typeof value.adminId === "string" && sessionRef.current.viewer !== null && value.adminId !== sessionRef.current.viewer.adminId) ||
        typeof value.timestamp !== "number" ||
        !Number.isFinite(value.timestamp) ||
        Math.abs(
          Date.now() - value.timestamp,
        ) > 60000 ||
        signedOutRef.current
      ) {
        return;
      }

      completeLocalLogout();
    };

    let channel:
      | BroadcastChannel
      | null = null;

    try {
      if (
        typeof BroadcastChannel !==
        "undefined"
      ) {
        channel =
          new BroadcastChannel(
            SESSION_CHANNEL,
          );

        channel.onmessage = (
          event: MessageEvent<unknown>,
        ) => {
          handleRemoteLogout(
            event.data,
          );
        };

        channelRef.current = channel;
      }
    } catch {
      channelRef.current = null;
    }

    const handleStorage = (
      event: StorageEvent,
    ) => {
      if (
        event.key !==
          LOGOUT_STORAGE_KEY ||
        !event.newValue
      ) {
        return;
      }

      try {
        const value: unknown =
          JSON.parse(event.newValue);

        handleRemoteLogout(value);
      } catch {}
    };

    window.addEventListener(
      "storage",
      handleStorage,
    );

    return () => {
      channel?.close();

      if (
        channelRef.current === channel
      ) {
        channelRef.current = null;
      }

      window.removeEventListener(
        "storage",
        handleStorage,
      );
    };
  }, [completeLocalLogout]);

  useEffect(() => {
    const updateClock = () => {
      setClock(formatClock());
      setCurrentTime(Date.now());
    };

    const initial =
      window.setTimeout(
        updateClock,
        0,
      );

    const interval =
      window.setInterval(
        updateClock,
        30000,
      );

    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const timer =
      window.setTimeout(() => {
        closeNavigation();

        if (
          sessionRef.current.state !==
          "unauthorized"
        ) {
          void verifySession();
        }
      }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    pathname,
    closeNavigation,
    verifySession,
  ]);

  useEffect(() => {
    if (!searchOpen) {
      return;
    }

    const frame =
      window.requestAnimationFrame(
        () => {
          searchInputRef.current?.focus();
        },
      );

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [searchOpen]);

  useEffect(() => {
    if (!sidebarOpen) {
      return;
    }

    const frame =
      window.requestAnimationFrame(
        () => {
          sidebarCloseRef.current?.focus();
        },
      );

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [sidebarOpen]);

  useEffect(() => {
    if (
      !searchOpen &&
      !sidebarOpen
    ) {
      return;
    }

    const previousOverflow =
      document.body.style.overflow;

    document.body.style.overflow =
      "hidden";

    return () => {
      document.body.style.overflow =
        previousOverflow;
    };
  }, [
    searchOpen,
    sidebarOpen,
  ]);

  useEffect(() => {
    if (!sidebarOpen) {
      return;
    }

    const mediaQuery =
      window.matchMedia(
        "(min-width: 1024px)",
      );

    const handleResize = () => {
      if (mediaQuery.matches) {
        setSidebarOpen(false);
      }
    };

    mediaQuery.addEventListener(
      "change",
      handleResize,
    );

    return () => {
      mediaQuery.removeEventListener(
        "change",
        handleResize,
      );
    };
  }, [sidebarOpen]);

  useEffect(() => {
    const handlePointerDown = (
      event: PointerEvent,
    ) => {
      if (
        event.target instanceof Node &&
        profileRef.current &&
        !profileRef.current.contains(
          event.target,
        )
      ) {
        setProfileOpen(false);
      }
    };

    document.addEventListener(
      "pointerdown",
      handlePointerDown,
    );

    return () => {
      document.removeEventListener(
        "pointerdown",
        handlePointerDown,
      );
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (
      event: KeyboardEvent,
    ) => {
      const target = event.target;

      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (
          target instanceof HTMLElement &&
          target.isContentEditable
        );

      if (
        (
          event.ctrlKey ||
          event.metaKey
        ) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();

        if (searchOpen) {
          closeSearch();
        } else {
          openSearch();
        }

        return;
      }

      if (
        event.key === "/" &&
        !typing &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        sessionVerified
      ) {
        event.preventDefault();
        openSearch();
        return;
      }

      if (event.key === "Escape") {
        if (searchOpen) {
          closeSearch();
        }

        if (sidebarOpen) {
          closeSidebar();
        }

        if (profileOpen) {
          setProfileOpen(false);
          profileTriggerRef.current?.focus();
        }

        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const container =
        searchOpen
          ? searchDialogRef.current
          : sidebarOpen
            ? sidebarRef.current
            : null;

      if (!container) {
        return;
      }

      const elements =
        Array.from(
          container.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]',
          ),
        ).filter(
          (element) =>
            element.getClientRects().length > 0,
        );

      const first = elements[0];

      const last =
        elements[elements.length - 1];

      if (!first || !last) {
        return;
      }

      if (
        !container.contains(
          document.activeElement,
        )
      ) {
        event.preventDefault();
        first.focus();
        return;
      }

      if (
        event.shiftKey &&
        document.activeElement === first
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        document.activeElement === last
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [
    closeSearch,
    closeSidebar,
    openSearch,
    profileOpen,
    searchOpen,
    sidebarOpen,
    sessionVerified,
  ]);

  const sidebarWidth =
    sidebarCollapsed
      ? "lg:w-[84px]"
      : "lg:w-[280px]";

  const contentOffset =
    sidebarCollapsed
      ? "lg:pl-[84px]"
      : "lg:pl-[280px]";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 selection:bg-blue-100 selection:text-blue-900">
      <a
        href="#student-admin-main"
        className="sr-only rounded-xl bg-blue-600 px-4 py-3 text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100]"
      >
        Skip to main content
      </a>

      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          tabIndex={-1}
          onClick={closeSidebar}
          className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-sm lg:hidden"
        />
      )}

      <aside
        ref={sidebarRef}
        id="student-admin-sidebar"
        aria-label="Student Operations navigation"
        role={
          sidebarOpen
            ? "dialog"
            : undefined
        }
        aria-modal={
          sidebarOpen
            ? true
            : undefined
        }
        className={`fixed inset-y-0 left-0 z-50 flex w-[280px] flex-col border-r border-slate-200 bg-white shadow-sm transition-[width,transform,visibility] duration-300 motion-reduce:transition-none ${sidebarWidth} ${
          sidebarOpen
            ? "visible translate-x-0"
            : "invisible -translate-x-full lg:visible lg:translate-x-0"
        }`}
      >
        <div className="flex h-[76px] shrink-0 items-center justify-between border-b border-slate-100 px-4">
          <Link
            href="/student-admin/dashboard"
            prefetch={false}
            onClick={closeNavigation}
            aria-label="CyberNet Operations dashboard"
            className="flex min-w-0 items-center gap-3"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-blue-700 text-white shadow-lg shadow-blue-600/20">
              <ShieldCheck
                size={24}
                strokeWidth={2}
              />
            </span>

            <span
              className={`min-w-0 ${
                sidebarCollapsed
                  ? "lg:hidden"
                  : ""
              }`}
            >
              <span className="block text-lg font-black tracking-tight text-slate-950">
                CyberNet
              </span>

              <span className="block text-[9px] font-bold uppercase tracking-[0.17em] text-blue-600">
                Student Operations
              </span>
            </span>
          </Link>

          <button
            ref={sidebarCloseRef}
            type="button"
            aria-label="Close sidebar"
            onClick={closeSidebar}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X size={18} />
          </button>

          {!sidebarCollapsed && (
            <button
              type="button"
              aria-label="Collapse sidebar"
              onClick={() =>
                setSidebarCollapsed(true)
              }
              className="hidden rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-blue-600 lg:inline-flex"
            >
              <PanelLeftClose size={18} />
            </button>
          )}
        </div>

        {sidebarCollapsed && (
          <div className="hidden justify-center border-b border-slate-100 py-3 lg:flex">
            <button
              type="button"
              aria-label="Expand sidebar"
              onClick={() =>
                setSidebarCollapsed(false)
              }
              className="rounded-xl p-3 text-slate-500 hover:bg-blue-50 hover:text-blue-600"
            >
              <PanelLeftOpen size={19} />
            </button>
          </div>
        )}

        <div
          className={`px-4 pt-4 ${
            sidebarCollapsed
              ? "lg:hidden"
              : ""
          }`}
        >
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  sessionVerified
                    ? "bg-emerald-500"
                    : session.state ===
                        "verifying"
                      ? "animate-pulse bg-blue-500 motion-reduce:animate-none"
                      : "bg-amber-500"
                }`}
              />

              <span className="text-xs font-bold text-slate-800">
                Operations Workspace
              </span>
            </div>

            <p className="mt-2 pl-4 text-[10px] leading-5 text-slate-500">
              {getSessionLabel(
                session.state,
              )}
            </p>

            {viewer && (
              <div className="mt-3 border-t border-slate-200 pt-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    size={14}
                    className={
                      viewer.mainAdminApproved === true
                        ? "text-emerald-600"
                        : "text-slate-400"
                    }
                  />

                  <span className="text-[10px] font-semibold text-slate-600">
                    {viewer.mainAdminApproved === true
                      ? "Main Admin approved"
                      : viewer.mainAdminApproved === false
                        ? "Approval restricted"
                        : "Main Admin controlled"}
                  </span>
                </div>

                {viewer.mainAdminApproved === true && viewer.permissions.internships === true && (
                  <div className="mt-3 grid grid-cols-3 gap-1 text-center">
                    {[{ days: 30, fee: 499 }, { days: 90, fee: 999 }, { days: 180, fee: 1699 }].map(({ days, fee }) => <span key={days} className="rounded-lg border border-blue-100 bg-white px-1 py-2 text-[10px] font-semibold text-blue-700">{days} days<span className="mt-1 block text-slate-500">₹{fee}</span></span>)}
                  </div>
                )}

                {permissionDataAvailable && (
                  <p className="mt-2 pl-[22px] text-[10px] text-slate-500">
                    {permissionCount} of{" "}
                    {PERMISSIONS.length} permissions
                    granted
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-5 [scrollbar-width:thin]">
          {NAVIGATION_GROUPS.map(
            (group) => (
              <div
                key={group.label}
                className="mb-6 last:mb-0"
              >
                <p
                  className={`mb-2 px-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 ${
                    sidebarCollapsed
                      ? "lg:sr-only"
                      : ""
                  }`}
                >
                  {group.label}
                </p>

                <nav
                  aria-label={group.label}
                  className="space-y-1"
                >
                  {group.items.map(
                    (item) => {
                      const Icon =
                        item.icon;

                      const active =
                        isActivePath(
                          pathname,
                          item.href,
                        );

                      const allowed =
                        workspaceAvailable &&
                        canAccessNavigation(
                          viewer,
                          item,
                          currentTime,
                        );

                      const commonClass =
                        `group relative flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-[12px] font-semibold transition-colors ${
                          sidebarCollapsed
                            ? "lg:justify-center"
                            : ""
                        }`;

                      const content = (
                        <>
                          <Icon
                            size={18}
                            strokeWidth={
                              active
                                ? 2.2
                                : 1.8
                            }
                            className="shrink-0"
                          />

                          <span
                            className={`min-w-0 flex-1 truncate text-left ${
                              sidebarCollapsed
                                ? "lg:sr-only"
                                : ""
                            }`}
                          >
                            {item.label}
                          </span>
                          {item.href === "/student-admin/mentor" && allowed && <MentorUnreadBadge endpoint="/api/student-admin/mentor"/>}

                          {!allowed ? (
                            <LockKeyhole
                              size={12}
                              className={`shrink-0 text-slate-300 ${
                                sidebarCollapsed
                                  ? "lg:hidden"
                                  : ""
                              }`}
                            />
                          ) : active ? (
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full bg-white ${
                                sidebarCollapsed
                                  ? "lg:hidden"
                                  : ""
                              }`}
                            />
                          ) : null}
                        </>
                      );

                      if (!allowed) {
                        return (
                          <span
                            key={item.href}
                            aria-disabled="true"
                            title={
                              viewer
                                ? `${item.label}: access restricted`
                                : `${item.label}: verification required`
                            }
                            className={`${commonClass} cursor-not-allowed text-slate-400`}
                          >
                            {content}
                          </span>
                        );
                      }

                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          prefetch={false}
                          onClick={closeNavigation}
                          title={item.label}
                          aria-current={
                            active
                              ? "page"
                              : undefined
                          }
                          className={`${commonClass} ${
                            active
                              ? "bg-blue-600 text-white shadow-md shadow-blue-600/15"
                              : "text-slate-600 hover:bg-slate-100 hover:text-blue-600"
                          }`}
                        >
                          {content}
                        </Link>
                      );
                    },
                  )}
                </nav>
              </div>
            ),
          )}
        </div>

        <div className="shrink-0 border-t border-slate-100 p-3">
          <div
            className={`flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 p-2.5 ${
              sidebarCollapsed
                ? "lg:justify-center"
                : ""
            }`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-cyan-500 text-xs font-bold text-white">
              {initials}
            </span>

            <div
              className={`min-w-0 flex-1 ${
                sidebarCollapsed
                  ? "lg:hidden"
                  : ""
              }`}
            >
              <p className="truncate text-xs font-bold text-slate-900">
                {displayName}
              </p>

              <p className="mt-1 truncate text-[10px] text-slate-500">
                Student Operations Admin
              </p>

              {viewer?.adminId && (
                <p className="mt-1 truncate text-[9px] font-medium text-blue-600">
                  {viewer.adminId}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              void handleLogout()
            }
            disabled={
              loggingOut ||
              session.state ===
                "unauthorized"
            }
            title="Sign out"
            className={`mt-2 flex h-11 w-full items-center gap-3 rounded-xl px-3 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 ${
              sidebarCollapsed
                ? "lg:justify-center"
                : ""
            }`}
          >
            {loggingOut ? (
              <Loader2
                size={17}
                className="animate-spin motion-reduce:animate-none"
              />
            ) : (
              <LogOut size={17} />
            )}

            <span
              className={
                sidebarCollapsed
                  ? "lg:sr-only"
                  : ""
              }
            >
              {loggingOut
                ? "Signing out..."
                : "Sign out"}
            </span>
          </button>
        </div>
      </aside>

      <div
        className={`flex min-h-screen min-w-0 flex-col transition-[padding] duration-300 motion-reduce:transition-none ${contentOffset}`}
      >
        <header className="sticky top-0 z-30 flex h-[76px] shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xl sm:px-6 xl:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              ref={menuTriggerRef}
              type="button"
              aria-label="Open navigation"
              aria-expanded={sidebarOpen}
              aria-controls="student-admin-sidebar"
              onClick={() => {
                setProfileOpen(false);
                setSearchOpen(false);
                setSidebarOpen(true);
              }}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu size={20} />
            </button>

            <div className="min-w-0">
              <div className="hidden items-center gap-1.5 text-[10px] font-semibold text-slate-400 sm:flex">
                <span>
                  Student Operations
                </span>

                <ChevronRight size={12} />

                <span className="text-blue-600">
                  Workspace
                </span>
              </div>

              <p className="truncate text-base font-bold tracking-tight text-slate-950 sm:mt-1 sm:text-lg">
                {pageTitle}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button
              ref={searchTriggerRef}
              type="button"
              aria-label="Search workspace"
              onClick={openSearch}
              disabled={
                !sessionVerified ||
                loggingOut
              }
              className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-500 hover:border-blue-200 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 xl:w-[240px]"
            >
              <Search size={16} />

              <span className="hidden flex-1 text-left xl:block">
                Search workspace
              </span>

              <kbd className="hidden items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[10px] xl:flex">
                <Command size={10} />
                K
              </kbd>
            </button>

            <div className="hidden md:block">
              <SessionIndicator
                state={session.state}
              />
            </div>

            <div className="hidden items-center gap-1.5 text-[10px] font-medium text-slate-500 2xl:flex">
              <Activity
                size={14}
                className="text-blue-600"
              />

              {clock}
              {clock && " IST"}
            </div>

            <div
              ref={profileRef}
              className="relative"
            >
              <button
                ref={profileTriggerRef}
                type="button"
                aria-label="Account menu"
                aria-expanded={profileOpen}
                aria-controls="student-admin-profile-menu"
                onClick={() =>
                  setProfileOpen(
                    (value) => !value,
                  )
                }
                className="flex h-11 items-center gap-2 rounded-xl px-2 hover:bg-slate-50 sm:px-3"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">
                  {initials}
                </span>

                <span className="hidden min-w-0 text-left sm:block">
                  <span className="block max-w-[140px] truncate text-xs font-bold text-slate-900">
                    {displayName}
                  </span>

                  <span className="block text-[10px] text-slate-500">
                    Operations Admin
                  </span>
                </span>

                <ChevronDown
                  size={14}
                  className={`hidden text-slate-400 transition-transform sm:block ${
                    profileOpen
                      ? "rotate-180"
                      : ""
                  }`}
                />
              </button>

              {profileOpen && (
                <div
                  id="student-admin-profile-menu"
                  className="absolute right-0 top-14 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-2 shadow-xl shadow-slate-900/10"
                >
                  <div className="mb-1 flex items-center gap-3 border-b border-slate-100 px-3 py-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                      <UserRound size={19} />
                    </span>

                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-900">
                        {displayName}
                      </p>

                      <p className="mt-1 text-[10px] text-slate-500">
                        Student Operations Admin
                      </p>

                      {viewer?.adminId && (
                        <p className="mt-1 truncate text-[10px] text-blue-600">
                          {viewer.adminId}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="px-3 py-3">
                    <SessionIndicator
                      state={session.state}
                    />
                  </div>

                  {workspaceAvailable &&
                    viewer?.mainAdminApproved === true &&
                    viewer?.permissions.settings === true && (
                      <Link
                        href="/student-admin/settings"
                        prefetch={false}
                        onClick={closeNavigation}
                        className="flex items-center gap-3 rounded-xl px-3 py-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <Settings size={16} />
                        Account settings
                      </Link>
                    )}

                  <button
                    type="button"
                    disabled={
                      checking ||
                      loggingOut ||
                      session.state ===
                        "unauthorized"
                    }
                    onClick={() => {
                      setProfileOpen(false);
                      void verifySession(true);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw
                      size={16}
                      className={
                        checking
                          ? "animate-spin motion-reduce:animate-none"
                          : ""
                      }
                    />

                    {checking
                      ? "Verifying session..."
                      : "Verify session"}
                  </button>

                  {session.state ===
                  "unauthorized" ? (
                    <Link
                      href={loginPath}
                      prefetch={false}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-xs font-semibold text-blue-600 hover:bg-blue-50"
                    >
                      <ShieldCheck size={16} />
                      Sign in again
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={loggingOut}
                      onClick={() =>
                        void handleLogout()
                      }
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      <LogOut size={16} />

                      {loggingOut
                        ? "Signing out..."
                        : "Sign out"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {logoutError && (
          <div
            role="alert"
            className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 sm:mx-6 xl:mx-8"
          >
            <span className="flex-1">
              {logoutError}
            </span>

            <button
              type="button"
              disabled={loggingOut}
              onClick={() =>
                void handleLogout()
              }
              className="rounded-lg border border-red-200 px-3 py-2 font-semibold hover:bg-red-100 disabled:opacity-50"
            >
              Retry sign out
            </button>

            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() =>
                setLogoutError("")
              }
              className="rounded-lg p-1 hover:bg-red-100"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {sessionRecovering && (
          <div
            role="alert"
            className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-800 sm:mx-6 xl:mx-8"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <WifiOff
                size={19}
                className="mt-0.5 shrink-0"
              />

              <div>
                <p className="text-xs font-bold">
                  Connection interrupted
                </p>

                <p className="mt-1 text-[11px] leading-5">
                  {session.message}
                </p>

                <p className="mt-1 text-[10px]">
                  Workspace access is paused
                  until session verification is
                  restored.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={checking}
              onClick={() =>
                void verifySession(true)
              }
              className="flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
            >
              <RefreshCw
                size={14}
                className={
                  checking
                    ? "animate-spin motion-reduce:animate-none"
                    : ""
                }
              />

              {checking
                ? "Reconnecting..."
                : "Reconnect"}
            </button>
          </div>
        )}

        <main
          id="student-admin-main"
          tabIndex={-1}
          aria-busy={
            checking ||
            loggingOut
          }
          className="mx-auto w-full min-w-0 max-w-[1900px] flex-1 p-4 outline-none sm:p-6 xl:p-8"
        >
          {workspaceAvailable &&
          routeAllowed ? (
            <div className="relative min-w-0">
              <div key={`${viewer?.id}:${viewer?.permissionsVersion}`} inert={searchOpen || sidebarOpen}>
                {children}
              </div>
            </div>
          ) : workspaceAvailable &&
            !routeAllowed ? (
            <div className="flex min-h-[65vh] items-center justify-center">
              <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                  <LockKeyhole size={28} />
                </div>

                <h1 className="text-xl font-bold text-slate-950">
                  Section access restricted
                </h1>

                <p
                  role="alert"
                  className="mt-3 text-sm leading-6 text-slate-500"
                >
                  Main Admin has not granted
                  the required permissions for{" "}
                  {pageTitle}.
                </p>

                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {currentItem?.permissions.map(
                    (permission) => (
                      <span
                        key={permission}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[10px] font-medium text-slate-600"
                      >
                        {permission}
                      </span>
                    ),
                  )}
                </div>

                <div className="mt-6 flex flex-col gap-3">
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() =>
                      void verifySession(true)
                    }
                    className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <RefreshCw
                      size={16}
                      className={
                        checking
                          ? "animate-spin motion-reduce:animate-none"
                          : ""
                      }
                    />

                    Refresh permissions
                  </button>

                  <Link
                    href="/student-admin/dashboard"
                    prefetch={false}
                    className="flex min-h-11 items-center justify-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Return to dashboard
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            <WorkspaceGate
              state={sessionRecovering ? "unavailable" : session.state}
              message={session.message}
              loginPath={loginPath}
              checking={checking}
              onRetry={() =>
                void verifySession(true)
              }
            />
          )}
        </main>

        <footer className="border-t border-slate-200 bg-white px-4 py-4 sm:px-6 xl:px-8">
          <div className="mx-auto flex max-w-[1900px] flex-wrap items-center justify-between gap-3 text-[10px] text-slate-400">
            <span>
              © {new Date().getFullYear()}{" "}
              CyberNet Careers
            </span>

            {workspaceAvailable && viewer?.mainAdminApproved === true && viewer.permissions.internships === true && (
              <Link href="/student-admin/internships" prefetch={false} className="font-medium text-blue-600 hover:underline">
                Internship plans & enrollment
              </Link>
            )}

            <span className="flex items-center gap-1.5">
              <ShieldCheck
                size={13}
                className={
                  sessionVerified
                    ? "text-emerald-600"
                    : "text-slate-400"
                }
              />

              Student Operations
            </span>
          </div>
        </footer>
      </div>

      {searchOpen &&
        sessionVerified &&
        !loggingOut && (
          <div
            className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-950/50 px-4 pt-[12vh] backdrop-blur-sm"
            onMouseDown={(event) => {
              if (
                event.target ===
                event.currentTarget
              ) {
                closeSearch();
              }
            }}
          >
            <div
              ref={searchDialogRef}
              role="dialog"
              aria-modal="true"
              aria-label="Search workspace sections"
              className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-950/20"
            >
              <div className="flex items-center gap-3 border-b border-slate-100 px-4">
                <Search
                  size={20}
                  className="shrink-0 text-blue-600"
                />

                <input
                  ref={searchInputRef}
                  value={search}
                  maxLength={100}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Search workspace sections"
                  placeholder="Search students, plans, tasks..."
                  onChange={(event) =>
                    setSearch(
                      event.target.value,
                    )
                  }
                  onKeyDown={(event) => {
                    if (
                      event.key !== "Enter"
                    ) {
                      return;
                    }

                    const first =
                      filteredGroups[0]
                        ?.items[0];

                    if (
                      !first ||
                      !canAccessNavigation(
                        viewer,
                        first,
                        currentTime,
                      )
                    ) {
                      return;
                    }

                    event.preventDefault();

                    closeSearch();

                    router.push(first.href);
                  }}
                  className="h-16 min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                />

                <button
                  type="button"
                  aria-label="Close search"
                  onClick={closeSearch}
                  className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="max-h-[55vh] overflow-y-auto p-3">
                {filteredGroups.length > 0 ? (
                  filteredGroups.map(
                    (group) => (
                      <div
                        key={group.label}
                        className="mb-4 last:mb-0"
                      >
                        <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {group.label}
                        </p>

                        {group.items.map(
                          (item) => {
                            const Icon =
                              item.icon;

                            return (
                              <Link
                                key={item.href}
                                href={item.href}
                                prefetch={false}
                                onClick={
                                  closeNavigation
                                }
                                className="group flex items-center gap-3 rounded-xl px-3 py-3 hover:bg-blue-50 focus-visible:bg-blue-50 focus-visible:outline-none"
                              >
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500 group-hover:bg-blue-100 group-hover:text-blue-600">
                                  <Icon
                                    size={18}
                                  />
                                </span>

                                <span className="min-w-0 flex-1">
                                  <span className="block text-xs font-bold text-slate-900">
                                    {item.label}
                                  </span>

                                  <span className="mt-1 block truncate text-[11px] text-slate-500">
                                    {
                                      item.description
                                    }
                                  </span>
                                </span>

                                <ChevronRight
                                  size={16}
                                  className="shrink-0 text-slate-300 group-hover:text-blue-600"
                                />
                              </Link>
                            );
                          },
                        )}
                      </div>
                    ),
                  )
                ) : (
                  <div className="py-12 text-center">
                    <Search
                      size={28}
                      className="mx-auto mb-4 text-slate-300"
                    />

                    <p className="text-sm font-semibold text-slate-700">
                      No matching accessible
                      sections
                    </p>

                    <p className="mt-2 text-xs text-slate-400">
                      Try a different search
                      term.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-4 py-3 text-[10px] text-slate-500">
                <span>
                  {searchResultCount} accessible
                  sections
                </span>

                <span>
                  Enter to open · Esc to close
                </span>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}
