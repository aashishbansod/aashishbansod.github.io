"use client";

import dynamic from "next/dynamic";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  BarChart3,
  BriefcaseBusiness,
  ClipboardCheck,
  CreditCard,
  Database,
  FileCheck2,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
  AlertTriangle,
  Clock3,
  Server,
  CircleDollarSign,
  GraduationCap,
  Award,
  CalendarClock,
  ChevronDown,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";

const ApplicationsModule = dynamic(() => import("../applications/page"), { ssr: false });
const StudentsModule = dynamic(() => import("../students/page"), { ssr: false });
const InternshipsModule = dynamic(() => import("../internships/page"), { ssr: false });
const AssessmentsModule = dynamic(() => import("../assessments/page"), { ssr: false });
const PaymentsModule = dynamic(() => import("../payments/page"), { ssr: false });
const CertificatesModule = dynamic(() => import("../certificates/page"), { ssr: false });
const QuestionsModule = dynamic(() => import("../questions/page"), { ssr: false });
const AnalyticsModule = dynamic(() => import("../analytics/page"), { ssr: false });
const StudentAdminModule = dynamic(() => import("../student-admin/page"), { ssr: false });
const SettingsModule = dynamic(() => import("../settings/page"), { ssr: false });

const DASHBOARD_API = "/api/admin/dashboard";
const LOGOUT_API = "/api/auth/logout";
const REFRESH_MS = 30_000;
const SNAPSHOT_MAX_AGE_MS = 90_000;
const LOGIN_URL = "/login";

type ModuleKey =
  | "dashboard"
  | "applications"
  | "students"
  | "internships"
  | "assessments"
  | "payments"
  | "certificates"
  | "questions"
  | "analytics"
  | "settings"
  | "student-admin";

type Admin = {
  fullName?: string;
  email?: string;
  role?: string;
  designation?: string;
  capabilities?: { manageStudentAdmins: boolean };
};

type DatabaseUsage = {
  connected: boolean;
  metricsAvailable?: boolean;
  databaseName: string;
  dataSizeBytes: number;
  storageSizeBytes: number;
  indexSizeBytes: number;
  totalSizeBytes: number;
  collections: number;
  objects: number;
  refreshedAt: string;
};

type Stats = {
  students: number;
  applications: number;
  assessments: number;
  internships: number;
  pendingApplications: number;
  assessmentPending: number;
  payments: number;
  paymentPending: number;
  paymentPaid: number;
  paymentFailed: number;
  paymentApprovalPending: number;
  activeStudents: number;
  expiredStudents: number;
  recentlyActiveStudents: number;
  expiringWithin3Days: number;
  certificates: number;
  revenue: number;
  activeInternships: number;
};

type PlanRow = { retryAvailable: number; checkoutCancelled: number; checkoutExpired: number; reconciliationRequired: number; code: string; name: string; durationMonths: number; durationDays: number; amount: number; selected: number; paymentPending: number; verifiedPaid: number; operationsPending: number; dashboardActive: number; completed: number };
type PlanFlow = { retryAvailable: number; checkoutCancelled: number; checkoutExpired: number; reconciliationRequired: number; selectionOpen: number; selectionExpired: number; selected: number; paymentPending: number; verifiedPaid: number; operationsPending: number; dashboardActive: number; completed: number; paidWithoutVerifiedPlan: number; plans: PlanRow[] };

function parsePlanFlow(value: unknown): PlanFlow {
  if (!value || typeof value !== "object") throw new Error("Plan metrics unavailable.");
  const raw = value as Record<string, unknown>;
  const count = (v: unknown): number => {
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new Error("Invalid plan metrics.");
    return v;
  };
  if (!Array.isArray(raw.plans) || raw.plans.length !== 3) throw new Error("Invalid plan catalog.");
  const plans = raw.plans.map((entry: unknown): PlanRow => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid plan record.");
    const row = entry as Record<string, unknown>;
    if (typeof row.code !== "string" || typeof row.name !== "string") throw new Error("Invalid plan identity.");
    return { retryAvailable: count(row.retryAvailable), checkoutCancelled: count(row.checkoutCancelled), checkoutExpired: count(row.checkoutExpired), reconciliationRequired: count(row.reconciliationRequired), code: row.code, name: row.name, durationMonths: count(row.durationMonths), durationDays: count(row.durationDays), amount: count(row.amount), selected: count(row.selected), paymentPending: count(row.paymentPending), verifiedPaid: count(row.verifiedPaid), operationsPending: count(row.operationsPending), dashboardActive: count(row.dashboardActive), completed: count(row.completed) };
  });
  if (new Set(plans.map(p => p.code)).size !== 3 || new Set(plans.map(p => p.durationMonths)).size !== 3 || !plans.every(p => [[1,30,499],[3,90,999],[6,180,1699]].some(([m,d,a]) => p.durationMonths === m && p.durationDays === d && p.amount === a))) throw new Error("Plan catalog mismatch.");
  return { retryAvailable: count(raw.retryAvailable), checkoutCancelled: count(raw.checkoutCancelled), checkoutExpired: count(raw.checkoutExpired), reconciliationRequired: count(raw.reconciliationRequired), selectionOpen: count(raw.selectionOpen), selectionExpired: count(raw.selectionExpired), selected: count(raw.selected), paymentPending: count(raw.paymentPending), verifiedPaid: count(raw.verifiedPaid), operationsPending: count(raw.operationsPending), dashboardActive: count(raw.dashboardActive), completed: count(raw.completed), paidWithoutVerifiedPlan: count(raw.paidWithoutVerifiedPlan), plans };
}

