"use client";
import MentorUnreadBadge from "@/components/MentorUnreadBadge";
import {studentPlacementReleased} from "@/lib/placement-access";
import { EnrollmentHeader, EnrollmentSkeleton } from "./Enrollment";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
type NavigationIcon =
  | "dashboard"
  | "internship"
  | "tasks"
  | "coding"
  | "assessment"
  | "projects"
  | "mentor"
  | "placement"
  | "progress"
  | "certificate"
  | "profile"
  | "shield"
  | "menu"
  | "close"
  | "chevron"
  | "clock"
  | "calendar"
  | "help"
  | "lock"
  | "wifi"
  | "offline"
  | "external";
type NavigationItem = {
  label: string;
  href: string;
  icon: NavigationIcon;
  description: string;
  available: boolean;
};
type NavigationGroup = {
  label: string;
  items: readonly NavigationItem[];
};
const PLAN_CONFIG = Object.freeze({
  ONE_MONTH: {
    code: "ONE_MONTH",
    name: "1 Month Internship",
    durationDays: 30,
    durationMonths: 1,
    amount: 499,
    amountInPaise: 49900,
    currency: "INR",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months Internship",
    durationDays: 90,
    durationMonths: 3,
    amount: 999,
    amountInPaise: 99900,
    currency: "INR",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months Internship",
    durationDays: 180,
    durationMonths: 6,
    amount: 1699,
    amountInPaise: 169900,
    currency: "INR",
  },
} as const);
const NAVIGATION_GROUPS: readonly NavigationGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        label: "Dashboard",
        href: "/student/dashboard",
        icon: "dashboard",
        description: "Internship workspace overview",
        available: true,
      },
      {
        label: "My Internship",
        href: "/student/internships",
        icon: "internship",
        description: "Internship enrollment information",
        available: true,
      },
      {
        label: "My Progress",
        href: "/student/progress",
        icon: "progress",
        description: "Track your internship progress",
        available: true,
      },
    ],
  },
  {
    label: "Training & Evaluation",
    items: [
      {
        label: "Daily Tasks",
        href: "/student/tasks",
        icon: "tasks",
        description: "Complete assigned internship tasks",
        available: true,
      },
      {
        label: "Coding Practice",
        href: "/student/coding",
        icon: "coding",
        description: "Domain-specific coding challenges",
        available: true,
      },
      {
        label: "Assessments",
        href: "/student/assessments",
        icon: "assessment",
        description: "Internship assessments and results",
        available: true,
      },
      {
        label: "Projects",
        href: "/student/projects",
        icon: "projects",
        description: "Internship projects and submissions",
        available: true,
      },
      {
        label: "Mentor", href: "/student/mentor", icon: "mentor", description: "Private internship support", available: true,
      },
      {
        label: studentPlacementReleased ? "Placement Preparation" : "Placement · Locked",
        href: "/student/placement",
        icon: "placement",
        description: studentPlacementReleased ? "Interview preparation resources" : "Coming soon",
        available: true,
      },
    ],
  },
  {
    label: "Achievements",
    items: [
      {
        label: "Certificates",
        href: "/student/certificates",
        icon: "certificate",
        description: "Internship certificate workspace",
        available: true,
      },
    ],
  },
  {
    label: "Account",
    items: [
      {
        label: "My Profile",
        href: "/student/profile",
        icon: "profile",
        description: "Manage your student information",
        available: true,
      },
    ],
  },
];
const WORKSPACE_ROOTS = [
  "/student/dashboard",
  "/student/tasks",
  "/student/progress",
  "/student/certificates",
  "/student/coding",
  "/student/assessments",
  "/student/projects",
  "/student/mentor",
  "/student/placement",
] as const;
const ONBOARDING_ROOTS = [
  "/student/assessment",
  "/student/internships",
  "/student/payment",
] as const;
const ICON_PATHS: Record<NavigationIcon, ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  internship: (
    <>
      <rect x="3" y="7" width="18" height="14" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M3 13h18M10 13v2h4v-2" />
    </>
  ),
  tasks: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V2h6v2M8 10l2 2 4-4M8 16h8" />
    </>
  ),
  coding: (
    <>
      <path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16" />
    </>
  ),
  assessment: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 7h6M9 11h6M9 15h3m2 2 2 2 4-4" />
    </>
  ),
  projects: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      <path d="M8 14h8M12 10v8" />
    </>
  ),
  mentor: <path d="M4 4h16v12H9l-5 4V4Zm4 5h8m-8 3h5" />,
  placement: (
    <>
      <path d="M3 8h18v13H3zM8 8V4h8v4M3 13h18M10 13v2h4v-2" />
    </>
  ),
  progress: (
    <>
      <path d="M3 3v18h18M7 16l5-5 4 3 5-7" />
      <path d="M16 7h5v5" />
    </>
  ),
  certificate: (
    <>
      <circle cx="12" cy="9" r="6" />
      <path d="m8 14-2 8 6-3 6 3-2-8" />
      <path d="m9 9 2 2 4-4" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21v-2a8 8 0 0 1 16 0v2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 2 3 6v6c0 5 4 8 9 10 5-2 9-5 9-10V6Z" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  chevron: <path d="m9 18 6-6-6-6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 3v4M17 3v4M3 10h18M8 15h2m4 0h2" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3h.01" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </>
  ),
  wifi: (
    <>
      <path d="M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0M9 16a5 5 0 0 1 6 0M12 20h.01" />
    </>
  ),
  offline: (
    <>
      <path d="m3 3 18 18M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 6-2M9 16a5 5 0 0 1 6 0M12 20h.01" />
    </>
  ),
  external: (
    <>
      <path d="M14 3h7v7m0-7-10 10" />
      <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
    </>
  ),
};
function Icon({
  name,
  size = 20,
  className = "",
}: {
  name: NavigationIcon;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
function normalizePathname(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}
function isWithin(
  pathname: string,
  root: string,
): boolean {
  return (
    pathname === root ||
    pathname.startsWith(`${root}/`)
  );
}
function isWorkspaceRoute(pathname: string): boolean {
  if (
    ONBOARDING_ROOTS.some((root) =>
      isWithin(pathname, root),
    )
  ) {
    return false;
  }
  return WORKSPACE_ROOTS.some((root) =>
    isWithin(pathname, root),
  );
}
function getPageTitle(pathname: string): string {
  const items = NAVIGATION_GROUPS.flatMap(
    (group) => group.items,
  );
  const match = items.find((item) =>
    isWithin(pathname, item.href),
  );
  return match?.label ?? "Student Workspace";
}
function getPageDescription(
  pathname: string,
): string {
  const items = NAVIGATION_GROUPS.flatMap(
    (group) => group.items,
  );
  return (
    items.find((item) =>
      isWithin(pathname, item.href),
    )?.description ??
    "Manage your internship learning journey"
  );
}
function formatIndiaTime(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}
function getIndiaWeekday(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
  }).format(date);
}
function useWorkspaceClock() {
  const [now, setNow] = useState<Date | null>(
    null,
  );
  useEffect(() => {
    const update = () => {
      setNow(new Date());
    };
    update();
    const interval = window.setInterval(
      update,
      30000,
    );
    const handleVisibility = () => {
      if (
        document.visibilityState === "visible"
      ) {
        update();
      }
    };
    document.addEventListener(
      "visibilitychange",
      handleVisibility,
    );
    return () => {
      window.clearInterval(interval);
      document.removeEventListener(
        "visibilitychange",
        handleVisibility,
      );
    };
  }, []);
  return now;
}
function useNetworkStatus() {
  const [online, setOnline] = useState<
    boolean | null
  >(null);
  useEffect(() => {
    const update = () => {
      setOnline(window.navigator.onLine);
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener(
        "online",
        update,
      );
      window.removeEventListener(
        "offline",
        update,
      );
    };
  }, []);
  return online;
}
function Brand({
  collapsed = false,
}: {
  collapsed?: boolean;
}) {
  return (
    <Link
      href="/student/dashboard"
      prefetch={false}
      className="cn-student-brand"
      aria-label="CyberNet Student Dashboard"
    >
      <span className="cn-student-brand-icon">
        <Icon name="shield" size={25} />
      </span>
      {!collapsed && (
        <span className="cn-student-brand-copy">
          <strong>CyberNet</strong>
          <small>STUDENT WORKSPACE</small>
        </span>
      )}
    </Link>
  );
}
function NavigationEntry({
  item,
  pathname,
  collapsed,
  onNavigate,
}: {
  item: NavigationItem;
  pathname: string;
  collapsed: boolean;
  onNavigate: () => void;
}) {
  const active = isWithin(
    pathname,
    item.href,
  );
  const className = [
    "cn-student-nav-item",
    active ? "cn-student-nav-active" : "",
    !item.available
      ? "cn-student-nav-disabled"
      : "",
    collapsed
      ? "cn-student-nav-collapsed"
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const content = (
    <>
      <span className="cn-student-nav-icon">
        <Icon name={item.icon} size={19} />
      </span>
      {!collapsed && (
        <>
          <span className="cn-student-nav-label">
            {item.label}
          </span>
          {item.href === "/student/mentor" && item.available && <MentorUnreadBadge endpoint="/api/student/mentor"/>}
          {!item.available && (
            <span className="cn-student-coming-soon">
              <Icon name="lock" size={13} />
            </span>
          )}
          {active && item.available && (
            <span className="cn-student-active-dot" />
          )}
        </>
      )}
    </>
  );
  if (!item.available) {
    return (
      <div
        className={className}
        aria-disabled="true"
        title={item.icon === "certificate" ? "Requires 100% verified progress and Main Admin approval" : `${item.label} — access not currently available`}
      >
        {content}
      </div>
    );
  }
  return (
    <Link
      href={item.href}
      prefetch={false}
      className={className}
      aria-current={active ? "page" : undefined}
      title={item.label}
      onClick={onNavigate}
    >
      {content}
    </Link>
  );
}
function PlanReference({
  collapsed,
}: {
  collapsed: boolean;
}) {
  const [expanded, setExpanded] =
    useState(false);
  const plans = Object.values(PLAN_CONFIG);
  if (collapsed) {
    return null;
  }
  return (
    <div className="cn-student-plan-reference">
      <button
        type="button"
        className="cn-student-plan-toggle"
        onClick={() =>
          setExpanded((value) => !value)
        }
        aria-expanded={expanded}
        aria-controls="cn-student-plan-reference-content"
      >
        <span className="cn-student-plan-icon">
          <Icon name="internship" size={17} />
        </span>
        <span>
          <strong>Internship Plans</strong>
          <small>30 / 90 / 180 days</small>
        </span>
        <Icon
          name="chevron"
          size={15}
          className={
            expanded
              ? "cn-student-chevron-expanded"
              : ""
          }
        />
      </button>
      {expanded && (
        <div
          id="cn-student-plan-reference-content"
          className="cn-student-plan-list"
        >
          {plans.map((plan) => (
            <div
              className="cn-student-plan-row"
              key={plan.code}
            >
              <div>
                <strong>
                  {plan.durationMonths}{" "}
                  {plan.durationMonths === 1
                    ? "Month"
                    : "Months"}
                </strong>
                <small>
                  {plan.durationDays} days
                </small>
              </div>
              <strong>
                ₹
                {plan.amount.toLocaleString(
                  "en-IN",
                )}
              </strong>
            </div>
          ))}
          <p>
            Reference plans only. Your active
            enrollment is determined by your
            verified student record.
          </p>
        </div>
      )}
    </div>
  );
}
function Sidebar({
  pathname,
  collapsed,
  mobileOpen,
  onClose,
  onToggle,
  access,
}: {
  pathname: string;
  collapsed: boolean;
  mobileOpen: boolean;
  onClose: () => void;
  onToggle: () => void;
  access: WorkspaceProfile;
}) {
  return (
    <aside
      id="cn-student-sidebar"
      className={[
        "cn-student-sidebar",
        collapsed
          ? "cn-student-sidebar-collapsed"
          : "",
        mobileOpen
          ? "cn-student-sidebar-mobile-open"
          : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label="Student navigation"
    >
      <div className="cn-student-sidebar-header">
        <Brand collapsed={collapsed} />
        <button
          type="button"
          className="cn-student-icon-button cn-student-collapse-button"
          aria-label={
            collapsed
              ? "Expand navigation"
              : "Collapse navigation"
          }
          onClick={onToggle}
        >
          <Icon name="menu" size={18} />
        </button>
        <button
          type="button"
          className="cn-student-icon-button cn-student-mobile-close"
          aria-label="Close navigation"
          onClick={onClose}
        >
          <Icon name="close" size={20} />
        </button>
      </div>
      {!collapsed && (
        <div className="cn-student-workspace-card">
          <span className="cn-student-workspace-symbol">
            <Icon name="shield" size={21} />
          </span>
          <div>
            <strong>Internship Workspace</strong>
            <small>
              {access.plan.name} · {access.plan.durationDays} days
            </small>
          </div>
        </div>
      )}
      <nav className="cn-student-navigation">
        {NAVIGATION_GROUPS.map((group) => (
          <div
            key={group.label}
            className="cn-student-nav-group"
          >
            {!collapsed && (
              <div className="cn-student-nav-heading">
                {group.label}
              </div>
            )}
            {group.items.map((item) => (
              <NavigationEntry
                key={item.href}
                item={{ ...item, available: moduleAllowed(item.href, access) }}
                pathname={pathname}
                collapsed={collapsed}
                onNavigate={onClose}
              />
            ))}
          </div>
        ))}
      </nav>
      <div className="cn-student-sidebar-footer">
        <PlanReference collapsed={collapsed} />
        <Link
          href="/contact"
          prefetch={false}
          className="cn-student-support-link"
          title="Help and support"
          onClick={onClose}
        >
          <Icon name="help" size={19} />
          {!collapsed && (
            <>
              <span>Help & Support</span>
              <Icon
                name="external"
                size={14}
              />
            </>
          )}
        </Link>
        {!collapsed && (
          <div className="cn-student-sidebar-copyright">
            CyberNet Technology
          </div>
        )}
      </div>
    </aside>
  );
}
function WorkspaceHeader({
  pathname,
  online,
  now,
  onOpenMenu,
  mobileOpen,
}: {
  pathname: string;
  online: boolean | null;
  now: Date | null;
  onOpenMenu: () => void;
  mobileOpen: boolean;
}) {
  const title = getPageTitle(pathname);
  return (
    <header className="cn-student-header">
      <div className="cn-student-header-left">
        <button
          type="button"
          className="cn-student-icon-button cn-student-mobile-menu"
          onClick={onOpenMenu}
          aria-label="Open navigation"
          aria-expanded={mobileOpen}
          aria-controls="cn-student-sidebar"
        >
          <Icon name="menu" size={22} />
        </button>
        <div className="cn-student-header-title">
          <div className="cn-student-breadcrumb">
            <span>Student Workspace</span>
            <Icon name="chevron" size={12} />
            <span>{title}</span>
          </div>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="cn-student-header-right">
        {online !== null && (
          <div
            className={[
              "cn-student-network-status",
              online
                ? "cn-student-network-online"
                : "cn-student-network-offline",
            ].join(" ")}
            role="status"
            title={
              online
                ? "Browser network available"
                : "Browser is offline"
            }
          >
            <Icon
              name={online ? "wifi" : "offline"}
              size={15}
            />
            <span>
              {online
                ? "Online"
                : "Offline"}
            </span>
          </div>
        )}
        {now && (
          <div className="cn-student-header-clock">
            <Icon name="clock" size={15} />
            <span>
              {formatIndiaTime(now)} IST
            </span>
          </div>
        )}
        <Link
          href="/student/profile"
          prefetch={false}
          className="cn-student-account-link"
          aria-label="Open student profile"
        >
          <span className="cn-student-avatar">
            <Icon name="profile" size={21} />
          </span>
          <span className="cn-student-account-copy">
            <strong>Student</strong>
            <small>Internship Portal</small>
          </span>
        </Link>
      </div>
    </header>
  );
}
function WorkspaceInformation({
  pathname,
  access,
}: {
  pathname: string;
  access: WorkspaceProfile;
}) {
  return (
    <section
      className="cn-student-information"
      aria-label="Workspace information"
    >
      <div className="cn-student-information-copy">
        <span className="cn-student-information-icon">
          <Icon name="shield" size={19} />
        </span>
        <div>
          <strong>
            {getPageDescription(pathname)}
          </strong>
          <p>
            Training access depends on your
            approved internship domain, selected
            plan and enrollment status.
          </p>
        </div>
      </div>
      {access.permissions.assessments === true && (
        <div className="cn-student-assessment-date">
          <Icon name="calendar" size={19} />
          <div>
            <small>
              Published weekly assessment
            </small>
            <strong>
              {access.assessmentStartsAt === null ? "Not scheduled" : formatIndiaTime(new Date(access.assessmentStartsAt)) + " IST"}
            </strong>
          </div>
        </div>
      )}
    </section>
  );
}
function OfflineNotice() {
  return (
    <div
      className="cn-student-offline-notice"
      role="status"
      aria-live="polite"
    >
      <Icon name="offline" size={21} />
      <div>
        <strong>
          Your device is currently offline
        </strong>
        <p>
          Reconnect before submitting tasks,
          running code or starting assessments.
          Unsaved changes may not be submitted.
        </p>
      </div>
    </div>
  );
}
function WorkspaceFooter() {
  return (
    <footer className="cn-student-footer">
      <div>
        <strong>CyberNet Technology</strong>
        <span>
          Student Internship & Learning Portal
        </span>
      </div>
      <div className="cn-student-footer-links">
        <Link
          href="/privacy-policy"
          prefetch={false}
        >
          Privacy Policy
        </Link>
        <Link
          href="/terms-and-conditions"
          prefetch={false}
        >
          Terms
        </Link>
        <Link href="/contact" prefetch={false}>
          Support
        </Link>
      </div>
    </footer>
  );
}
type WorkspaceProfile = {
  plan: (typeof PLAN_CONFIG)[keyof typeof PLAN_CONFIG];
  permissions: Record<string, unknown>;
  completed: boolean;
  assessmentStartsAt: number | null;
  validUntil: number;
  certificateUnlocked: boolean;
  certificatePortalAvailable: boolean;
};
const MODULE_PERMISSIONS: Record<string, string> = {
  "/student/dashboard": "dashboard",
  "/student/progress": "progress",
  "/student/tasks": "tasks",
  "/student/coding": "coding",
  "/student/assessments": "assessments",
  "/student/assessment": "assessments",
  "/student/projects": "projects",
  "/student/mentor": "dashboard",
  "/student/placement": "placement",
  "/student/certificates": "certificates",
};
function moduleAllowed(path: string, access: WorkspaceProfile): boolean {
  const root = Object.keys(MODULE_PERMISSIONS).find(value => isWithin(path, value));
  if (!root) return path === "/student/internships" || (path === "/student/profile" && access.permissions.profile === true);
  if (root === "/student/placement" && !studentPlacementReleased) return true;
  if (root === "/student/certificates") return access.certificatePortalAvailable;
  return access.permissions[MODULE_PERMISSIONS[root]] === true;
}
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function parseWorkspace(value: unknown): WorkspaceProfile | null {
  const result = record(value);
  const data = record(result.data);
  const auth = record(data.authorization);
  const flow = record(data.flow);
  const permissions = record(data.permissions);
  const progress = record(data.progress);
  const training = record(data.training);
  const weekly = record(data.weeklyAssessments);
  const schedule = record(weekly.schedule);
  const certificate = record(data.certificate);
  const code = data.internshipPlanCode;
  const plan = code === "ONE_MONTH" || code === "THREE_MONTHS" || code === "SIX_MONTHS" ? PLAN_CONFIG[code] : null;
  if (result.success !== true || !plan || data.internshipDurationDays !== plan.durationDays || auth.mainAdminApproved !== true || auth.assessmentPassed !== true || auth.paymentVerified !== true || auth.studentOperationsApproved !== true || auth.restricted !== false || flow.dashboardAccessAllowed !== true || flow.reconciliationRequired !== false || permissions.dashboard !== true || (auth.active !== true && auth.completed !== true)) return null;
  const start = typeof data.internshipStartedAt === "string" ? Date.parse(data.internshipStartedAt) : NaN;
  const end = typeof data.internshipEndsAt === "string" ? Date.parse(data.internshipEndsAt) : NaN;
  const serverTime = typeof data.serverTime === "string" ? Date.parse(data.serverTime) : NaN;
  const meta = record(result.meta);
  if (meta.planCode !== plan.code || meta.durationDays !== plan.durationDays || meta.internshipEndsAt !== data.internshipEndsAt || meta.timeZone !== "Asia/Kolkata") return null;
  const sessionEnd = typeof meta.accessExpiresAt === "string" ? Date.parse(meta.accessExpiresAt) : NaN;
  if (![start, end, serverTime, sessionEnd].every(Number.isFinite) || end - start !== plan.durationDays * 86400000 || serverTime < start || serverTime >= end || sessionEnd <= serverTime || auth.active !== true || auth.completed === true || data.dashboardMustChangePassword !== false || !Array.isArray(auth.blockers) || auth.blockers.length !== 0) return null;
  const assessmentStart = typeof schedule.startsAt === "string" ? Date.parse(schedule.startsAt) : NaN;
  const assessmentEnd = typeof schedule.endsAt === "string" ? Date.parse(schedule.endsAt) : NaN;
  const assessmentStartsAt = permissions.assessments === true && record(training.assessments).scheduleVerified === true && Number.isFinite(assessmentStart) && Number.isFinite(assessmentEnd) && assessmentStart >= start && assessmentStart < end && assessmentEnd > assessmentStart && assessmentEnd <= end && assessmentEnd > serverTime && getIndiaWeekday(new Date(assessmentStart)) === "Saturday" ? assessmentStart : null;
  return { plan, permissions, assessmentStartsAt, validUntil: Date.now() + Math.min(end, sessionEnd) - serverTime, completed: auth.completed === true, certificatePortalAvailable: certificate.portalAvailable === true && record(data.capabilities).certificatePortal === true, certificateUnlocked: progress.verified === true && progress.overallProgressPercentage === 100 && progress.completionEligible === true && data.dashboardCertificateUnlocked === true && certificate.unlocked === true && permissions.certificates === true };
}
function StudentWorkspace({
  children,
  pathname,
  access,
}: {
  children: ReactNode;
  pathname: string;
  access: WorkspaceProfile;
}) {
  const [collapsed, setCollapsed] =
    useState(false);
  const [mobileOpenPath, setMobileOpenPath] =
    useState<string | null>(null);
  const mobileOpen = mobileOpenPath === pathname;
  const now = useWorkspaceClock();
  const online = useNetworkStatus();
  const closeMobile = useCallback(() => {
    setMobileOpenPath(null);
  }, []);
  const openMobile = useCallback(() => {
    setCollapsed(false);
    setMobileOpenPath(pathname);
  }, [pathname]);
  const toggleSidebar = useCallback(() => {
    setCollapsed((value) => !value);
  }, []);
  useEffect(() => {
    if (!mobileOpen) {
      return;
    }
    const previousOverflow =
      document.body.style.overflow;
    const previousFocus =
      document.activeElement instanceof
      HTMLElement
        ? document.activeElement
        : null;
    document.body.style.overflow = "hidden";
    const sidebar = document.getElementById(
      "cn-student-sidebar",
    );
    const focusableSelector =
      'a[href], button:not([disabled]), [tabindex="0"]';
    const getFocusable = () =>
      Array.from(
        sidebar?.querySelectorAll<HTMLElement>(
          focusableSelector,
        ) ?? [],
      ).filter(
        (element) =>
          element.getClientRects().length > 0,
      );
    const frame =
      window.requestAnimationFrame(() => {
        getFocusable()[0]?.focus();
      });
    const handleKeyDown = (
      event: KeyboardEvent,
    ) => {
      if (event.key === "Escape") {
        closeMobile();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const focusable = getFocusable();
      const first = focusable[0];
      const last =
        focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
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
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        closeMobile();
      }
    };
    window.addEventListener(
      "keydown",
      handleKeyDown,
    );
    window.addEventListener(
      "resize",
      handleResize,
    );
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow =
        previousOverflow;
      window.removeEventListener(
        "keydown",
        handleKeyDown,
      );
      window.removeEventListener(
        "resize",
        handleResize,
      );
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  }, [mobileOpen, closeMobile]);
  return (
    <div
      className={[
        "cn-student-shell",
        collapsed
          ? "cn-student-shell-collapsed"
          : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <a
        href="#cn-student-main-content"
        className="cn-student-skip-link"
      >
        Skip to main content
      </a>
      {mobileOpen && (
        <button
          type="button"
          className="cn-student-mobile-overlay"
          onClick={closeMobile}
          aria-label="Close navigation overlay"
          tabIndex={-1}
        />
      )}
      <Sidebar
        pathname={pathname}
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onClose={closeMobile}
        onToggle={toggleSidebar}
        access={access}
      />
      <div
        className="cn-student-main-shell"
        inert={mobileOpen}
      >
        <WorkspaceHeader
          pathname={pathname}
          online={online}
          now={now}
          onOpenMenu={openMobile}
          mobileOpen={mobileOpen}
        />
        <main
          id="cn-student-main-content"
          className="cn-student-main"
          tabIndex={-1}
        >
          {online === false && (
            <OfflineNotice />
          )}
          <WorkspaceInformation
            pathname={pathname}
            access={access}
          />
          <div className="cn-student-page-content">
            {access.completed && <p role="status" className="cn-student-completed">Internship completed. Access is subject to verified account permissions.</p>}
            {moduleAllowed(pathname, access) ? children : <section className="cn-student-information" role="status"><div><h2>Module locked</h2><p>{isWithin(pathname, "/student/certificates") ? "Certificates require 100% verified progress and all required approvals." : "This module is not available for your current enrollment."}</p><Link href="/student/dashboard" prefetch={false}>Return to dashboard</Link></div></section>}
          </div>
          <WorkspaceFooter />
        </main>
      </div>
      <style>{STUDENT_LAYOUT_STYLES}</style>
    </div>
  );
}
function WorkspaceAccess({ children, pathname }: { children: ReactNode; pathname: string }) {
  const [state, setState] = useState<{ status: "loading" | "allowed" | "locked" | "error"; profile: WorkspaceProfile | null; reason?: string }>({ status: "loading", profile: null });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let disposed = false;
    let controller: AbortController | null = null;
    async function check() {
      if (disposed || controller) return;
      const requestedAt = performance.now();
      const current = new AbortController();
      controller = current;
      const timeout = window.setTimeout(() => current.abort(), 20000);
      try {
        const response = await fetch("/api/student/dashboard", { redirect: "error", headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store", signal: current.signal });
        if (disposed) return;
        if (response.status === 401 || response.status === 403 || response.status === 409) {
          const failure = record(await response.json().catch(() => null));
          if (!disposed) setState({ status: "locked", profile: null, reason: response.status === 401 ? "SESSION_EXPIRED" : typeof failure.code === "string" ? failure.code : undefined });
          return;
        }
        if (!response.ok) throw new Error("Profile unavailable");
        const profile = parseWorkspace(await response.json());
        if (profile) profile.validUntil = Math.min(profile.validUntil - Math.max(0, performance.now() - requestedAt), Date.now() + 90000);
        if (!disposed) setState(profile && profile.validUntil > Date.now() ? { status: "allowed", profile } : { status: "locked", profile: null });
      } catch {
        if (!disposed) setState({ status: "error", profile: null });
      } finally {
        window.clearTimeout(timeout);
        controller = null;
      }
    }
    const refresh = () => { if (document.visibilityState === "visible") void check(); };
    void check();
    const interval = window.setInterval(refresh, 30000);
    if (pathname !== "/student/payment") window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      controller?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [revision, pathname]);
  const deadline = state.profile?.validUntil;
  useEffect(() => {
    if (deadline === undefined) return;
    const timer = window.setTimeout(() => setState({ status: "locked", profile: null }), Math.min(2147483647, Math.max(0, deadline - Date.now())));
    return () => window.clearTimeout(timer);
  }, [deadline]);
  if (state.status === "allowed" && state.profile) return <StudentWorkspace pathname={pathname} access={state.profile}>{children}</StudentWorkspace>;
  return <main className="cn-student-access" aria-live="polite"><div><Icon name="shield" size={36} /><h1>{state.status === "loading" ? "Checking workspace access" : state.status === "error" ? "Unable to verify access" : "Workspace locked"}</h1><p>{state.status === "loading" ? "Verifying your enrollment and permissions." : state.status === "error" ? "Reconnect and try again." : state.reason === "SESSION_EXPIRED" ? "Your internship session is no longer valid. Sign in using your Intern credentials." : state.reason === "PASSWORD_CHANGE_REQUIRED" ? "Your initial dashboard password must be changed before accessing training. Open your profile or contact support if password change is unavailable." : state.reason === "ENROLLMENT_SYNC_REQUIRED" ? "Your enrollment requires synchronization by Student Operations. Contact support without repeating payment." : "Workspace access requires separate Intern credentials, an active internship, Main Admin approval, a passed assessment, verified payment and Student Admin admission approval. Applicant credentials cannot unlock training. If your password was regenerated or your session ended, sign in again."}</p>{state.status !== "loading" && <><button type="button" onClick={() => { setState({ status: "loading", profile: null }); setRevision(value => value + 1); }}>Check again</button><Link href="/student/internships" prefetch={false}>Internship status</Link><Link href="/student/profile" prefetch={false}>My profile</Link><Link href="/login" prefetch={false}>Sign in again</Link><Link href="/student/certificates" prefetch={false}>Certificate portal</Link></>}</div><style>{STUDENT_LAYOUT_STYLES}</style></main>;
}
type ApplicantAccess = { stage: string; nextPath: string; deadline: number; statusOnly: boolean; canChangePlan: boolean; verified: boolean; recovery: boolean; review: string };
function ApplicantLayout({ children, pathname }: { children: ReactNode; pathname: string }) {
  const router = useRouter();
  const [access, setAccess] = useState<ApplicantAccess | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let disposed = false;
    let controller: AbortController | null = null;
    async function refresh() {
      if (disposed || controller) return;
      const current = new AbortController();
      controller = current;
      const started = performance.now();
      const timeout = window.setTimeout(() => current.abort(), 20000);
      try {
        const response = await fetch("/api/student/profile", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: current.signal, headers: { Accept: "application/json" } });
        const payload = record(await response.json());
        if (!response.ok || payload.success !== true) throw new Error(response.status === 401 ? "Sign in again using your existing credentials." : "Unable to verify your applicant status.");
        const profile = record(payload.profile ?? payload.data);
        const flow = record(profile.flow);
        const auth = record(profile.authorization);
        if (disposed) return;
        if (profile.sessionType === "student-dashboard") {
          if (pathname === "/student/profile" || pathname === "/student/internships" || isWithin(pathname, "/student/certificates")) {
            setAccess({ stage: "intern", nextPath: "/student/dashboard", deadline: 0, statusOnly: false, canChangePlan: false, verified: true, recovery: false, review: "approved" });
            setError("");
            return;
          }
          router.replace("/student/dashboard");
          return;
        }
        if (profile.sessionType !== "student" || auth.mainAdminApproved !== true || profile.emailVerified !== true || flow.dashboardAccessAllowed !== false) throw new Error("Applicant authorization could not be confirmed.");
        const server = Date.parse(String(profile.serverTime ?? ""));
        const expiry = Date.parse(String(flow.applicantCredentialDeadlineAt ?? ""));
        if (!Number.isFinite(server) || !Number.isFinite(expiry)) throw new Error("Credential validity could not be confirmed.");
        const statusOnly = profile.applicantStatusOnly === true;
        const nextPath = String(profile.applicantNextPath ?? "");
        if (!["/assessment", "/student/internships", "/student/payment"].includes(nextPath)) throw new Error("Applicant journey requires synchronization.");
        const deadline = Date.now() + expiry - server - Math.max(0, performance.now() - started);
        setNow(Date.now());
        setAccess({ stage: String(profile.applicantJourneyStage ?? ""), nextPath, deadline, statusOnly, canChangePlan: flow.canChangePlan === true, verified: auth.paymentVerified === true, recovery: flow.paymentRecoveryRequired === true || flow.reconciliationRequired === true, review: String(profile.enrollmentReviewStatus ?? "") });
        setError("");
      } catch (cause) {
        if (!disposed) { setAccess(null); setError(cause instanceof Error ? cause.message : "Unable to verify access."); }
      } finally { window.clearTimeout(timeout); controller = null; }
    }
    void refresh();
    const interval = pathname === "/student/profile" ? window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30000) : undefined;
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => { disposed = true; controller?.abort(); window.clearInterval(interval); window.clearInterval(clock); window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); };
  }, [pathname, revision, router]);
  const expired = !!access && access.stage !== "intern" && !access.statusOnly && now >= access.deadline;
  const permitted = !!access && !expired && (access.stage === "intern" || pathname === "/student/profile" || pathname === access.nextPath || (pathname === "/student/internships" && access.canChangePlan && !access.statusOnly));
  useEffect(() => {
    if (access && !expired && !permitted && access.stage !== "intern") router.replace(access.nextPath);
  }, [access, expired, permitted, router]);
  if (access?.stage === "intern") return <>{children}</>;
  if (!expired && !error && (!access || !permitted)) return <EnrollmentSkeleton/>;
  if (!access || expired || !permitted) return <main className="cn-student-access"><div role="status"><Icon name="shield" size={36}/><h1>{expired ? "Applicant credentials expired" : "Access verification required"}</h1><p>{expired ? "Your original 72-hour window has ended. Contact Main Admin. If payment was already made, do not pay again." : error || "Please sign in again."}</p><button type="button" onClick={() => { setAccess(null); setError(""); setRevision(value => value + 1); }}>Check again</button><Link href="/login" prefetch={false}>Sign in</Link><Link href="/contact" prefetch={false}>Support</Link></div><style>{STUDENT_LAYOUT_STYLES}</style></main>;
  const seconds = Math.max(0, Math.ceil((access.deadline - now) / 1000));
  const countdown = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
  if (pathname === "/student/internships" || pathname === "/student/payment") {
    return <div className="min-h-dvh bg-slate-50"><EnrollmentHeader time={countdown}/>{children}</div>;
  }
  return <div className="cn-student-applicant"><header className="cn-student-applicant-header"><strong>CyberNet Technology · Applicant Portal</strong><nav aria-label="Applicant navigation"><Link href={access.nextPath} prefetch={false}>Continue application</Link><Link href="/student/profile" prefetch={false}>Profile</Link>{access.canChangePlan && !access.statusOnly && <Link href="/student/internships" prefetch={false}>Internship plans</Link>}<Link href="/contact" prefetch={false}>Support</Link></nav></header><section className="cn-student-applicant-status"><Icon name="shield" size={22}/><div><strong>{access.recovery ? "Payment reconciliation required" : access.verified ? "Payment verified · Student Admin review" : "Main Admin approved · Applicant access"}</strong><p>{access.statusOnly ? "Do not repeat payment. Dashboard access requires separate Intern credentials after approval." : "Original credential validity: " + countdown + " remaining. Login, checkout cancellation and plan changes do not reset this deadline."}</p></div></section>{children}<style>{STUDENT_LAYOUT_STYLES}</style></div>;
}
export default function StudentLayout({ children }: { children: ReactNode }) {
  const currentPathname = usePathname();
  const pathname = useMemo(() => normalizePathname(currentPathname || "/student"), [currentPathname]);
  if (isWithin(pathname, "/student/certificates")) return <>{children}</>;
  if (isWorkspaceRoute(pathname)) return <WorkspaceAccess key={pathname} pathname={pathname}>{children}</WorkspaceAccess>;
  return <ApplicantLayout key={pathname} pathname={pathname}>{children}</ApplicantLayout>;
}
const STUDENT_LAYOUT_STYLES = `
.cn-student-applicant { min-height: 100dvh; background: #f5f7fb; }
.cn-student-applicant-header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:16px; padding:18px 24px; background:white; color:#101828; border-bottom:1px solid #e4e9f1; }
.cn-student-applicant-header nav { display:flex; flex-wrap:wrap; gap:16px; }
.cn-student-applicant-header a { color:#155eef; font-size:13px; font-weight:600; }
.cn-student-applicant-status { display:flex; gap:12px; align-items:center; margin:16px auto; max-width:1100px; padding:16px; background:white; border:1px solid #dce8ff; border-radius:12px; color:#155eef; }
.cn-student-applicant-status p { margin:5px 0 0; color:#475467; font-size:13px; }
.cn-student-access { min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: #f5f7fb; color: #101828; }
.cn-student-access > div { max-width: 520px; width: 100%; background: white; border: 1px solid #e4e9f1; border-radius: 20px; padding: 32px; box-shadow: 0 12px 40px #1018280a; }
.cn-student-access p { color: #667085; line-height: 1.6; }
.cn-student-access button, .cn-student-access a { display: inline-block; margin: 8px 12px 0 0; padding: 10px 14px; border-radius: 8px; border: 1px solid #dce8ff; color: #155eef; background: #edf3ff; cursor: pointer; text-decoration: none; }
.cn-student-completed { padding: 12px 16px; border: 1px solid #dce8ff; border-radius: 10px; background: #edf3ff; color: #344054; }
.cn-student-shell {
  --cn-sidebar-width: 268px;
  --cn-header-height: 76px;
  --cn-primary: #155eef;
  --cn-primary-dark: #124bc2;
  --cn-text: #101828;
  --cn-muted: #667085;
  --cn-border: #e4e9f1;
  --cn-background: #f5f7fb;
  --cn-white: #ffffff;
  min-height: 100dvh;
  background: var(--cn-background);
  color: var(--cn-text);
  isolation: isolate;
}
.cn-student-shell,
.cn-student-shell * {
  box-sizing: border-box;
}
.cn-student-shell-collapsed {
  --cn-sidebar-width: 84px;
}
.cn-student-shell button {
  font: inherit;
}
.cn-student-shell a {
  text-decoration: none;
}
.cn-student-shell button:focus-visible,
.cn-student-shell a:focus-visible {
  outline: 3px solid #93b4ff;
  outline-offset: 3px;
}
.cn-student-sidebar {
  position: fixed;
  inset: 0 auto 0 0;
  z-index: 60;
  width: var(--cn-sidebar-width);
  display: flex;
  flex-direction: column;
  background: var(--cn-white);
  border-right: 1px solid var(--cn-border);
  transition: width 180ms ease;
}
.cn-student-sidebar-header {
  min-height: var(--cn-header-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px;
  gap: 10px;
  flex-shrink: 0;
}
.cn-student-brand {
  display: flex;
  align-items: center;
  gap: 11px;
  color: var(--cn-text);
  min-width: 0;
}
.cn-student-brand-icon {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 13px;
  background: linear-gradient(
    145deg,
    #246bff,
    #1144ce
  );
  color: #ffffff;
  flex-shrink: 0;
  box-shadow: 0 6px 15px #155eef24;
}
.cn-student-brand-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 4px;
}
.cn-student-brand-copy strong {
  font-size: 20px;
  font-weight: 800;
  letter-spacing: -0.7px;
  line-height: 1;
}
.cn-student-brand-copy small {
  font-size: 8px;
  letter-spacing: 1.5px;
  font-weight: 800;
  color: var(--cn-primary);
  white-space: nowrap;
}
.cn-student-icon-button {
  display: inline-grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: 9px;
  color: #667085;
  background: transparent;
  cursor: pointer;
  flex-shrink: 0;
}
.cn-student-icon-button:hover {
  background: #eef3fb;
  color: var(--cn-primary);
}
.cn-student-workspace-card {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 8px 13px 18px;
  padding: 13px 11px;
  background: #f7f9fd;
  border: 1px solid #e3eaf5;
  border-radius: 13px;
  flex-shrink: 0;
}
.cn-student-workspace-symbol {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  color: #155eef;
  background: #eaf1ff;
  border-radius: 10px;
  flex-shrink: 0;
}
.cn-student-workspace-card strong {
  display: block;
  font-size: 11px;
  font-weight: 700;
}
.cn-student-workspace-card small {
  display: block;
  font-size: 9px;
  color: var(--cn-muted);
  margin-top: 5px;
}
.cn-student-navigation {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 12px 20px;
  scrollbar-width: thin;
  scrollbar-color: #d5deed transparent;
}
.cn-student-nav-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 22px;
}
.cn-student-nav-heading {
  padding: 10px 10px 7px;
  color: #8492a8;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 1px;
  text-transform: uppercase;
}
.cn-student-nav-item {
  min-height: 43px;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 9px;
  color: #344054;
  font-size: 12px;
  font-weight: 600;
  transition:
    background 150ms ease,
    color 150ms ease,
    border-color 150ms ease;
}
.cn-student-nav-item:not(
  .cn-student-nav-disabled
):hover {
  background: #f3f6fc;
  color: var(--cn-primary);
}
.cn-student-nav-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.cn-student-nav-label {
  flex: 1;
  min-width: 0;
  line-height: 1.4;
}
.cn-student-nav-active {
  color: #155eef;
  background: #edf3ff;
  border-color: #dce8ff;
  font-weight: 750;
}
.cn-student-active-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--cn-primary);
  flex-shrink: 0;
}
.cn-student-nav-disabled {
  color: #98a2b3;
  cursor: not-allowed;
}
.cn-student-coming-soon {
  display: inline-flex;
  align-items: center;
  color: #98a2b3;
}
.cn-student-nav-collapsed {
  justify-content: center;
  padding: 12px;
}
.cn-student-sidebar-collapsed
.cn-student-sidebar-header {
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  padding: 14px 8px;
}
.cn-student-sidebar-collapsed
.cn-student-navigation {
  padding-inline: 12px;
}
.cn-student-sidebar-collapsed
.cn-student-nav-group {
  padding-bottom: 12px;
  border-bottom: 1px solid var(--cn-border);
  margin-bottom: 12px;
}
.cn-student-sidebar-footer {
  padding: 12px;
  border-top: 1px solid var(--cn-border);
  flex-shrink: 0;
  background: #ffffff;
  max-height: 45dvh;
  overflow-y: auto;
}
.cn-student-plan-reference {
  border: 1px solid #e4e9f1;
  border-radius: 11px;
  overflow: hidden;
  margin-bottom: 12px;
  background: #f8faff;
}
.cn-student-plan-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 10px;
  background: transparent;
  border: 0;
  text-align: left;
  color: #344054;
  cursor: pointer;
}
.cn-student-plan-toggle > span:nth-child(2) {
  flex: 1;
}
.cn-student-plan-icon {
  display: grid;
  place-items: center;
  width: 29px;
  height: 29px;
  background: #eaf0ff;
  color: #155eef;
  border-radius: 8px;
}
.cn-student-plan-toggle strong {
  display: block;
  font-size: 11px;
  font-weight: 700;
}
.cn-student-plan-toggle small {
  display: block;
  color: #667085;
  font-size: 10px;
  margin-top: 3px;
}
.cn-student-chevron-expanded {
  transform: rotate(90deg);
}
.cn-student-plan-list {
  padding: 0 10px 10px;
}
.cn-student-plan-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 10px 2px;
  border-top: 1px solid #e4e9f1;
}
.cn-student-plan-row strong {
  font-size: 11px;
  color: #344054;
}
.cn-student-plan-row small {
  display: block;
  margin-top: 4px;
  font-size: 10px;
  color: #667085;
}
.cn-student-plan-list p {
  color: #667085;
  font-size: 10px;
  line-height: 1.6;
  margin: 8px 0 0;
}
.cn-student-support-link {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #475467;
  padding: 11px;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 650;
}
.cn-student-support-link:hover {
  background: #f1f5fb;
  color: #155eef;
}
.cn-student-support-link span {
  flex: 1;
}
.cn-student-sidebar-collapsed
.cn-student-support-link {
  justify-content: center;
}
.cn-student-sidebar-copyright {
  padding: 12px 10px 3px;
  color: #98a2b3;
  font-size: 10px;
}
.cn-student-main-shell {
  min-width: 0;
  min-height: 100dvh;
  margin-left: var(--cn-sidebar-width);
  transition: margin-left 180ms ease;
}
.cn-student-header {
  position: sticky;
  top: 0;
  z-index: 40;
  min-height: var(--cn-header-height);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  padding: 13px 28px;
  background: #ffffff;
  border-bottom: 1px solid var(--cn-border);
}
.cn-student-header-left,
.cn-student-header-right {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}
.cn-student-header-title {
  min-width: 0;
}
.cn-student-header-title h1 {
  margin: 5px 0 0;
  font-size: 19px;
  font-weight: 750;
  line-height: 1.3;
  letter-spacing: -0.5px;
}
.cn-student-breadcrumb {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #8492a8;
  font-size: 10px;
  font-weight: 650;
}
.cn-student-breadcrumb span:last-child {
  color: #155eef;
}
.cn-student-network-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 11px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
  white-space: nowrap;
}
.cn-student-network-online {
  background: #ecfdf3;
  color: #067647;
  border: 1px solid #abefc6;
}
.cn-student-network-offline {
  background: #fff7ed;
  color: #b45309;
  border: 1px solid #fed7aa;
}
.cn-student-header-clock {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #667085;
  font-size: 11px;
  white-space: nowrap;
}
.cn-student-account-link {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 16px;
  border-left: 1px solid var(--cn-border);
  color: var(--cn-text);
}
.cn-student-avatar {
  width: 39px;
  height: 39px;
  display: grid;
  place-items: center;
  background: #155eef;
  color: #ffffff;
  border-radius: 50%;
  flex-shrink: 0;
}
.cn-student-account-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cn-student-account-copy strong {
  font-size: 12px;
  font-weight: 700;
}
.cn-student-account-copy small {
  color: #667085;
  font-size: 10px;
  white-space: nowrap;
}
.cn-student-main {
  width: 100%;
  max-width: 1920px;
  margin-inline: auto;
  padding: 24px 28px;
  min-width: 0;
  outline: none;
}
.cn-student-information {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  background: #ffffff;
  border: 1px solid var(--cn-border);
  border-radius: 13px;
  padding: 15px 18px;
  margin-bottom: 24px;
}
.cn-student-information-copy {
  display: flex;
  align-items: center;
  gap: 12px;
}
.cn-student-information-icon {
  display: grid;
  place-items: center;
  width: 39px;
  height: 39px;
  border-radius: 10px;
  background: #edf3ff;
  color: #155eef;
  flex-shrink: 0;
}
.cn-student-information-copy strong {
  display: block;
  color: #344054;
  font-size: 12px;
  font-weight: 700;
}
.cn-student-information-copy p {
  margin: 5px 0 0;
  font-size: 11px;
  color: #667085;
  line-height: 1.6;
}
.cn-student-assessment-date {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 18px;
  border-left: 1px solid var(--cn-border);
  color: #155eef;
  flex-shrink: 0;
}
.cn-student-assessment-date small {
  display: block;
  font-size: 10px;
  color: #667085;
}
.cn-student-assessment-date strong {
  display: block;
  margin-top: 5px;
  font-size: 12px;
  color: #344054;
}
.cn-student-page-content {
  min-width: 0;
  min-height: 60dvh;
}
.cn-student-offline-notice {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 18px;
  padding: 16px;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 12px;
  color: #9a3412;
}
.cn-student-offline-notice svg {
  flex-shrink: 0;
}
.cn-student-offline-notice strong {
  font-size: 13px;
  font-weight: 700;
}
.cn-student-offline-notice p {
  font-size: 12px;
  line-height: 1.6;
  margin: 5px 0 0;
}
.cn-student-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  border-top: 1px solid var(--cn-border);
  margin-top: 30px;
  padding: 20px 0 5px;
  color: #667085;
}
.cn-student-footer strong {
  display: block;
  color: #475467;
  font-size: 11px;
  font-weight: 700;
}
.cn-student-footer span {
  display: block;
  font-size: 10px;
  margin-top: 5px;
}
.cn-student-footer-links {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 15px;
}
.cn-student-footer-links a {
  color: #667085;
  font-size: 11px;
}
.cn-student-footer-links a:hover {
  color: #155eef;
}
.cn-student-mobile-menu,
.cn-student-mobile-close,
.cn-student-mobile-overlay {
  display: none;
}
.cn-student-skip-link {
  position: fixed;
  top: -100px;
  left: 16px;
  z-index: 100;
  padding: 12px 18px;
  border-radius: 8px;
  background: #155eef;
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
}
.cn-student-skip-link:focus {
  top: 16px;
}
@media (max-width: 1280px) {
  .cn-student-header-clock {
    display: none;
  }
  .cn-student-header {
    padding-inline: 22px;
  }
  .cn-student-main {
    padding-inline: 22px;
  }
}
@media (max-width: 1023px) {
  .cn-student-sidebar,
  .cn-student-sidebar-collapsed {
    width: min(290px, 86vw);
    transform: translateX(-100%);
    visibility: hidden;
    transition:
      transform 200ms ease,
      visibility 200ms ease;
  }
  .cn-student-sidebar-mobile-open {
    transform: translateX(0);
    visibility: visible;
  }
  .cn-student-main-shell {
    margin-left: 0;
  }
  .cn-student-mobile-menu,
  .cn-student-mobile-close {
    display: inline-grid;
  }
  .cn-student-collapse-button {
    display: none;
  }
  .cn-student-mobile-overlay {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 55;
    border: 0;
    background: rgba(15, 23, 42, 0.55);
    cursor: pointer;
  }
  .cn-student-header {
    min-height: 68px;
    padding: 12px 18px;
  }
  .cn-student-main {
    padding: 20px 18px;
  }
  .cn-student-header-left,
  .cn-student-header-right {
    gap: 10px;
  }
}
@media (max-width: 640px) {
  .cn-student-header {
    padding: 10px 12px;
    gap: 8px;
  }
  .cn-student-header-title h1 {
    font-size: 15px;
  }
  .cn-student-breadcrumb {
    font-size: 9px;
    gap: 4px;
  }
  .cn-student-breadcrumb span:first-child {
    display: none;
  }
  .cn-student-breadcrumb svg {
    display: none;
  }
  .cn-student-account-copy {
    display: none;
  }
  .cn-student-account-link {
    padding-left: 8px;
  }
  .cn-student-avatar {
    width: 33px;
    height: 33px;
  }
  .cn-student-network-status {
    padding: 6px 8px;
    font-size: 10px;
  }
  .cn-student-main {
    padding: 15px 12px;
  }
  .cn-student-information {
    flex-direction: column;
    align-items: stretch;
    padding: 14px;
    gap: 14px;
    margin-bottom: 18px;
  }
  .cn-student-assessment-date {
    padding: 12px 0 0;
    border-left: 0;
    border-top: 1px solid var(--cn-border);
  }
  .cn-student-footer {
    flex-direction: column;
    align-items: flex-start;
    gap: 15px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .cn-student-shell *,
  .cn-student-shell *::before,
  .cn-student-shell *::after {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}
`;