type ApiResponse = {
  success?: boolean;
  message?: string;
  admin?: Admin;
  stats?: Partial<Stats>;
  database?: Partial<DatabaseUsage>;
  planFlow?: unknown;
  capabilities?: { manageStudentAdmins: boolean };
  meta?: { authenticated?: boolean; generatedAt?: string; paymentMetricsBasis?: string; retryMetricsBasis?: string };
};

type NavItem = {
  key: ModuleKey;
  label: string;
  icon: typeof LayoutDashboard;
};

const NAV: NavItem[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { key: "applications", label: "Applications", icon: FileCheck2 },
  { key: "students", label: "Students", icon: Users },
  { key: "internships", label: "Internships", icon: BriefcaseBusiness },
  { key: "assessments", label: "Assessments", icon: ClipboardCheck },
  { key: "payments", label: "Payments", icon: CreditCard },
  { key: "certificates", label: "Certificates", icon: Award },
  { key: "questions", label: "Questions", icon: GraduationCap },
  { key: "analytics", label: "Analytics", icon: BarChart3 },
  { key: "student-admin", label: "Student Admin Access", icon: ShieldCheck },
  { key: "settings", label: "Settings", icon: Settings },
];

const MODULES: Record<Exclude<ModuleKey, "dashboard">, ComponentType> = {
  applications: ApplicationsModule,
  students: StudentsModule,
  internships: InternshipsModule,
  assessments: AssessmentsModule,
  payments: PaymentsModule,
  certificates: CertificatesModule,
  questions: QuestionsModule,
  analytics: AnalyticsModule,
  settings: SettingsModule,
  "student-admin": StudentAdminModule,
};

const EMPTY_STATS: Stats = {
  students: 0,
  applications: 0,
  assessments: 0,
  internships: 0,
  pendingApplications: 0,
  assessmentPending: 0,
  payments: 0,
  paymentPending: 0,
  paymentPaid: 0,
  paymentFailed: 0,
  paymentApprovalPending: 0,
  activeStudents: 0,
  expiredStudents: 0,
  recentlyActiveStudents: 0,
  expiringWithin3Days: 0,
  certificates: 0,
  revenue: 0,
  activeInternships: 0,
};

const EMPTY_DB: DatabaseUsage = {
  connected: false,
  databaseName: "",
  dataSizeBytes: 0,
  storageSizeBytes: 0,
  indexSizeBytes: 0,
  totalSizeBytes: 0,
  collections: 0,
  objects: 0,
  refreshedAt: "",
};

function safeNumber(value: unknown): number {
  const number = typeof value === "number" ? value : 0;
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function formatNumber(value: unknown): string {
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(safeNumber(value));
}

function formatMoney(value: unknown): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(safeNumber(value));
}

function formatBytes(value: unknown): string {
  const bytes = safeNumber(value);
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(2)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  if (bytes < 1024 ** 4) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "CN";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function safeDateLabel(value: string): string {
  if (!value) return "Not synchronized yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";
  return date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function MetricCard({
  label,
  value,
  detail,
  icon: Icon,
  onClick,
  accent = "blue",
}: {
  label: string;
  value: number;
  detail: string;
  icon: typeof Users;
  onClick: () => void;
  accent?: "blue" | "violet" | "cyan" | "amber";
}) {
  const accents = {
    blue: "bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white",
    violet: "bg-violet-50 text-violet-600 group-hover:bg-violet-600 group-hover:text-white",
    cyan: "bg-cyan-50 text-cyan-700 group-hover:bg-cyan-600 group-hover:text-white",
    amber: "bg-amber-50 text-amber-700 group-hover:bg-amber-500 group-hover:text-white",
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className="group min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 text-left shadow-[0_2px_8px_rgba(15,23,42,0.035)] transition duration-200 hover:-translate-y-1 hover:border-blue-200 hover:shadow-[0_14px_35px_rgba(15,23,42,0.08)] focus:outline-none focus:ring-4 focus:ring-blue-100"
    >
      <div className="flex items-center justify-between gap-3">
        <span className={`flex h-11 w-11 items-center justify-center rounded-2xl transition ${accents[accent]}`}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <ArrowRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-1 group-hover:text-blue-600" />
      </div>
      <p className="mt-5 text-sm font-semibold text-slate-500">{label}</p>
      <p className="mt-1 text-[30px] font-black tracking-tight text-slate-950 tabular-nums">
        {formatNumber(value)}
      </p>
      <p className="mt-1 text-xs font-medium text-slate-400">{detail}</p>
    </button>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/90 p-3">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">{label}</p>
      <p className="mt-1 break-words text-sm font-extrabold leading-5 text-slate-900" title={value}>
        {value}
      </p>
    </div>
  );
}

function QueueItem({
  label,
  value,
  description,
  icon: Icon,
  onClick,
  tone = "blue",
}: {
  label: string;
  value: number;
  description: string;
  icon: typeof ClipboardCheck;
  onClick: () => void;
  tone?: "blue" | "amber" | "violet" | "rose";
}) {
  const tones = {
    blue: "bg-blue-50 text-blue-600",
    amber: "bg-amber-50 text-amber-700",
    violet: "bg-violet-50 text-violet-600",
    rose: "bg-rose-50 text-rose-600",
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-100 bg-white p-3.5 text-left transition hover:border-blue-200 hover:bg-blue-50/50 focus:outline-none focus:ring-4 focus:ring-blue-100"
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tones[tone]}`}>
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-slate-800">{label}</span>
        <span className="mt-0.5 block truncate text-xs text-slate-500">{description}</span>
      </span>
      <span className="text-lg font-black tabular-nums text-slate-950">{formatNumber(value)}</span>
      <ArrowRight className="h-4 w-4 shrink-0 text-slate-300" />
    </button>
  );
}

export default function AdminDashboardPage() {
  const [activeModule, setActiveModule] = useState<ModuleKey>("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState("");
  const [admin, setAdmin] = useState<Admin>({});
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [database, setDatabase] = useState<DatabaseUsage>(EMPTY_DB);
  const [planFlow, setPlanFlow] = useState<PlanFlow | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [lastUpdated, setLastUpdated] = useState("");
  const [clock, setClock] = useState(() => new Date());
  const logoutLock = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const requestSequence = useRef(0);
  const searchRef = useRef<HTMLInputElement | null>(null);


  const openModule = useCallback((module: ModuleKey) => {
    if (module === "student-admin" && admin.capabilities?.manageStudentAdmins !== true) return;
    setActiveModule(module);
    setSidebarOpen(false);
    setSearch("");
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [admin.capabilities?.manageStudentAdmins]);

  const loadDashboard = useCallback(async (initial = false) => {
    if (logoutLock.current) return;
    if (abortRef.current && !abortRef.current.signal.aborted) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const sequence = ++requestSequence.current;

    if (initial) setLoading(true);
    else setRefreshing(true);
    const timeout = window.setTimeout(() => controller.abort(), 25000);

    try {
      const response = await fetch(DASHBOARD_API, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });

      const data = (await response.json().catch(() => null)) as ApiResponse | null;

      if (sequence !== requestSequence.current || controller.signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        setAuthorized(false);
        setAdmin({});
        setPlanFlow(null);
        setStats(EMPTY_STATS);
        setDatabase(EMPTY_DB);
        window.location.replace(LOGIN_URL);
        return;
      }

      if (!response.ok || data?.success !== true) {
        throw new Error(data?.message || `Dashboard request failed (${response.status}).`);
      }

      if (!data || typeof data !== "object") {
        throw new Error("Dashboard API returned an invalid response.");
      }

      if (sequence !== requestSequence.current || controller.signal.aborted) return;

      if (data.meta?.authenticated !== true || !data.admin || typeof data.admin.role !== "string" || !data.stats || !data.database) throw new Error("Invalid dashboard response.");
      if (data.meta.paymentMetricsBasis !== "stored-ledger-evidence" || data.meta.retryMetricsBasis !== "student-snapshot" || typeof data.meta.generatedAt !== "string" || !Number.isFinite(Date.parse(data.meta.generatedAt))) throw new Error("Invalid dashboard metrics contract.");
      const generatedAt = Date.parse(data.meta.generatedAt);
      if (generatedAt > Date.now() + 30_000 || Date.now() - generatedAt > SNAPSHOT_MAX_AGE_MS) throw new Error("Dashboard snapshot expired.");
      const flow = parsePlanFlow(data.planFlow);
      if (typeof data.database.connected !== "boolean" || typeof data.database.metricsAvailable !== "boolean" || typeof data.database.databaseName !== "string" || typeof data.database.refreshedAt !== "string" || !Number.isFinite(Date.parse(data.database.refreshedAt))) throw new Error("Invalid database metrics.");
      for (const key of ["dataSizeBytes", "storageSizeBytes", "indexSizeBytes", "totalSizeBytes", "collections", "objects"] as const) {
        const value = data.database[key];
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("Invalid database statistics.");
      }
      for (const key of Object.keys(EMPTY_STATS) as (keyof Stats)[]) {
        const value = data.stats[key];
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (key !== "revenue" && !Number.isSafeInteger(value))) throw new Error("Invalid dashboard statistics.");
      }
      const role = data.admin.role;
      if (!["super_admin", "admin", "hr"].includes(role.trim().toLowerCase().replace(/[\s-]+/g, "_"))) throw new Error("Invalid admin role.");
      const manageStudentAdmins = role === "Super Admin" && data.capabilities?.manageStudentAdmins === true && data.admin.capabilities?.manageStudentAdmins === true;
      setAdmin({ fullName: typeof data.admin.fullName === "string" ? data.admin.fullName.slice(0, 160) : undefined, email: typeof data.admin.email === "string" ? data.admin.email : undefined, role, designation: typeof data.admin.designation === "string" ? data.admin.designation : undefined, capabilities: { manageStudentAdmins } });
      if (!manageStudentAdmins) setActiveModule(current => current === "student-admin" ? "dashboard" : current);
      setPlanFlow(flow);
      setAuthorized(true);
      if (data.stats && typeof data.stats === "object") {
        setStats((current) => {
          const next = { ...current };
          (Object.keys(EMPTY_STATS) as (keyof Stats)[]).forEach((key) => {
            const value = data.stats?.[key];
            if (value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0) {
              next[key] = Number(value);
            }
          });
          return next;
        });
      }

      if (data.database && typeof data.database === "object") {
        setDatabase((current) => ({
          ...current,
          ...data.database,
          connected: Boolean(data.database?.connected),
          databaseName: typeof data.database?.databaseName === "string" ? data.database.databaseName : current.databaseName,
        }));
        setOnline(Boolean(data.database.connected));
      } else {
        setOnline(false);
      }

      setLastUpdated(data.meta.generatedAt);
      setClock(new Date());
      setError("");
    } catch {
      if (controller.signal.aborted && abortRef.current !== controller) return;
      if (sequence !== requestSequence.current) return;
      setAuthorized(false);
      setStats(EMPTY_STATS);
      setPlanFlow(null);
      setLastUpdated("");
      setDatabase(EMPTY_DB);
      setOnline(false);
      setAdmin(current => ({ ...current, capabilities: { manageStudentAdmins: false } }));
      setActiveModule(current => current === "student-admin" ? "dashboard" : current);
      setError(controller.signal.aborted ? "Dashboard request timed out. Workspace access paused. Please retry." : "Dashboard synchronization failed. Workspace access paused. Please retry.");
    } finally {
      window.clearTimeout(timeout);
      if (abortRef.current === controller) abortRef.current = null;
      if (sequence === requestSequence.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const invalidateRequests = useCallback(() => {
    requestSequence.current++;
  }, []);

  useEffect(() => {
    const initialLoadTimer = window.setTimeout(() => void loadDashboard(true), 0);
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadDashboard(false);
    }, REFRESH_MS);
    const clockTimer = window.setInterval(() => setClock(new Date()), 1_000);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") void loadDashboard(false);
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    window.addEventListener("pageshow", handleVisibility);

    return () => {
      window.clearTimeout(initialLoadTimer);
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
      window.removeEventListener("pageshow", handleVisibility);
      invalidateRequests();
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [invalidateRequests, loadDashboard]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSearch("");
        setSidebarOpen(false);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const logout = useCallback(async () => {
    if (logoutLock.current) return;
    logoutLock.current = true;
    setLoggingOut(true);
    try {
      const response = await fetch(LOGOUT_API, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "admin" }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok && response.status !== 401) throw new Error("Logout failed");
      invalidateRequests();
      abortRef.current?.abort();
      setAuthorized(false);
      window.location.replace(LOGIN_URL);
    } catch {
      setError("Sign out failed. Please retry.");
      logoutLock.current = false;
      setLoggingOut(false);
    }
  }, [invalidateRequests]);

  const visibleNav = useMemo(() => NAV.filter(item => item.key !== "student-admin" || admin.capabilities?.manageStudentAdmins === true), [admin.capabilities?.manageStudentAdmins]);

  const searchResults = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [];
    return visibleNav.filter((item) => item.label.toLowerCase().includes(query));
  }, [search, visibleNav]);

  const adminName = admin.fullName?.trim() || "CyberNet Admin";
  const adminRole = admin.role || admin.designation || "Administrator";
  const ActiveModule = activeModule === "dashboard" || loggingOut || (activeModule === "student-admin" && admin.capabilities?.manageStudentAdmins !== true) ? null : MODULES[activeModule];
  const activeRate = stats.students > 0
    ? Math.min(100, Math.round((stats.activeStudents / stats.students) * 100))
    : 0;
  const hasPendingWork =
    stats.pendingApplications +
    stats.assessmentPending +
    stats.paymentApprovalPending +
    stats.expiringWithin3Days + (planFlow?.operationsPending ?? 0) + (planFlow?.paidWithoutVerifiedPlan ?? 0) + (planFlow?.reconciliationRequired ?? 0) > 0;

  const snapshotFresh = Boolean(lastUpdated) && clock.getTime() - Date.parse(lastUpdated) <= SNAPSHOT_MAX_AGE_MS;
  if (!authorized || !snapshotFresh || loggingOut) return <main className="grid min-h-screen place-items-center bg-slate-100 p-6"><section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm"><ShieldCheck className="mx-auto h-10 w-10 text-blue-700" /><h1 className="mt-4 text-xl font-bold">Main Admin workspace</h1><p role="status" className="mt-3 text-sm text-slate-600">{loggingOut ? "Signing out…" : loading ? "Verifying session and loading dashboard…" : error || "Session or dashboard snapshot unavailable. Refresh to continue."}</p>{!loading && !loggingOut && <button type="button" onClick={() => void loadDashboard(true)} className="mt-5 rounded-xl bg-blue-700 px-5 py-3 text-white">Retry</button>}</section></main>;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f1f5f9] text-slate-900 selection:bg-blue-100 selection:text-blue-900">
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[2px] lg:hidden"
        />
      )}

      <aside
        className={[
          "fixed inset-y-0 left-0 z-50 flex w-[270px] flex-col border-r border-slate-200/80 bg-white transition-all duration-200",
          collapsed ? "lg:w-[84px]" : "lg:w-[270px]",
          sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        ].join(" ")}
      >
        <div className="flex h-[76px] shrink-0 items-center border-b border-slate-100 px-4">
          <button
            type="button"
            onClick={() => openModule("dashboard")}
            className={`flex min-w-0 items-center ${collapsed ? "mx-auto" : "gap-3"}`}
            aria-label="CyberNet dashboard"
          >
            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 via-blue-600 to-cyan-500 text-white shadow-lg shadow-blue-600/20">
              <ShieldCheck className="h-6 w-6" />
              <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-[3px] border-white bg-emerald-500" />
            </span>
            {!collapsed && (
              <span className="text-left">
                <span className="block text-[17px] font-black tracking-tight text-slate-950">CyberNet</span>
                <span className="block text-[9px] font-black uppercase tracking-[0.22em] text-blue-600">Careers Admin</span>
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="ml-auto hidden rounded-lg p-2 text-slate-400 transition hover:bg-slate-50 hover:text-slate-700 lg:block"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-6">
          {!collapsed && (
            <p className="mb-3 px-3 text-[10px] font-extrabold uppercase tracking-[0.2em] text-slate-400">
              Workspace
            </p>
          )}
          <nav className="space-y-1.5" aria-label="Admin sections">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={collapsed ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  onClick={() => openModule(item.key)}
                  className={[
                    "group relative flex min-h-12 w-full items-center rounded-xl px-3 transition focus:outline-none focus:ring-4 focus:ring-blue-100",
                    collapsed ? "justify-center" : "gap-3",
                    active
                      ? "bg-blue-50 font-bold text-blue-700 shadow-[inset_0_0_0_1px_rgba(37,99,235,0.06)]"
                      : "font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-950",
                  ].join(" ")}
                >
                  {active && <span className="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-blue-600" />}
                  <Icon className={`h-[19px] w-[19px] shrink-0 ${active ? "text-blue-600" : "text-slate-400 group-hover:text-slate-600"}`} />
                  {!collapsed && <span className="text-[13px]">{item.label}</span>}
                  {!collapsed && active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-blue-600" />}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="shrink-0 border-t border-slate-100 p-3">
          <div className={`flex items-center rounded-2xl bg-slate-50 p-2 ${collapsed ? "justify-center" : "gap-3"}`}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-950 text-xs font-black text-white">
              {initials(adminName)}
            </span>
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-slate-800">{adminName}</p>
                  <p className="truncate text-[10px] text-slate-500">{adminRole}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void logout()}
                  disabled={loggingOut}
                  aria-label="Log out"
                  className="rounded-xl p-2 text-slate-400 transition hover:bg-white hover:text-rose-600 disabled:opacity-50"
                >
                  {loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                </button>
              </>
            )}
          </div>
          {collapsed && (
            <button
              type="button"
              onClick={() => void logout()}
              disabled={loggingOut}
              className="mt-2 flex w-full justify-center rounded-xl p-2.5 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
              aria-label="Log out"
            >
              {loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            </button>
          )}
        </div>
      </aside>

      <main className={`min-h-screen transition-[margin] duration-200 ${collapsed ? "lg:ml-[84px]" : "lg:ml-[270px]"}`}>
        <header className="sticky top-0 z-30 flex h-[72px] items-center gap-3 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-xl sm:px-6">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="rounded-xl border border-slate-200 p-2.5 text-slate-600 lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="relative hidden w-full max-w-xl md:block">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && searchResults[0]) openModule(searchResults[0].key);
              }}
              placeholder="Search admin sections..."
              aria-label="Search admin sections"
              className="h-11 w-full rounded-2xl border border-slate-200 bg-slate-50/80 pl-10 pr-20 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-300 focus:bg-white focus:ring-4 focus:ring-blue-50"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            ) : (
              <span className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 lg:inline-flex">
                Ctrl K
              </span>
            )}
            {search && (
              <div className="absolute left-0 right-0 top-[52px] z-40 overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-xl shadow-slate-900/10">
                {searchResults.length ? searchResults.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => openModule(item.key)}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold text-slate-700 transition hover:bg-blue-50 hover:text-blue-700"
                    >
                      <Icon className="h-4 w-4 text-blue-600" />
                      {item.label}
                      <ArrowRight className="ml-auto h-4 w-4 text-slate-300" />
                    </button>
                  );
                }) : (
                  <p className="px-3 py-4 text-sm text-slate-500">No matching section found.</p>
                )}
              </div>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <div className={`hidden items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-extrabold tracking-wide sm:flex ${online ? "border-emerald-100 bg-emerald-50 text-emerald-700" : "border-rose-100 bg-rose-50 text-rose-700"}`}>
              <span className={`h-2 w-2 rounded-full ${online ? "animate-pulse bg-emerald-500" : "bg-rose-500"}`} />
              {online ? "CONNECTED" : "DISCONNECTED"}
            </div>
            <button
              type="button"
              onClick={() => void loadDashboard(false)}
              disabled={refreshing}
              aria-label="Refresh dashboard data"
              className="rounded-xl border border-slate-200 bg-white p-2.5 text-slate-600 shadow-sm transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>
            <div className="hidden items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-2.5 py-1.5 sm:flex">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-[10px] font-black text-white">
                {initials(adminName)}
              </span>
              <div className="hidden max-w-[150px] lg:block">
                <p className="truncate text-xs font-bold text-slate-800">{adminName}</p>
                <p className="truncate text-[10px] text-slate-500">{adminRole}</p>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </div>
          </div>
        </header>

        <div className="mx-auto w-full max-w-[1500px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {activeModule !== "dashboard" && ActiveModule ? (
            <section>
              <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-blue-600">Admin workspace</p>
                  <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-950">
                    {NAV.find((item) => item.key === activeModule)?.label}
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => openModule("dashboard")}
                  className="inline-flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 shadow-sm transition hover:border-blue-200 hover:text-blue-700"
                >
                  <LayoutDashboard className="h-4 w-4" />
                  Back to dashboard
                </button>
              </div>
              <div className="min-h-[500px] min-w-0 rounded-2xl border border-slate-200/80 bg-white p-1 shadow-sm">
                <ActiveModule key={activeModule} />
              </div>
            </section>
          ) : (
            <section className="space-y-6">
              <div className="relative overflow-hidden rounded-[26px] border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(15,23,42,0.035)] sm:p-7 lg:p-8">
                <div className="pointer-events-none absolute -right-20 -top-28 h-72 w-72 rounded-full bg-blue-100/60 blur-3xl" />
                <div className="pointer-events-none absolute right-48 top-20 h-40 w-40 rounded-full bg-cyan-100/50 blur-3xl" />
                <div className="relative grid gap-7 xl:grid-cols-[minmax(0,1fr)_440px] xl:items-center">
                  <div className="min-w-0">
                    <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-blue-700">
                      <Activity className="h-3.5 w-3.5" />
                      Main admin overview
                    </div>
                    <h1 className="text-[clamp(2rem,4vw,3.25rem)] font-black leading-[1.08] tracking-tight text-slate-950">
                      {greeting()},
                      <span className="block text-blue-600">{adminName.split(/\s+/)[0]}</span>
                    </h1>
                    <p className="mt-3 max-w-xl text-sm leading-6 text-slate-500 sm:text-base">
                      Manage technical assessment eligibility, applicant access and verified payments. Student Admin owns admission approval and permanent intern credentials.
                    </p>
                    <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-400">
                      <span className="inline-flex items-center gap-2">
                        <CalendarClock className="h-4 w-4" />
                        {clock.toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "short", year: "numeric" })}
                      </span>
                      <span className="inline-flex items-center gap-2">
                        <Clock3 className="h-4 w-4" />
                        {clock.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                      <span className="text-slate-300">Last sync: {safeDateLabel(lastUpdated)}</span>
                    </div>
                  </div>

                  <div className="relative min-w-0 overflow-hidden rounded-[22px] bg-[#0b1830] p-5 text-white shadow-xl shadow-blue-950/10 sm:p-6">
                    <div className="absolute -right-10 -top-16 h-44 w-44 rounded-full border-[28px] border-blue-500/10" />
                    <div className="relative">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Database className="h-4 w-4 text-cyan-300" />
                          <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-cyan-200">Main MongoDB status</span>
                        </div>
                        <span className={`inline-flex items-center gap-1.5 text-[10px] font-extrabold ${database.connected ? "text-emerald-300" : "text-rose-300"}`}>
                          <span className={`h-2 w-2 rounded-full ${database.connected ? "bg-emerald-400" : "bg-rose-400"}`} />
                          {database.connected ? "ONLINE" : "OFFLINE"}
                        </span>
                      </div>
                      <p className="mt-5 break-words text-4xl font-black tracking-tight tabular-nums">
                        {database.metricsAvailable !== true || !database.connected ? "Unavailable" : formatBytes(database.totalSizeBytes)}
                      </p>
                      <p className="mt-1 truncate text-xs text-slate-400" title={database.databaseName || "Database name unavailable"}>
                        {database.databaseName || "Database name unavailable"} · data + indexes
                      </p>
                      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <InfoTile label="Data" value={database.connected && database.metricsAvailable === true ? formatBytes(database.dataSizeBytes) : "Unavailable"} />
                        <InfoTile label="Indexes" value={database.connected && database.metricsAvailable === true ? formatBytes(database.indexSizeBytes) : "Unavailable"} />
                        <InfoTile label="Collections" value={database.connected && database.metricsAvailable === true ? formatNumber(database.collections) : "Unavailable"} />
                        <InfoTile label="Objects" value={database.connected && database.metricsAvailable === true ? formatNumber(database.objects) : "Unavailable"} />
                      </div>
                      <p className="mt-3 text-[10px] text-slate-500">
                        Database metrics last refreshed: {safeDateLabel(database.refreshedAt)}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {error && (
                <div role="alert" className="flex flex-col justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 sm:flex-row sm:items-center">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>{error}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadDashboard(false)}
                    className="shrink-0 rounded-xl border border-rose-200 bg-white px-4 py-2 text-xs font-bold transition hover:bg-rose-100"
                  >
                    Retry connection
                  </button>
                </div>
              )}

              {loading ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Loading dashboard" role="status">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <div key={index} className="h-[174px] animate-pulse rounded-2xl border border-slate-200 bg-white p-5">
                      <div className="h-11 w-11 rounded-2xl bg-slate-100" />
                      <div className="mt-5 h-3 w-28 rounded bg-slate-100" />
                      <div className="mt-3 h-8 w-20 rounded bg-slate-100" />
                      <div className="mt-2 h-3 w-32 rounded bg-slate-100" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <MetricCard label="Student records" value={stats.students} detail={`${formatNumber(stats.activeStudents)} currently active`} icon={Users} onClick={() => openModule("students")} accent="blue" />
                  <MetricCard label="Applications" value={stats.applications} detail={`${formatNumber(stats.pendingApplications)} awaiting review`} icon={FileCheck2} onClick={() => openModule("applications")} accent="violet" />
                  <MetricCard label="Assessments" value={stats.assessments} detail={`${formatNumber(stats.assessmentPending)} pending review`} icon={ClipboardCheck} onClick={() => openModule("assessments")} accent="cyan" />
                  <MetricCard label="Internships" value={stats.internships} detail={`${formatNumber(stats.activeInternships)} active internships`} icon={BriefcaseBusiness} onClick={() => openModule("internships")} accent="amber" />
                </div>
              )}

              {planFlow && <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Enrollment lifecycle</p><h2 className="mt-1 text-2xl font-bold">Internship plan operations</h2><p className="mt-2 text-sm text-slate-500">Technical assessment · original 72-hour applicant credential window · plan selection · verified payment · Student Admin admission</p></div><span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold">{error ? "Last successful snapshot" : "Server snapshot"}</span></div>
                <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {[["Selection open", planFlow.selectionOpen], ["Unpaid selection expired", planFlow.selectionExpired], ["Plan selected", planFlow.selected], ["Active checkout", planFlow.paymentPending], ["Potential retry eligibility", planFlow.retryAvailable], ["Cancelled / superseded checkout", planFlow.checkoutCancelled], ["Expired checkout", planFlow.checkoutExpired], ["Reconciliation required", planFlow.reconciliationRequired], ["Payment evidence recorded", planFlow.verifiedPaid], ["Student Admin admission pending", planFlow.operationsPending], ["Dashboard active", planFlow.dashboardActive], ["Completed", planFlow.completed]].map(([label,value]) => <InfoTile key={String(label)} label={String(label)} value={formatNumber(value)} />)}
                </div>
                {planFlow.paidWithoutVerifiedPlan > 0 && <div role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{formatNumber(planFlow.paidWithoutVerifiedPlan)} paid student records lack consistent plan payment evidence. <button type="button" onClick={() => openModule("payments")} className="font-bold underline">Review payments</button></div>}
                <div className="mt-5 grid gap-4 lg:grid-cols-3">{planFlow.plans.map(plan => <article key={plan.code} className="rounded-xl border border-slate-200 p-4"><div className="flex items-center justify-between gap-2"><h3 className="font-bold">{plan.name}</h3><span className="text-xl font-black text-blue-700">{formatMoney(plan.amount)}</span></div><p className="mt-1 text-xs text-slate-500">{plan.durationDays} days</p><div className="mt-4 grid grid-cols-2 gap-2"><InfoTile label="Selected" value={formatNumber(plan.selected)} /><InfoTile label="Payment evidence" value={formatNumber(plan.verifiedPaid)} /><InfoTile label="Admission pending" value={formatNumber(plan.operationsPending)} /><InfoTile label="Dashboard active" value={formatNumber(plan.dashboardActive)} /><InfoTile label="Active checkout" value={formatNumber(plan.paymentPending)} /><InfoTile label="Potential retry eligibility" value={formatNumber(plan.retryAvailable)} /><InfoTile label="Cancelled / superseded checkout" value={formatNumber(plan.checkoutCancelled)} /><InfoTile label="Expired checkout" value={formatNumber(plan.checkoutExpired)} /><InfoTile label="Reconciliation required" value={formatNumber(plan.reconciliationRequired)} /><InfoTile label="Completed" value={formatNumber(plan.completed)} /></div></article>)}</div>
                <p className="mt-4 text-xs leading-5 text-slate-500">Counts reflect stored student and payment ledger evidence, not live Razorpay verification. Retry eligibility is indicative; the payment API authorizes each retry. Cancelled and expired counts describe student checkout states, not historical order totals. Applicant credentials expire 72 hours after original issuance; resending does not extend validity. Verified paid applications proceed to Student Admin admission review. Applicant expiry alone does not invalidate verified payment. Internship access requires separate permanent Intern ID credentials and Student Admin approval through the common /login page. Lifecycle counts can overlap.</p>
              </section>}
              <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(340px,0.85fr)]">
                <section className="rounded-[22px] border border-slate-200/80 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] sm:p-6">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-blue-600">Action center</p>
                      <h2 className="mt-1 text-xl font-black tracking-tight text-slate-950">Needs your attention</h2>
                      <p className="mt-1 text-sm text-slate-500">Review recruitment approvals, assessment activity and payment exceptions. Admission counts are monitored here, not approved here.</p>
                    </div>
                    <span className={`inline-flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-[10px] font-extrabold ${hasPendingWork ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${hasPendingWork ? "bg-amber-500" : "bg-emerald-500"}`} />
                      {error ? "DATA STALE" : hasPendingWork ? "ACTION REQUIRED" : "ALL CLEAR"}
                    </span>
                  </div>
                  {admin.capabilities?.manageStudentAdmins === true && <button type="button" onClick={() => openModule("student-admin")} className="mt-4 flex w-full items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-left text-sm font-bold text-blue-800"><ShieldCheck className="h-5 w-5 shrink-0" /> Manage Student Admin approvals and permissions <ArrowRight className="ml-auto h-4 w-4" /></button>}
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <QueueItem label="Technical eligibility review" value={stats.pendingApplications} description="Applications awaiting Main Admin approval" icon={FileCheck2} onClick={() => openModule("applications")} tone="blue" />
                    <QueueItem label="Pending assessments" value={stats.assessmentPending} description="Assessment reviews pending" icon={ClipboardCheck} onClick={() => openModule("assessments")} tone="violet" />
                    <QueueItem label="Payment reconciliation" value={stats.paymentApprovalPending} description="Exceptional ledger records requiring review" icon={CreditCard} onClick={() => openModule("payments")} tone="amber" />
                    <QueueItem label="Reported expiry within 3 days" value={stats.expiringWithin3Days} description="Expiry count reported by dashboard API" icon={CalendarClock} onClick={() => openModule("students")} tone="rose" />
                  </div>
                </section>

                <section className="rounded-[22px] border border-slate-200/80 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] sm:p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-blue-600">Payment summary</p>
                      <h2 className="mt-1 text-xl font-black tracking-tight text-slate-950">Verified ledger revenue</h2>
                      <p className="mt-1 text-sm text-slate-500">Stored verified payment evidence; not live gateway settlement totals.</p>
                    </div>
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                      <CircleDollarSign className="h-5 w-5" />
                    </span>
                  </div>
                  <p className="mt-6 text-3xl font-black tracking-tight text-slate-950 tabular-nums">{formatMoney(stats.revenue)}</p>
                  <div className="mt-5 grid grid-cols-3 gap-2">
                    <InfoTile label="Verified paid" value={formatNumber(stats.paymentPaid)} />
                    <InfoTile label="Pending orders" value={formatNumber(stats.paymentPending)} />
                    <InfoTile label="Failed / closed" value={formatNumber(stats.paymentFailed)} />
                  </div>
                  <button
                    type="button"
                    onClick={() => openModule("payments")}
                    className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-blue-700 transition hover:gap-3 hover:text-blue-900"
                  >
                    Open payment management <ArrowRight className="h-4 w-4" />
                  </button>
                </section>
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <section className="rounded-[22px] border border-slate-200/80 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-blue-600">Student overview</p>
                      <h2 className="mt-1 text-xl font-black tracking-tight text-slate-950">Student record activity</h2>
                    </div>
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                      <GraduationCap className="h-5 w-5" />
                    </span>
                  </div>
                  <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center">
                    <div
                      className="relative mx-auto flex h-36 w-36 shrink-0 items-center justify-center rounded-full sm:mx-0"
                      style={{ background: `conic-gradient(#2563eb ${activeRate * 3.6}deg, #e8eef7 0deg)` }}
                      role="img"
                      aria-label={`${activeRate}% of students are active`}
                    >
                      <div className="flex h-28 w-28 flex-col items-center justify-center rounded-full bg-white">
                        <span className="text-3xl font-black tracking-tight text-slate-950">{activeRate}%</span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Active</span>
                      </div>
                    </div>
                    <div className="grid flex-1 grid-cols-2 gap-3">
                      <InfoTile label="Student records" value={formatNumber(stats.students)} />
                      <InfoTile label="Active students" value={formatNumber(stats.activeStudents)} />
                      <InfoTile label="Recently active" value={formatNumber(stats.recentlyActiveStudents)} />
                      <InfoTile label="Expired plans" value={formatNumber(stats.expiredStudents)} />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openModule("students")}
                    className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-blue-700 transition hover:gap-3 hover:text-blue-900"
                  >
                    View students <ArrowRight className="h-4 w-4" />
                  </button>
                </section>

                <section className="rounded-[22px] border border-slate-200/80 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] sm:p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-blue-600">Platform health</p>
                      <h2 className="mt-1 text-xl font-black tracking-tight text-slate-950">System overview</h2>
                      <p className="mt-1 text-sm text-slate-500">Current status from the dashboard service.</p>
                    </div>
                    <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${online ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"}`}>
                      <Server className="h-5 w-5" />
                    </span>
                  </div>
                  <div className="mt-5 space-y-3">
                    <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3.5">
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <Database className="h-4 w-4 text-slate-400" />
                        Main database
                      </span>
                      <span className={`text-xs font-extrabold ${database.connected ? "text-emerald-600" : "text-rose-600"}`}>
                        {database.connected ? "Connected" : "Disconnected"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3.5">
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <Activity className="h-4 w-4 text-slate-400" />
                        Dashboard API
                      </span>
                      <span className={`text-xs font-extrabold ${online ? "text-emerald-600" : "text-rose-600"}`}>
                        {online ? "Responding" : "Unavailable"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3.5">
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <Award className="h-4 w-4 text-slate-400" />
                        Certificates issued
                      </span>
                      <span className="text-sm font-black tabular-nums text-slate-950">{formatNumber(stats.certificates)}</span>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
                    <span className="text-[11px] text-slate-400">Automatic refresh every 30 seconds</span>
                    <button
                      type="button"
                      onClick={() => void loadDashboard(false)}
                      disabled={refreshing}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:text-blue-900 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                      Refresh now
                    </button>
                  </div>
                </section>
              </div>

              <footer className="flex flex-col justify-between gap-2 px-1 pb-3 text-[11px] text-slate-400 sm:flex-row sm:items-center">
                <span>CyberNet Careers Admin · Secure operations workspace</span>
                <span className="inline-flex items-center gap-1.5">
                  <ArrowDownRight className="h-3.5 w-3.5" />
                  Operational snapshot supplied by your dashboard API
                </span>
              </footer>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
