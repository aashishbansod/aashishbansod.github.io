"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Award,
  BookOpenCheck,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  CircleHelp,
  Clock3,
  Code2,
  GraduationCap,
  Layers3,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  UserRound,
  Zap,
} from "lucide-react";

type DataRecord = Record<string, unknown>;

type PlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";

type StudentProfile = {
  progressVerified: boolean;
  completionEligible: boolean;
  certificateEligible: boolean;
  progressBlockers: string[];
  sessionExpiresAt: string;
  workspaceActive: boolean;
  workspaceCompleted: boolean;
  fullName: string;
  studentId: string;
  internId: string;
  domain: string;
  planCode: PlanCode | null;
  durationDays: number | null;
  currentDay: number | null;
  startedAt: string;
  endsAt: string;
  dashboardStatus: string;
  internshipStatus: string;
  operationsStatus: string;
  loginEnabled: boolean;
  accountLocked: boolean;
  learningProgress: number | null;
  overallProgress: number | null;
  taskProgress: number | null;
  assignedTasks: number | null;
  approvedTasks: number | null;
  submittedTasks: number | null;
  attendancePercentage: number | null;
  presentDays: number | null;
  absentDays: number | null;
  attendanceDate: string;
  attendanceStatus: string;
  attendancePersisted: boolean;
  attendanceMarkedAt: string;
  codingCompleted: number | null;
  codingAssigned: number | null;
  nextAssessmentDate: string;
  weeklyAssessmentsCompleted: number | null;
  weeklyAssessmentsAssigned: number | null;
  weeklyCompletion: number | null;
  weeklyAccuracy: number | null;
  weeklyCorrect: number | null;
  weeklyIncorrect: number | null;
  weeklyUnanswered: number | null;
  weeklyMissed: number | null;
  projectStatus: string;
  projectProgress: number | null;
  certificateStatus: string;
  certificateUnlocked: boolean;
  certificatePortalAvailable: boolean;
  certificateLookupAvailable: boolean;
  certificateEligibilityApproved: boolean;
  certificateWorkflow: string;
  certificateFormStatus: string;
  certificateEmailStatus: string;
  certificateId: string;
  certificateIssueDate: string;
  certificateCanSubmit: boolean;
  certificateCanDownload: boolean;
  permissions: DataRecord;
  capabilities: DataRecord;
  todayTasks: TaskItem[];
  taskFeedAvailable: boolean;
  taskFeedTruncated: boolean;
  taskFeedTotal: number | null;
  assessmentScheduleVerified: boolean;
  assessmentStartsAt: string;
  assessmentEndsAt: string;
  codeExecutionAvailable: boolean;
  assessmentAttemptAvailable: boolean;
};

type TaskItem = {
  id: string;
  title: string;
  description: string;
  status: string;
  difficulty: string;
  estimatedMinutes: number | null;
  dueAt: string;
};

type DashboardState = {
  profile: StudentProfile | null;
  loading: boolean;
  refreshing: boolean;
  error: string;
  restricted: boolean;
  updatedAt: number | null;
};

const PROFILE_API = "/api/student/dashboard";

const REFRESH_INTERVAL = 60_000;

const REQUEST_TIMEOUT = 25_000;

const DAY_MS = 86_400_000;

const TIME_ZONE = "Asia/Kolkata";

const PLANS = {
  ONE_MONTH: {
    name: "1 Month",
    days: 30,
    amount: 499,
    maxWeeks: 5,
  },
  THREE_MONTHS: {
    name: "3 Months",
    days: 90,
    amount: 999,
    maxWeeks: 13,
  },
  SIX_MONTHS: {
    name: "6 Months",
    days: 180,
    amount: 1699,
    maxWeeks: 26,
  },
} as const;

const PANEL =
  "dashboard-panel min-w-0 rounded-[22px] border border-slate-200/80 bg-white shadow-[0_3px_15px_rgba(15,23,42,0.035)]";

const PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-all duration-200 hover:bg-blue-700 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50";

const SECONDARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50";

function asObject(value: unknown): DataRecord {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? (value as DataRecord)
    : {};
}

function text(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const result = text(value);

    if (result) {
      return result;
    }
  }

  return "";
}

function normalizeStatus(value: unknown): string {
  return text(value)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function numeric(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    value.trim() === ""
  ) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : null;
}

function integer(value: unknown): number | null {
  const parsed = numeric(value);

  return parsed !== null &&
    Number.isSafeInteger(parsed)
    ? parsed
    : null;
}

function percentage(value: unknown): number | null {
  const parsed = numeric(value);

  return parsed !== null && parsed <= 100
    ? parsed
    : null;
}

function normalizePlan(
  value: unknown,
): PlanCode | null {
  return value === "ONE_MONTH" || value === "THREE_MONTHS" || value === "SIX_MONTHS" ? value : null;
}

function timestamp(value: string): number | null {
  if (!value) {
    return null;
  }

  const parsed = Date.parse(value);

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

function formatDate(value: number | string): string {
  const parsed =
    typeof value === "number"
      ? value
      : timestamp(value);

  if (parsed === null || !Number.isFinite(parsed)) {
    return "Not scheduled";
  }

  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: TIME_ZONE,
  }).format(parsed);
}

function formatTime(value: number | string): string {
  const parsed =
    typeof value === "number"
      ? value
      : timestamp(value);

  if (parsed === null || !Number.isFinite(parsed)) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: TIME_ZONE,
  }).format(parsed);
}

function formatWeekday(value: number): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    timeZone: TIME_ZONE,
  }).format(value);
}

function istDate(value: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);

  const year = parts.find(
    (part) => part.type === "year",
  )?.value;

  const month = parts.find(
    (part) => part.type === "month",
  )?.value;

  const day = parts.find(
    (part) => part.type === "day",
  )?.value;

  return `${year}-${month}-${day}`;
}

function greeting(now: number): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone: TIME_ZONE,
    }).format(now),
  );

  if (hour < 12) {
    return "Good morning";
  }

  if (hour < 17) {
    return "Good afternoon";
  }

  return "Good evening";
}

function displayNumber(
  value: number | null,
  suffix = "",
): string {
  if (value === null) {
    return "—";
  }

  return `${value.toLocaleString("en-IN", {
    maximumFractionDigits: 1,
  })}${suffix}`;
}

function displayRatio(
  completed: number | null,
  total: number | null,
): string {
  if (completed === null) {
    return "—";
  }

  if (total === null) {
    return displayNumber(completed);
  }

  return `${completed}/${total}`;
}

function titleCase(value: string): string {
  return value
    ? value
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, (letter) =>
          letter.toUpperCase(),
        )
    : "Not available";
}

function normalizeTasks(value: unknown): TaskItem[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const seen = new Set<string>();

  const tasks: TaskItem[] = [];

  for (const item of value.slice(0, 50)) {
    const source = asObject(item);

    const id = firstText(
      source.id,
      source._id,
      source.taskId,
    );

    const title = firstText(
      source.title,
      source.taskTitle,
    );

    if (!id || !title || seen.has(id)) {
      continue;
    }

    seen.add(id);

    tasks.push({
      id,
      title,
      description: firstText(
        source.description,
        source.summary,
      ),
      status: normalizeStatus(source.status),
      difficulty: normalizeStatus(
        source.difficulty,
      ),
      estimatedMinutes: integer(
        source.estimatedMinutes,
      ),
      dueAt: text(source.dueAt),
    });
  }

  return tasks;
}

function normalizeProfile(
  payload: unknown,
): StudentProfile {
  const root = asObject(payload);

  if (root.success !== true) {
    throw new Error(
      "Unable to verify your student workspace.",
    );
  }

  const data = asObject(
    root.data ??
      root.student ??
      root.profile ??
      root,
  );

  const source = asObject(
    data.student ??
      data.profile ??
      data,
  );

  const attendance = asObject(
    source.attendance ?? data.attendance,
  );

  const todayAttendance = asObject(
    attendance.today ??
      source.todayAttendance ??
      attendance,
  );

  const progress = asObject(
    source.progress ?? data.progress,
  );

  const coding = asObject(
    source.coding ?? data.coding,
  );

  const assessments = asObject(
    source.weeklyAssessments ??
      data.weeklyAssessments,
  );

  const project = asObject(
    source.project ?? data.project,
  );

  const certificate = asObject(
    source.certificate ?? data.certificate,
  );

  const permissions = asObject(
    source.permissions ?? data.permissions,
  );

  const capabilities = asObject(
    source.capabilities ?? data.capabilities,
  );

  const training = asObject(source.training);
  const taskFeed = asObject(source.tasks);
  const schedule = asObject(assessments.schedule);
  const authorization = asObject(source.authorization);
  const account = asObject(source.account);
  const sessionExpiresAt = text(account.sessionExpiresAt);
  const expiry = timestamp(sessionExpiresAt);

  if (
    authorization.mainAdminApproved !== true ||
    authorization.assessmentPassed !== true ||
    authorization.paymentVerified !== true ||
    authorization.studentOperationsApproved !== true ||
    authorization.restricted !== false ||
    !Array.isArray(authorization.blockers) ||
    authorization.blockers.length !== 0 ||
    permissions.dashboard !== true ||
    expiry === null ||
    expiry <= Date.now() ||
    !(
      (source.workspaceActive === true && authorization.active === true &&
        source.workspaceCompleted === false && authorization.completed === false) ||
      (source.workspaceCompleted === true && authorization.completed === true &&
        source.workspaceActive === false && authorization.active === false)
    )
  ) {
    throw new Error("Your workspace authorization could not be confirmed.");
  }

  const fullName = firstText(
    source.fullName,
    source.name,
  );

  const studentId = firstText(
    source.studentId,
    source.id,
    source._id,
  );

  const internId = firstText(
    source.dashboardStudentId,
    source.internId,
    source.permanentInternId,
  );

  if (!fullName || !studentId || !internId) {
    throw new Error(
      "Your student profile is incomplete.",
    );
  }

  const rawTasks =
    source.todayTasks ??
    data.todayTasks;

  const planCode = normalizePlan(source.internshipPlanCode);
  const duration = integer(source.internshipDurationDays);
  const start = timestamp(text(source.internshipStartedAt));
  const end = timestamp(text(source.internshipEndsAt));
  const domain = firstText(source.selectedInternshipDomain, source.internshipDomain, source.internshipTrack, source.domain);
  if (!planCode || duration !== PLANS[planCode].days || start === null || end === null || end - start !== duration * DAY_MS || !domain || source.dashboardLoginEnabled !== true || source.dashboardAccountLocked !== false) {
    throw new Error("Your verified enrollment is inconsistent.");
  }
  const expected = integer(assessments.expectedAssessments);
  const completed = integer(assessments.completedAssessments);
  if ((expected !== null && expected > PLANS[planCode].maxWeeks) || (completed !== null && (expected === null || completed > expected))) {
    throw new Error("Your assessment records are inconsistent.");
  }
  const progressVerified = progress.verified === true && capabilities.liveProgress === true && progress.source === "verified-module-records" && Array.isArray(progress.blockers) && progress.blockers.every(item => typeof item === "string");
  const progressBlockers = Array.isArray(progress.blockers) ? progress.blockers.filter((item): item is string => typeof item === "string").slice(0, 50) : ["PROGRESS_UNAVAILABLE"];
  return {
    progressVerified,
    completionEligible: progressVerified && progress.completionEligible === true,
    certificateEligible: progressVerified && progress.certificateEligible === true,
    progressBlockers,
    sessionExpiresAt,
    workspaceActive: source.workspaceActive === true,
    workspaceCompleted: source.workspaceCompleted === true,
    fullName,
    studentId,
    internId,
    domain: firstText(
      source.selectedInternshipDomain,
      source.internshipDomain,
      source.internshipTrack,
      source.domain,
    ),
    planCode: normalizePlan(
      firstText(
        source.internshipPlanCode,
        source.internshipPlan,
      ),
    ),
    durationDays: integer(
      source.internshipDurationDays,
    ),
    currentDay: integer(
      source.calendarDay ?? source.currentLearningDay ??
        progress.currentLearningDay,
    ),
    startedAt: firstText(
      source.internshipStartedAt,
      source.internshipStartDate,
    ),
    endsAt: firstText(
      source.internshipEndsAt,
      source.internshipEndDate,
    ),
    dashboardStatus: normalizeStatus(
      source.dashboardStatus,
    ),
    internshipStatus: normalizeStatus(
      source.internshipStatus,
    ),
    operationsStatus: normalizeStatus(
      firstText(
        source.studentOpsApprovalStatus,
        source.operationsApprovalStatus,
      ),
    ),
    loginEnabled:
      source.dashboardLoginEnabled === true ||
      (
        source.dashboardLoginEnabled === undefined &&
        source.loginEnabled === true
      ),
    accountLocked:
      source.accountLocked === true ||
      source.journeyExpired === true,
    learningProgress: percentage(
      source.learningProgressPercentage ??
        progress.learningProgressPercentage,
    ),
    overallProgress: percentage(
      progressVerified ? progress.overallProgressPercentage : null,
    ),
    taskProgress: percentage(
      source.taskCompletionPercentage ??
        progress.taskCompletionPercentage,
    ),
    assignedTasks: integer(
      progress.totalTasksAssigned,
    ),
    approvedTasks: integer(
      progress.totalTasksApproved,
    ),
    submittedTasks: integer(
      progress.totalTasksSubmitted,
    ),
    attendancePercentage: percentage(
      source.attendancePercentage ??
        attendance.percentage,
    ),
    presentDays: integer(
      source.attendanceDaysPresent ??
        attendance.presentDays,
    ),
    absentDays: integer(
      source.attendanceDaysAbsent ??
        attendance.absentDays,
    ),
    attendanceDate: firstText(
      todayAttendance.date,
      source.lastAttendanceDate,
    ),
    attendanceStatus: normalizeStatus(
      todayAttendance.status ??
        source.todayAttendanceStatus,
    ),
    attendancePersisted:
      todayAttendance.persisted === true ||
      todayAttendance.saved === true,
    attendanceMarkedAt: firstText(
      todayAttendance.markedAt,
      source.lastAttendanceMarkedAt,
    ),
    codingCompleted: integer(
      coding.approved,
    ),
    codingAssigned: integer(
      coding.assigned,
    ),
    nextAssessmentDate: text(assessments.nextAssessmentDate),
    assessmentScheduleVerified: asObject(training.assessments).scheduleVerified === true,
    assessmentStartsAt: text(schedule.startsAt),
    assessmentEndsAt: text(schedule.endsAt),
    codeExecutionAvailable: capabilities.codeExecution === true && asObject(training.coding).executionAvailable === true,
    assessmentAttemptAvailable: capabilities.weeklyAssessmentAttempts === true && assessments.attemptAvailable === true,
    weeklyAssessmentsCompleted: integer(
      assessments.completedAssessments ?? assessments.completed,
    ),
    weeklyAssessmentsAssigned: integer(
      assessments.expectedAssessments,
    ),
    weeklyCompletion: percentage(assessments.completionPercentage ?? progress.weeklyAssessmentCompletionPercentage),
    weeklyAccuracy: percentage(assessments.accuracy),
    weeklyCorrect: integer(assessments.correctAnswers),
    weeklyIncorrect: integer(assessments.incorrectAnswers),
    weeklyUnanswered: integer(assessments.unansweredQuestions),
    weeklyMissed: integer(assessments.missedAssessments),
    projectStatus: normalizeStatus(
      project.status,
    ),
    projectProgress: percentage(
      source.projectCompletionPercentage ??
        project.progressPercentage,
    ),
    certificateStatus: normalizeStatus(
      certificate.status,
    ),
    certificateUnlocked:
      source.dashboardCertificateUnlocked === true &&
      certificate.unlocked === true,
    certificatePortalAvailable: certificate.portalAvailable === true && capabilities.certificatePortal === true && certificate.portalUrl === "/student/certificates" && certificate.portalSessionRequired === true,
    certificateLookupAvailable: certificate.lookupAvailable === true,
    certificateEligibilityApproved: certificate.eligibilityApprovalStatus === "approved",
    certificateWorkflow: normalizeStatus(certificate.workflowStatus),
    certificateFormStatus: normalizeStatus(certificate.formStatus),
    certificateEmailStatus: normalizeStatus(certificate.emailStatus),
    certificateId: text(certificate.certificateId),
    certificateIssueDate: text(certificate.issueDate),
    certificateCanSubmit: certificate.canSubmitForm === true && capabilities.certificateFormSubmission === true,
    certificateCanDownload: certificate.canDownloadCertificate === true && certificate.downloadEnabled === true && capabilities.certificateDownload === true && certificate.downloadUrl === "/api/student/certificates/download",
    permissions,
    capabilities,
    todayTasks: capabilities.taskFeedAvailable === true && taskFeed.feedAvailable === true && permissions.tasks === true ? normalizeTasks(rawTasks) : [],
    taskFeedAvailable: capabilities.taskFeedAvailable === true && taskFeed.feedAvailable === true && Array.isArray(rawTasks),
    taskFeedTruncated: taskFeed.feedTruncated === true,
    taskFeedTotal: integer(taskFeed.todayTotal),
  };
}

function deriveWorkspace(
  profile: StudentProfile,
  now: number,
) {
  const plan = profile.planCode
    ? PLANS[profile.planCode]
    : null;

  const start = timestamp(profile.startedAt);

  const end = timestamp(profile.endsAt);

  const duration =
    plan?.days ??
    profile.durationDays;

  const validDuration =
    plan !== null &&
    (
      profile.durationDays === plan.days
    );

  const restricted =
    profile.accountLocked ||
    (timestamp(profile.sessionExpiresAt) ?? 0) <= now ||
    !validDuration ||
    start === null || end === null || end <= start ||
    duration === null || end - start !== duration * DAY_MS ||
    !profile.loginEnabled ||
    profile.operationsStatus !== "approved" ||
    (!profile.workspaceActive && !profile.workspaceCompleted) ||
    ["suspended", "disabled", "revoked", "locked"].includes(
      profile.dashboardStatus,
    ) ||
    ["suspended", "cancelled", "terminated"].includes(
      profile.internshipStatus,
    );

  const completed =
    !restricted && profile.workspaceCompleted &&
    profile.internshipStatus === "completed";

  const periodActive =
    start !== null &&
    end !== null &&
    now >= start &&
    now < end;

  const active =
    !restricted &&
    !completed &&
    profile.workspaceActive &&
    validDuration &&
    periodActive &&
    profile.dashboardStatus === "active" &&
    profile.internshipStatus === "active" &&
    profile.loginEnabled &&
    profile.operationsStatus === "approved";

  const calendarDay =
    duration !== null &&
    duration > 0 &&
    start !== null &&
    now >= start
      ? Math.min(
          duration,
          Math.floor((now - start) / DAY_MS) + 1,
        )
      : null;

  const currentDay =
    profile.currentDay !== null &&
    profile.currentDay > 0 &&
    (
      duration === null ||
      profile.currentDay <= duration
    )
      ? profile.currentDay
      : calendarDay;

  const markedAt = timestamp(
    profile.attendanceMarkedAt,
  );

  const attendanceConfirmed =
    profile.attendancePersisted &&
    profile.attendanceStatus === "present" &&
    profile.attendanceDate === istDate(now) &&
    markedAt !== null &&
    markedAt <= now && istDate(markedAt) === istDate(now);

  const attendanceToday =
    profile.attendanceDate === istDate(now) &&
    profile.attendancePersisted
      ? profile.attendanceStatus
      : "";

  return {
    active,
    completed,
    restricted,
    duration,
    currentDay,
    attendanceConfirmed,
    attendanceToday,
    canOpenTasks:
      !restricted && active &&
      profile.permissions.tasks === true &&
      profile.capabilities.dailyTaskWorkspace === true,
    canOpenProgress:
      !restricted && (active || completed) &&
      profile.permissions.progress === true,
    canOpenCertificate: !restricted && (active || completed) && profile.certificatePortalAvailable,
  };
}

function AnimatedNumber({
  value,
  suffix = "",
}: {
  value: number | null;
  suffix?: string;
}) {
  const [display, setDisplay] =
    useState<number | null>(value);

  const current = useRef<number | null>(value);

  useEffect(() => {
    if (value === null) {
      current.current = null;
      return;
    }

    if (
      window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches
    ) {
      current.current = value;
        const frame = requestAnimationFrame(() => {
          setDisplay(value);
        });

        return () => cancelAnimationFrame(frame);
    }

    const from = current.current ?? 0;

    const started = performance.now();

    let frame = 0;

    const animate = (time: number) => {
      const progress = Math.min(
        1,
        (time - started) / 650,
      );

      const eased =
        1 - Math.pow(1 - progress, 3);

      const next =
        from + (value - from) * eased;

      current.current = next;

      setDisplay(next);

      if (progress < 1) {
        frame = requestAnimationFrame(animate);
      } else {
        current.current = value;

        setDisplay(value);
      }
    };

    frame = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [value]);

  return (
    <span className="tabular-nums">
      {value === null || display === null
        ? "—"
        : `${Math.round(display * 10) / 10}${suffix}`}
    </span>
  );
}

function StatusTag({
  value,
  positive = false,
}: {
  value: string;
  positive?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
        positive
          ? "bg-emerald-50 text-emerald-700"
          : "bg-slate-100 text-slate-600"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          positive
            ? "bg-emerald-500"
            : "bg-slate-400"
        }`}
      />

      {value}
    </span>
  );
}

function ProgressBar({
  label,
  value,
  color = "bg-blue-600",
}: {
  label: string;
  value: number | null;
  color?: string;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-slate-600">
          {label}
        </span>

        <span className="text-sm font-bold text-slate-900">
          <AnimatedNumber
            value={value}
            suffix="%"
          />
        </span>
      </div>

      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
        className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-100"
      >
        <div
          className={`dashboard-progress h-full rounded-full ${color}`}
          style={{
            width: `${value ?? 0}%`,
          }}
        />
      </div>
    </div>
  );
}

function ProgressRing({
  value,
}: {
  value: number | null;
}) {
  const radius = 58;

  const circumference =
    2 * Math.PI * radius;

  const offset =
    circumference *
    (1 - (value ?? 0) / 100);

  return (
    <div
      role="img"
      aria-label={
        value === null
          ? "Overall progress unavailable"
          : `${value}% internship completed`
      }
      className="relative mx-auto h-40 w-40 shrink-0"
    >
      <svg
        viewBox="0 0 144 144"
        className="h-full w-full -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="72"
          cy="72"
          r={radius}
          fill="none"
          stroke="#e9eff8"
          strokeWidth="11"
        />

        <circle
          cx="72"
          cy="72"
          r={radius}
          fill="none"
          stroke="#2563eb"
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="dashboard-ring"
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-black tracking-tight text-slate-950">
          <AnimatedNumber
            value={value}
            suffix="%"
          />
        </span>

        <span className="mt-1 text-[11px] font-medium text-slate-500">
          Completed
        </span>
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  detail,
  icon: Icon,
  tone,
  progress,
  delay = 0,
}: {
  label: string;
  value: string;
  detail: string;
  icon: typeof Activity;
  tone: "blue" | "green" | "violet" | "orange";
  progress?: number | null;
  delay?: number;
}) {
  const tones = {
    blue: {
      icon: "bg-blue-50 text-blue-600",
      bar: "bg-blue-600",
    },
    green: {
      icon: "bg-emerald-50 text-emerald-600",
      bar: "bg-emerald-500",
    },
    violet: {
      icon: "bg-violet-50 text-violet-600",
      bar: "bg-violet-500",
    },
    orange: {
      icon: "bg-amber-50 text-amber-600",
      bar: "bg-amber-500",
    },
  };

  return (
    <article
      className={`${PANEL} dashboard-enter dashboard-hover flex flex-col p-4 sm:p-5`}
      style={{
        animationDelay: `${delay}ms`,
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tones[tone].icon}`}
        >
          <Icon className="h-5 w-5" />
        </span>

        <TrendingUp className="h-4 w-4 text-slate-300" />
      </div>

      <p className="mt-4 text-xs font-medium text-slate-500 sm:text-sm">
        {label}
      </p>

      <p className="mt-1.5 break-words text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
        {value}
      </p>

      <p className="mt-2 text-[11px] leading-5 text-slate-500">
        {detail}
      </p>

      {progress !== undefined && (
        <div className="mt-auto pt-4">
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className={`dashboard-progress h-full rounded-full ${tones[tone].bar}`}
              style={{
                width: `${progress ?? 0}%`,
              }}
            />
          </div>
        </div>
      )}
    </article>
  );
}

function SectionHeading({
  title,
  description,
  icon: Icon,
}: {
  title: string;
  description?: string;
  icon: typeof Activity;
}) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
        <Icon className="h-5 w-5" />
      </span>

      <div className="min-w-0">
        <h2 className="text-base font-bold tracking-tight text-slate-950 sm:text-lg">
          {title}
        </h2>

        {description && (
          <p className="mt-1 text-xs leading-5 text-slate-500">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

function TrainingCard({
  title,
  description,
  value,
  icon: Icon,
  tone,
  href,
  enabled,
  delay = 0,
}: {
  title: string;
  description: string;
  value: string;
  icon: typeof Activity;
  tone: "blue" | "violet" | "green" | "orange";
  href?: string;
  enabled: boolean;
  delay?: number;
}) {
  const colors = {
    blue: "bg-blue-50 text-blue-600",
    violet: "bg-violet-50 text-violet-600",
    green: "bg-emerald-50 text-emerald-600",
    orange: "bg-amber-50 text-amber-600",
  };

  return (
    <article
      className={`${PANEL} dashboard-enter dashboard-hover flex h-full flex-col p-5`}
      style={{
        animationDelay: `${delay}ms`,
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <span
          className={`flex h-12 w-12 items-center justify-center rounded-2xl ${colors[tone]}`}
        >
          <Icon className="h-6 w-6" />
        </span>

        {enabled && href ? (
          <ArrowUpRight className="h-5 w-5 text-slate-400" />
        ) : (
          <LockKeyhole className="h-4 w-4 text-slate-300" />
        )}
      </div>

      <h3 className="mt-5 text-base font-bold text-slate-950">
        {title}
      </h3>

      <p className="mt-2 flex-1 text-xs leading-6 text-slate-500">
        {description}
      </p>

      <div className="mt-5 rounded-xl bg-slate-50 px-3.5 py-3">
        <p className="text-xs font-semibold text-slate-700">
          {value}
        </p>
      </div>

      {enabled && href ? (
        <Link
                  prefetch={false}
          href={href}
          className="mt-4 inline-flex min-h-10 items-center justify-between gap-2 rounded-xl bg-blue-50 px-3.5 py-2.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
        >
          Open workspace

          <ArrowRight className="h-4 w-4" />
        </Link>
      ) : (
        <div className="mt-4 flex min-h-10 items-center gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-500">
          <LockKeyhole className="h-3.5 w-3.5" />

          Currently unavailable
        </div>
      )}
    </article>
  );
}

function TaskRow({
  task,
}: {
  task: TaskItem;
}) {
  const approved = [
    "approved",
    "completed",
    "verified",
  ].includes(task.status);

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-slate-100 bg-slate-50/70 p-4 sm:flex-row sm:items-center">
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
          approved
            ? "bg-emerald-100 text-emerald-600"
            : "bg-white text-blue-600"
        }`}
      >
        {approved ? (
          <CheckCircle2 className="h-5 w-5" />
        ) : (
          <BookOpenCheck className="h-5 w-5" />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <h3 className="break-words text-sm font-semibold text-slate-900">
          {task.title}
        </h3>

        {task.description && (
          <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">
            {task.description}
          </p>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
          {task.difficulty && (
            <span>
              {titleCase(task.difficulty)}
            </span>
          )}

          {task.estimatedMinutes !== null && (
            <span className="inline-flex items-center gap-1">
              <Clock3 className="h-3 w-3" />

              {task.estimatedMinutes} min
            </span>
          )}

          {task.dueAt && (
            <span>
              Due {formatDate(task.dueAt)}
            </span>
          )}
        </div>
      </div>

      <StatusTag
        value={titleCase(task.status)}
        positive={approved}
      />
    </div>
  );
}

function LoadingDashboard() {
  return (
    <div
      role="status"
      aria-label="Loading student dashboard"
      className="mx-auto max-w-[1600px] space-y-5 p-4 sm:p-6"
    >
      <div className="h-56 animate-pulse rounded-3xl bg-slate-200" />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {Array.from(
          { length: 4 },
          (_, index) => (
            <div
              key={index}
              className="h-40 animate-pulse rounded-2xl bg-slate-200"
            />
          ),
        )}
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <div className="h-80 animate-pulse rounded-2xl bg-slate-200" />

        <div className="h-80 animate-pulse rounded-2xl bg-slate-200" />
      </div>
    </div>
  );
}

export default function StudentDashboardPage() {
  const [state, setState] =
    useState<DashboardState>({
      profile: null,
      loading: true,
      refreshing: false,
      error: "",
      restricted: false,
      updatedAt: null,
    });

  const [now, setNow] = useState(
    () => Date.now(),
  );

  const [online, setOnline] =
    useState(true);

  const controllerRef =
    useRef<AbortController | null>(null);

  const sequenceRef = useRef(0);

  const lastRequestRef = useRef(0);

  const retryAfterRef = useRef(0);

  const loadProfile = useCallback(
    async (manual = false) => {
      if (
        !navigator.onLine || controllerRef.current ||
        Date.now() < retryAfterRef.current
      ) {
        return;
      }

      const controller =
        new AbortController();

      controllerRef.current = controller;

      const sequence =
        ++sequenceRef.current;

      lastRequestRef.current = Date.now();

      let timedOut = false;

      const timeout = window.setTimeout(() => {
        timedOut = true;

        controller.abort();
      }, REQUEST_TIMEOUT);

      setState((previous) => ({
        ...previous,
        loading: !previous.profile,
        refreshing: Boolean(previous.profile),
        error: manual ? "" : previous.error,
      }));

      try {
        const response = await fetch(
          PROFILE_API,
          {
            method: "GET",
            credentials: "same-origin",
            redirect: "error",
            cache: "no-store",
            signal: controller.signal,
            headers: {
              Accept: "application/json",
            },
          },
        );

        const payload: unknown =
          await response.json().catch(
            () => null,
          );

        if (
          sequence !== sequenceRef.current
        ) {
          return;
        }

        if (controller.signal.aborted) {
          if (timedOut) {
            throw new Error(
              "The workspace service took too long to respond.",
            );
          }

          return;
        }

        if (response.status === 401) {
          setState({
            profile: null,
            loading: false,
            refreshing: false,
            error: "Your session has expired.",
            restricted: true,
            updatedAt: null,
          });



          return;
        }

        if ([403, 409, 423].includes(response.status)) {
          setState({
            profile: null,
            loading: false,
            refreshing: false,
            error:
              "Your workspace access is currently restricted.",
            restricted: true,
            updatedAt: null,
          });

          return;
        }

        if (response.status === 429) {
          const retryHeader =
            response.headers.get(
              "Retry-After",
            );

          const seconds = retryHeader
            ? Number(retryHeader)
            : NaN;

          const retryDate = retryHeader
            ? Date.parse(retryHeader)
            : NaN;

          const wait = Number.isFinite(seconds)
            ? seconds * 1000
            : Number.isFinite(retryDate)
              ? retryDate - Date.now()
              : 30_000;

          retryAfterRef.current =
            Date.now() +
            Math.min(86_400_000, Math.max(1000, wait));

          throw new Error(
            "Please wait before refreshing again.",
          );
        }

        if (!response.ok) {
          throw new Error(
            "Unable to synchronize your workspace.",
          );
        }

        let profile: StudentProfile;
        try {
          profile = normalizeProfile(payload);
        } catch {
          setState({
            profile: null,
            loading: false,
            refreshing: false,
            error: "The dashboard returned an invalid or unauthorized workspace.",
            restricted: true,
            updatedAt: null,
          });
          return;
        }

        const synchronizedAt =
          Date.now();

        setNow(synchronizedAt);

        setState({
          profile,
          loading: false,
          refreshing: false,
          error: "",
          restricted: false,
          updatedAt: synchronizedAt,
        });
      } catch (error) {
        if (
          sequence !== sequenceRef.current
        ) {
          return;
        }

        if (
          controller.signal.aborted &&
          !timedOut
        ) {
          return;
        }

        setState((previous) => ({
          ...previous,
          profile: null,
          updatedAt: null,
          loading: false,
          refreshing: false,
          error: timedOut
            ? "Workspace synchronization timed out."
            : error instanceof Error
              ? error.message
              : "Unable to connect to your workspace.",
        }));
      } finally {
        window.clearTimeout(timeout);

        if (
          controllerRef.current === controller
        ) {
          controllerRef.current = null;
        }
      }
    },
    [],
  );

  useEffect(() => {
    const requestSequenceRef = sequenceRef;

    setOnline(navigator.onLine);

    void loadProfile();

    const updateClock = window.setInterval(
      () => setNow(Date.now()),
      15_000,
    );

    const refresh = () => {
      if (
        document.visibilityState !== "visible" ||
        !navigator.onLine ||
        controllerRef.current ||
        Date.now() - lastRequestRef.current <
          15_000
      ) {
        return;
      }

      void loadProfile();
    };

    const handleOnline = () => {
      setOnline(true);
      void loadProfile();
    };

    const handleOffline = () => {
      setOnline(false);
      ++sequenceRef.current;
      controllerRef.current?.abort();
      controllerRef.current = null;
      setState({ profile: null, loading: false, refreshing: false, error: "You are offline. Reconnect to verify your workspace.", restricted: false, updatedAt: null });
    };

    const interval = window.setInterval(
      refresh,
      REFRESH_INTERVAL,
    );

    window.addEventListener(
      "focus",
      refresh,
    );

    window.addEventListener(
      "online",
      handleOnline,
    );

    window.addEventListener(
      "offline",
      handleOffline,
    );

    document.addEventListener(
      "visibilitychange",
      refresh,
    );

    return () => {
      ++requestSequenceRef.current;

      controllerRef.current?.abort();

      controllerRef.current = null;

      window.clearInterval(updateClock);

      window.clearInterval(interval);

      window.removeEventListener(
        "focus",
        refresh,
      );

      window.removeEventListener(
        "online",
        handleOnline,
      );

      window.removeEventListener(
        "offline",
        handleOffline,
      );

      document.removeEventListener(
        "visibilitychange",
        refresh,
      );
    };
  }, [loadProfile]);

  if (state.loading && !state.profile) {
    return <LoadingDashboard />;
  }

  if (!state.profile) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center p-4">
        <section className={`${PANEL} w-full max-w-md p-7 text-center`}>
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
            <ShieldCheck className="h-8 w-8" />
          </span>

          <h1 className="mt-5 text-xl font-bold text-slate-950">
            Workspace unavailable
          </h1>

          <p
            role="alert"
            className="mt-3 text-sm leading-6 text-slate-500"
          >
            {state.error ||
              "Your student workspace could not be loaded."}
          </p>

          <button
            type="button"
            onClick={() =>
              void loadProfile(true)
            }
            className={`${PRIMARY_BUTTON} mt-6 w-full`}
          >
            <RefreshCw className="h-4 w-4" />

            Try again
          </button>

          <Link
                  prefetch={false}
            href="/login?mode=student-dashboard"
            className="mt-4 inline-flex text-sm font-semibold text-blue-700 hover:underline"
          >
            Return to sign in
          </Link>
          <Link prefetch={false} href="/student/certificates" className="mt-4 block text-sm font-semibold text-blue-700 hover:underline">Go to certificate portal</Link>
        </section>
      </main>
    );
  }

  const profile = state.profile;

  const workspace =
    deriveWorkspace(profile, now);

  const stale =
    state.updatedAt === null ||
    now - state.updatedAt > 90_000 || now < state.updatedAt;

  const actionsEnabled =
    online &&
    !stale &&
    !state.error &&
    !state.refreshing &&
    !state.restricted &&
    !workspace.restricted &&
    (workspace.active || workspace.completed);

  if (!online || workspace.restricted || (!workspace.active && !workspace.completed) || stale || state.restricted) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center p-4">
        <section className={`${PANEL} w-full max-w-md p-7 text-center`}>
          <ShieldCheck className="mx-auto h-10 w-10 text-blue-600" />
          <h1 className="mt-4 text-xl font-bold">Workspace verification required</h1>
          <p role="alert" className="mt-3 text-sm text-slate-600">
            Refresh your workspace or sign in again to confirm access.
          </p>
          <button type="button" disabled={state.loading || state.refreshing || !online}
            onClick={() => void loadProfile(true)} className={`${PRIMARY_BUTTON} mt-5 w-full`}>
            Refresh workspace
          </button>
          <Link prefetch={false} href="/login?mode=student-dashboard" className="mt-4 inline-block text-sm font-semibold text-blue-700">
            Return to sign in
          </Link>
          <Link prefetch={false} href="/student/certificates" className="mt-4 block text-sm font-semibold text-blue-700 hover:underline">Go to certificate portal</Link>
        </section>
      </main>
    );
  }

  const certificateReady = profile.certificateLookupAvailable && profile.certificateUnlocked && profile.certificateEligibilityApproved && profile.progressVerified && profile.certificateEligible && profile.completionEligible && profile.overallProgress === 100 && profile.progressBlockers.length === 0 && profile.permissions.certificates === true && profile.capabilities.certificateWorkspace === true;
  const certificateIssued = certificateReady && profile.certificateStatus === "issued" && profile.certificateWorkflow === "issued";
  const certificateAction = certificateIssued && profile.certificateCanDownload ? "Open certificate download" : certificateReady && profile.certificateCanSubmit && !certificateIssued ? "Complete certificate form" : "Open certificate center";
  const remainingDays = Math.max(0, Math.ceil(((timestamp(profile.endsAt) ?? now) - now) / DAY_MS));
  const firstName =
    profile.fullName.split(/\s+/)[0];

  const attendanceLabel =
    workspace.attendanceConfirmed
      ? "Present"
      : workspace.attendanceToday
        ? titleCase(
            workspace.attendanceToday,
          )
        : "Not confirmed";

  const pendingTasks =
    profile.assignedTasks !== null &&
    profile.approvedTasks !== null &&
    profile.approvedTasks <=
      profile.assignedTasks
      ? profile.assignedTasks -
        profile.approvedTasks
      : null;

  const scheduleStart = timestamp(profile.assessmentStartsAt);
  const scheduleEnd = timestamp(profile.assessmentEndsAt);
  const saturday = profile.assessmentScheduleVerified && scheduleStart !== null && scheduleEnd !== null && scheduleEnd > scheduleStart && formatWeekday(scheduleStart) === "Saturday" && scheduleStart >= (timestamp(profile.startedAt) ?? Infinity) && scheduleEnd <= (timestamp(profile.endsAt) ?? 0) && istDate(scheduleStart) === istDate(scheduleEnd - 1) && scheduleEnd > now ? scheduleStart : null;

  const saturdayToday =
    saturday !== null && istDate(saturday) === istDate(now);

  const codingHref =
    profile.capabilities.codingWorkspace === true
      ? "/student/coding"
      : undefined;

  const assessmentHref =
    profile.capabilities.weeklyAssessmentWorkspace === true
      ? "/student/assessment"
      : undefined;

  const projectsHref =
    profile.capabilities.projectWorkspace === true
      ? "/student/projects"
      : undefined;

  return (
    <main className="dashboard-root mx-auto min-w-0 max-w-[1600px] space-y-5 px-3 py-4 text-slate-900 sm:space-y-6 sm:px-5 sm:py-6 xl:px-6">
      <style jsx global>{`
        @keyframes dashboardEnter {
          from {
            opacity: 0;
            transform: translateY(12px);
          }

          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @keyframes dashboardFloat {
          0%,
          100% {
            transform: translateY(0);
          }

          50% {
            transform: translateY(-10px);
          }
        }

        @keyframes dashboardPulse {
          0%,
          100% {
            opacity: 0.9;
            transform: scale(1);
          }

          50% {
            opacity: 0.5;
            transform: scale(1.08);
          }
        }

        @keyframes dashboardShine {
          0% {
            transform: translateX(-150%);
          }

          100% {
            transform: translateX(350%);
          }
        }

        .dashboard-root .dashboard-enter {
          animation: dashboardEnter 0.55s
            cubic-bezier(0.22, 1, 0.36, 1)
            both;
        }

        .dashboard-root .dashboard-hover {
          transition:
            transform 220ms ease,
            box-shadow 220ms ease,
            border-color 220ms ease;
        }

        .dashboard-root .dashboard-progress {
          transition: width 900ms
            cubic-bezier(0.22, 1, 0.36, 1);
        }

        .dashboard-root .dashboard-ring {
          transition: stroke-dashoffset 900ms
            cubic-bezier(0.22, 1, 0.36, 1);
        }

        .dashboard-root .dashboard-float {
          animation: dashboardFloat 5s
            ease-in-out infinite;
        }

        .dashboard-root .dashboard-pulse {
          animation: dashboardPulse 3s
            ease-in-out infinite;
        }

        .dashboard-root .dashboard-shine {
          animation: dashboardShine 5s
            ease-in-out infinite;
        }

        @media (hover: hover) {
          .dashboard-root
            .dashboard-hover:hover {
            transform: translateY(-4px);
            border-color: #bfdbfe;
            box-shadow: 0 14px 30px
              rgba(37, 99, 235, 0.08);
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .dashboard-root *,
          .dashboard-root *::before,
          .dashboard-root *::after {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
          }
        }
      `}</style>

      <header className="dashboard-enter flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-600">
              My workspace
            </span>

            <span className="h-1 w-1 rounded-full bg-slate-300" />

            <span className="text-xs font-medium text-slate-500">
              {formatWeekday(now)}
            </span>
          </div>

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Internship overview
          </h1>

          <p className="mt-1.5 text-sm text-slate-500">
            Verified enrollment, learning records and career readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold ${
              online &&
              !state.error &&
              !stale
                ? "border-emerald-100 bg-emerald-50 text-emerald-700"
                : "border-slate-200 bg-white text-slate-500"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                online &&
                !state.error &&
                !stale
                  ? "dashboard-pulse bg-emerald-500"
                  : "bg-slate-400"
              }`}
            />

            {!online
              ? "Offline"
              : state.refreshing
                ? "Syncing"
                : state.error || stale
                  ? "Sync pending"
                  : "Connected"}
          </span>

          <button
            type="button"
            onClick={() =>
              void loadProfile(true)
            }
            disabled={
              state.refreshing || !online
            }
            className={SECONDARY_BUTTON}
          >
            <RefreshCw
              className={`h-4 w-4 ${
                state.refreshing
                  ? "animate-spin"
                  : ""
              }`}
            />

            <span className="hidden sm:inline">
              Refresh
            </span>
          </button>
        </div>
      </header>

      {(state.error || !online || stale) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3"
        >
          <p className="text-xs leading-5 text-amber-800">
            {!online
              ? "You are offline. Reconnect to verify your workspace."
              : state.error ||
                "Your workspace information needs to be synchronized."}
          </p>

          <button
            type="button"
            onClick={() =>
              void loadProfile(true)
            }
            disabled={
              state.refreshing || !online
            }
            className="text-xs font-bold text-amber-800 underline underline-offset-4 disabled:opacity-50"
          >
            Retry
          </button>
        </div>
      )}

      <section className="dashboard-enter relative isolate overflow-hidden rounded-[28px] bg-gradient-to-br from-[#08142e] via-[#10265c] to-[#1748a8] p-5 text-white shadow-[0_15px_35px_rgba(15,40,100,0.15)] sm:p-7 xl:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
        >
          <div className="dashboard-float absolute -right-16 -top-24 h-80 w-80 rounded-full border border-white/10" />

          <div className="absolute -right-8 -top-16 h-64 w-64 rounded-full border border-white/10" />

          <div className="dashboard-pulse absolute -bottom-32 right-1/4 h-80 w-80 rounded-full bg-blue-400/20 blur-3xl" />

          <div className="absolute -left-24 -top-28 h-64 w-64 rounded-full bg-cyan-400/10 blur-3xl" />

          <div className="dashboard-shine absolute inset-y-0 left-0 w-1/3 skew-x-[-20deg] bg-gradient-to-r from-transparent via-white/[0.025] to-transparent" />
        </div>

        <div className="relative grid items-center gap-7 xl:grid-cols-[minmax(0,1fr)_290px]">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-blue-100">
              <Sparkles className="h-3.5 w-3.5 text-cyan-300" />

              CyberNet Internship Program
            </span>

            <h2 className="mt-5 break-words text-3xl font-bold tracking-tight sm:text-4xl xl:text-[42px]">
              {greeting(now)}, {firstName}!
            </h2>

            <p className="mt-3 max-w-xl text-sm leading-7 text-blue-100/80">
              Keep building your skills, take on new challenges and make meaningful progress in your internship.
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium">
                <Code2 className="h-4 w-4 text-cyan-300" />

                {profile.domain ||
                  "Internship workspace"}
              </span>

              {workspace.currentDay !== null &&
                workspace.duration !== null && (
                  <span className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium">
                    <Zap className="h-4 w-4 text-amber-300" />

                    Day {workspace.currentDay} of{" "}
                    {workspace.duration}
                  </span>
                )}

              {profile.internId && (
                <span className="inline-flex items-center gap-2 break-all rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" />

                  {profile.internId}
                </span>
              )}
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              {workspace.canOpenTasks &&
              actionsEnabled ? (
                <Link
                  prefetch={false}
                  href="/student/tasks"
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-blue-950 shadow-lg transition hover:bg-blue-50 active:scale-[0.98]"
                >
                  Continue learning

                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : (
                <span className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-3 text-xs font-semibold text-blue-100">
                  <LockKeyhole className="h-4 w-4" />

                  Training access unavailable
                </span>
              )}

              {workspace.canOpenProgress &&
                actionsEnabled && (
                  <Link
                  prefetch={false}
                    href="/student/progress"
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
                  >
                    <Activity className="h-4 w-4" />

                    My progress
                  </Link>
                )}
            </div>
          </div>

          <div className="rounded-[24px] border border-white/15 bg-white/[0.09] p-5 backdrop-blur-xl">
            <div className="flex items-center justify-between gap-2">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10">
                <CalendarDays className="h-5 w-5 text-blue-200" />
              </span>

              <span className="text-[10px] font-medium uppercase tracking-wider text-blue-200">
                Today
              </span>
            </div>

            <p className="mt-4 text-xs font-medium text-blue-200">
              Daily attendance
            </p>

            <div className="mt-2 flex items-center gap-2.5">
              {workspace.attendanceConfirmed ? (
                <CheckCircle2 className="h-6 w-6 text-emerald-300" />
              ) : (
                <Clock3 className="h-6 w-6 text-blue-200" />
              )}

              <h3 className="text-xl font-bold">
                {attendanceLabel}
              </h3>
            </div>

            <p className="mt-2 text-xs text-blue-200/80">
              {formatDate(now)}
            </p>

            <div className="my-4 h-px bg-white/10" />

            <p className="text-xs leading-5 text-blue-100/80">
              {workspace.attendanceConfirmed
                ? `Recorded at ${formatTime(
                    profile.attendanceMarkedAt,
                  )} IST`
                : "Waiting for today's attendance record."}
            </p>

            <button
              type="button"
              onClick={() =>
                void loadProfile(true)
              }
              disabled={
                state.refreshing || !online
              }
              className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-white/90 transition hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  state.refreshing
                    ? "animate-spin"
                    : ""
                }`}
              />

              Check attendance
            </button>
          </div>
        </div>
      </section>

      <section aria-label="Internship plan" className={`${PANEL} p-5 sm:p-6`}>
        <SectionHeading title="Your internship plan" description="Verified enrollment and internship timeline · Plan pricing is the standard enrollment fee; payment verification is server-controlled." icon={Layers3} />
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "Selected plan", value: profile.planCode ? `${PLANS[profile.planCode].days} days · ₹${PLANS[profile.planCode].amount.toLocaleString("en-IN")}` : "Unavailable" },
            { label: "Start date", value: formatDate(profile.startedAt) },
            { label: "End date", value: formatDate(profile.endsAt) },
            { label: "Remaining days", value: String(remainingDays) },
          ].map(item => <div key={item.label} className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-xs text-slate-500">{item.label}</p><p className="mt-2 text-lg font-bold text-slate-900">{item.value}</p></div>)}
        </div>
        <div className="mt-5 flex flex-wrap gap-2"><StatusTag value="Main Admin approved" positive /><StatusTag value="Payment verified" positive /><StatusTag value="Selection assessment passed" positive /><StatusTag value="Student Operations approved" positive /><StatusTag value={workspace.completed ? "Completed" : "Active internship"} positive /></div>
      </section>
      <section
        aria-label="Performance metrics"
        className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4"
      >
        <MetricCard
          label="Overall learning progress"
          value={displayNumber(
            profile.learningProgress,
            "%",
          )}
          detail="Synchronized learning record"
          icon={TrendingUp}
          tone="blue"
          progress={profile.learningProgress}
          delay={80}
        />

        <MetricCard
          label="Tasks completed"
          value={displayRatio(
            profile.approvedTasks,
            profile.assignedTasks,
          )}
          detail="Approved practical assignments"
          icon={BookOpenCheck}
          tone="green"
          progress={profile.taskProgress}
          delay={140}
        />

        <MetricCard
          label="Attendance"
          value={displayNumber(
            profile.attendancePercentage,
            "%",
          )}
          detail={
            profile.presentDays !== null
              ? `${profile.presentDays} recorded present days`
              : "Daily participation record"
          }
          icon={CalendarDays}
          tone="violet"
          progress={
            profile.attendancePercentage
          }
          delay={200}
        />

        <MetricCard
          label="Coding challenges"
          value={displayRatio(
            profile.codingCompleted,
            profile.codingAssigned,
          )}
          detail="Evaluated programming practice"
          icon={Code2}
          tone="orange"
          delay={260}
        />
      </section>

      <section className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <article
          className={`${PANEL} dashboard-enter p-4 sm:p-6`}
          style={{
            animationDelay: "180ms",
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <SectionHeading
              title="Today's work"
              description="Published domain and plan-specific activities for your current internship day."
              icon={Target}
            />

            {workspace.canOpenTasks &&
              actionsEnabled && (
                <Link
                  prefetch={false}
                  href="/student/tasks"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
                >
                  View all tasks

                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
          </div>

          <div className="mt-6 grid grid-cols-3 gap-2.5">
            {[
              {
                label: "Assigned",
                value: profile.assignedTasks,
                color: "text-blue-700",
                background: "bg-blue-50",
              },
              {
                label: "Submitted",
                value: profile.submittedTasks,
                color: "text-violet-700",
                background: "bg-violet-50",
              },
              {
                label: "Approved",
                value: profile.approvedTasks,
                color: "text-emerald-700",
                background: "bg-emerald-50",
              },
            ].map((item) => (
              <div
                key={item.label}
                className={`rounded-xl p-3 sm:p-4 ${item.background}`}
              >
                <p className="text-[11px] font-medium text-slate-600">
                  {item.label}
                </p>

                <p
                  className={`mt-2 text-xl font-bold ${item.color}`}
                >
                  <AnimatedNumber
                    value={item.value}
                  />
                </p>
              </div>
            ))}
          </div>

          <div className="mt-5 space-y-3">
            {profile.todayTasks.length > 0 ? (
              profile.todayTasks
                .slice(0, 4)
                .map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                  />
                ))
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-7 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-blue-600 shadow-sm">
                  <BookOpenCheck className="h-6 w-6" />
                </span>

                <h3 className="mt-4 text-sm font-bold text-slate-800">
                  {profile.taskFeedAvailable
                    ? "No tasks listed for today"
                    : "Your daily task workspace"}
                </h3>

                <p className="mx-auto mt-2 max-w-sm text-xs leading-6 text-slate-500">
                  {profile.taskFeedAvailable
                    ? "Check your task workspace for existing assignments and submission updates."
                    : "The published task feed could not be verified. Refresh or open your task workspace to check assignments."}
                </p>

                {workspace.canOpenTasks &&
                  actionsEnabled && (
                    <Link
                  prefetch={false}
                      href="/student/tasks"
                      className={`${PRIMARY_BUTTON} mt-4`}
                    >
                      Open daily tasks

                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  )}
              </div>
            )}
          </div>

          {profile.taskFeedAvailable && (profile.taskFeedTruncated || profile.todayTasks.length > 4) && (
            <p className="mt-3 text-xs text-slate-500">Showing {Math.min(4, profile.todayTasks.length)} published tasks{profile.taskFeedTotal !== null ? ` of ${profile.taskFeedTotal}` : ""}. Open daily tasks for the full list.</p>
          )}
          {pendingTasks !== null && (
            <div className="mt-4 flex items-center gap-2 rounded-xl bg-blue-50 px-3.5 py-3">
              <Activity className="h-4 w-4 shrink-0 text-blue-600" />

              <p className="text-xs leading-5 text-blue-800">
                {pendingTasks === 0
                  ? "All recorded assignments have been approved."
                  : `${pendingTasks} recorded assignments are not yet approved.`}
              </p>
            </div>
          )}
        </article>

        <article
          className={`${PANEL} dashboard-enter p-4 sm:p-6`}
          style={{
            animationDelay: "240ms",
          }}
        >
          <SectionHeading
            title="My performance"
            description={profile.progressVerified ? "Verified module records; attendance reflects synchronized records." : "Verified overall progress is currently unavailable."}
            icon={Activity}
          />

          <div className="mt-5 flex flex-col items-center gap-5 sm:flex-row xl:flex-col 2xl:flex-row">
            <ProgressRing
              value={profile.overallProgress}
            />

            <div className="w-full min-w-0 flex-1 space-y-4">
              <ProgressBar
                label="Learning"
                value={profile.learningProgress}
                color="bg-blue-600"
              />

              <ProgressBar
                label="Practical tasks"
                value={profile.taskProgress}
                color="bg-emerald-500"
              />

              <ProgressBar
                label="Attendance"
                value={
                  profile.attendancePercentage
                }
                color="bg-violet-500"
              />

              <ProgressBar label="Weekly assessment completion" value={profile.weeklyCompletion} color="bg-blue-500" />
              <ProgressBar
                label="Project work"
                value={profile.projectProgress}
                color="bg-amber-500"
              />
            </div>
          </div>

          <div className="mt-6 flex items-start gap-3 rounded-2xl bg-slate-50 p-4">
            <TrendingUp className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />

            <div>
              <p className="text-sm font-semibold text-slate-800">
                Build consistency
              </p>

              <p className="mt-1 text-xs leading-5 text-slate-500">
                Complete your practical work and keep track of reviewed submissions.
              </p>
            </div>
          </div>

          {workspace.canOpenProgress &&
            actionsEnabled && (
              <Link
                  prefetch={false}
                href="/student/progress"
                className={`${SECONDARY_BUTTON} mt-5 w-full`}
              >
                View detailed performance

                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
        </article>
      </section>

      <section className="dashboard-enter">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-blue-600">
              Skill development
            </p>

            <h2 className="mt-1.5 text-xl font-bold tracking-tight text-slate-950">
              Your training workspace
            </h2>

            <p className="mt-1.5 text-xs leading-5 text-slate-500 sm:text-sm">
              Develop practical skills through structured internship activities.
            </p>
          </div>

          <Layers3 className="hidden h-6 w-6 text-slate-400 sm:block" />
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          <TrainingCard
            title="Daily practical tasks"
            description="Work on domain-specific assignments and submit your solutions for review."
            value={
              profile.approvedTasks !== null
                ? `${profile.approvedTasks} approved assignments`
                : "Assignment workspace"
            }
            icon={BookOpenCheck}
            tone="blue"
            href="/student/tasks"
            enabled={
              actionsEnabled &&
              workspace.canOpenTasks
            }
            delay={80}
          />

          <TrainingCard
            title="Coding practice"
            description={profile.codeExecutionAvailable ? "Improve problem-solving skills with structured programming challenges." : "Browse programming challenges. Secure code execution is not currently available."}
            value={
              profile.codingCompleted !== null
                ? `${profile.codingCompleted} evaluated challenges`
                : "Programming workspace"
            }
            icon={Code2}
            tone="violet"
            href={codingHref}
            enabled={
              actionsEnabled &&
              workspace.active &&
              profile.permissions.coding === true &&
              Boolean(codingHref)
            }
            delay={140}
          />

          <TrainingCard
            title="Weekly assessments"
            description="Domain-wise Saturday assessments: 30 MCQs, 15 minutes, one attempt. Results are score-only."
            value={
              profile.weeklyAssessmentsCompleted !==
              null
                ? `${profile.weeklyAssessmentsCompleted} assessments completed`
                : "Saturday evaluation"
            }
            icon={GraduationCap}
            tone="orange"
            href={assessmentHref}
            enabled={
              actionsEnabled &&
              workspace.active &&
              profile.permissions.assessments ===
                true &&
              Boolean(assessmentHref)
            }
            delay={200}
          />

          <TrainingCard
            title="Internship projects"
            description="Apply your technical skills to practical projects and reviewed deliverables."
            value={
              profile.projectStatus
                ? titleCase(
                    profile.projectStatus,
                  )
                : "Project workspace"
            }
            icon={BriefcaseBusiness}
            tone="green"
            href={projectsHref}
            enabled={
              actionsEnabled &&
              workspace.active &&
              profile.permissions.projects ===
                true &&
              Boolean(projectsHref)
            }
            delay={260}
          />
          <TrainingCard
            title="Placement preparation"
            description="Explore eligible opportunities and track applications in your placement workspace."
            value="Placement opportunities"
            icon={BriefcaseBusiness}
            tone="blue"
            href="/student/placement"
            enabled={actionsEnabled && workspace.active &&
              profile.permissions.placement === true &&
              profile.capabilities.placementWorkspace === true}
            delay={320}
          />
        </div>
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <article className={`${PANEL} dashboard-enter p-5 sm:p-6`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionHeading
              title="Weekly assessment"
              description="30 MCQs · 15 minutes · One attempt · Saturday IST · No passing threshold"
              icon={GraduationCap}
            />

            <StatusTag
              value={
                saturdayToday
                  ? (scheduleStart !== null && now >= scheduleStart ? "Saturday window" : "Opens today")
                  : saturday === null ? "Not scheduled" : "Upcoming Saturday"
              }
            />
          </div>

          <div className="mt-5 flex items-center gap-4 rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 to-white p-4">
            {saturday !== null && <div className="flex h-[76px] w-[70px] shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl border border-blue-100 bg-white shadow-sm">
              <div className="w-full bg-blue-600 py-1 text-center text-[10px] font-bold uppercase tracking-wider text-white">
                {new Intl.DateTimeFormat(
                  "en-IN",
                  {
                    month: "short",
                    timeZone: TIME_ZONE,
                  },
                ).format(saturday ?? now)}
              </div>

              <span className="flex flex-1 items-center text-2xl font-black text-blue-700">
                {new Intl.DateTimeFormat(
                  "en-IN",
                  {
                    day: "numeric",
                    timeZone: TIME_ZONE,
                  },
                ).format(saturday ?? now)}
              </span>
            </div>}

            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900">
                Saturday assessment schedule
              </h3>

              <p className="mt-1.5 text-xs text-slate-600">
                {saturday === null ? "Schedule not available" : formatDate(saturday)}
              </p>

              <p className="mt-2 text-xs leading-5 text-slate-500">
                {saturday !== null && scheduleEnd !== null ? `${formatTime(saturday)} – ${formatTime(scheduleEnd)} IST. ` : ""}{profile.assessmentAttemptAvailable ? "Open the assessment workspace to confirm eligibility." : "The assessment workspace verifies availability and attempt eligibility."}
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">
                Assessments completed
              </p>

              <p className="mt-2 text-xl font-bold text-slate-950">
                <AnimatedNumber
                  value={
                    profile.weeklyAssessmentsCompleted
                  }
                />
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">
                Required assessments
              </p>

              <p className="mt-2 text-xl font-bold text-slate-950">
                <AnimatedNumber
                  value={
                    profile.weeklyAssessmentsAssigned
                  }
                />
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            <ProgressBar label="Assessment completion" value={profile.weeklyCompletion} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                { label: "Correct answers", value: displayNumber(profile.weeklyCorrect) },
                { label: "Incorrect answers", value: displayNumber(profile.weeklyIncorrect) },
                { label: "Unanswered", value: displayNumber(profile.weeklyUnanswered) },
                { label: "Accuracy", value: displayNumber(profile.weeklyAccuracy, "%") },
                { label: "Missed assessments", value: displayNumber(profile.weeklyMissed) },
              ].map(item => <div key={item.label} className="rounded-xl border border-slate-100 bg-slate-50 p-3"><p className="text-xs text-slate-500">{item.label}</p><p className="mt-2 text-lg font-bold text-slate-900">{item.value}</p></div>)}
            </div>
            <p className="text-xs leading-5 text-slate-500">Completion and accuracy are tracked separately. Weekly scores do not determine pass or fail. Missing verified records are shown as unavailable.</p>
          </div>
          {actionsEnabled &&
          workspace.active &&
          profile.permissions.assessments ===
            true &&
          assessmentHref ? (
            <Link
                  prefetch={false}
              href={assessmentHref}
              className={`${PRIMARY_BUTTON} mt-5 w-full`}
            >
              Open assessment workspace

              <ArrowRight className="h-4 w-4" />
            </Link>
          ) : (
            <div className="mt-5 flex items-center gap-2 text-xs text-slate-500">
              <LockKeyhole className="h-4 w-4" />

              Assessment access is not currently available.
            </div>
          )}
        </article>

        <article className={`${PANEL} dashboard-enter p-5 sm:p-6`}>
          <SectionHeading
            title="Attendance overview"
            description="Your recorded daily participation."
            icon={CalendarDays}
          />

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-emerald-50 p-4">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />

              <p className="mt-3 text-xs font-medium text-emerald-700">
                Present days
              </p>

              <p className="mt-1 text-2xl font-bold text-emerald-800">
                <AnimatedNumber
                  value={profile.presentDays}
                />
              </p>
            </div>

            <div className="rounded-2xl bg-slate-50 p-4">
              <CalendarDays className="h-5 w-5 text-slate-500" />

              <p className="mt-3 text-xs font-medium text-slate-600">
                Absent days
              </p>

              <p className="mt-1 text-2xl font-bold text-slate-800">
                <AnimatedNumber
                  value={profile.absentDays}
                />
              </p>
            </div>
          </div>

          <div className="mt-5">
            <ProgressBar
              label="Attendance performance"
              value={
                profile.attendancePercentage
              }
              color="bg-emerald-500"
            />
          </div>

          <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3.5">
            <div>
              <p className="text-xs font-semibold text-slate-700">
                Today&apos;s record
              </p>

              <p className="mt-1 text-[11px] text-slate-500">
                {formatDate(now)}
              </p>
            </div>

            <StatusTag
              value={attendanceLabel}
              positive={
                workspace.attendanceConfirmed
              }
            />
          </div>

          <button
            type="button"
            onClick={() =>
              void loadProfile(true)
            }
            disabled={
              state.refreshing || !online
            }
            className={`${SECONDARY_BUTTON} mt-5 w-full`}
          >
            <RefreshCw
              className={`h-4 w-4 ${
                state.refreshing
                  ? "animate-spin"
                  : ""
              }`}
            />

            Refresh attendance
          </button>
        </article>
      </section>

      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <article className={`${PANEL} dashboard-enter relative overflow-hidden p-5 sm:p-6`}>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full bg-amber-50 blur-2xl"
          />

          <div className="relative">
            <div className="flex items-start justify-between gap-4">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                <Award className="h-7 w-7" />
              </span>

              <StatusTag value={!profile.certificateLookupAvailable ? "Status unavailable" : certificateIssued ? "Issued" : certificateReady ? "Approved" : "Pending eligibility"} positive={certificateReady && actionsEnabled} />
            </div>
            <h2 className="mt-5 text-lg font-bold text-slate-950">Your internship certificate</h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">Complete your internship duration and all required activities. Main Admin approval is required before certificate form access and final issuance.</p>
            <div className="mt-5"><ProgressBar label="Verified overall completion" value={profile.overallProgress} /></div>
            <dl className="mt-5 grid grid-cols-2 gap-3">
              {[
                { label: "Eligibility", value: !profile.certificateLookupAvailable ? "Unavailable" : certificateReady ? "Approved" : profile.progressVerified && profile.certificateEligible ? "Awaiting approval" : "Not confirmed" },
                { label: "Form status", value: profile.certificateLookupAvailable ? titleCase(profile.certificateFormStatus) : "Unavailable" },
                { label: "Certificate status", value: profile.certificateLookupAvailable ? titleCase(profile.certificateStatus) : "Unavailable" },
                { label: "Email delivery", value: certificateIssued ? titleCase(profile.certificateEmailStatus) : "Not issued" },
                ...(certificateIssued ? [{ label: "Certificate ID", value: profile.certificateId || "Unavailable" }, { label: "Issue date", value: formatDate(profile.certificateIssueDate) }] : []),
              ].map(item => <div key={item.label} className="min-w-0 rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">{item.label}</dt><dd className="mt-1 break-words text-sm font-semibold text-slate-900">{item.value}</dd></div>)}
            </dl>
            {actionsEnabled && workspace.canOpenCertificate ? <Link prefetch={false} href="/student/certificates" className={`${PRIMARY_BUTTON} mt-5`}>{certificateAction}<ArrowRight className="h-4 w-4" /></Link> : <p className="mt-5 text-xs text-slate-500">Certificate portal access is currently unavailable.</p>}
            <p className="mt-3 text-xs leading-5 text-slate-500">Certificate forms and downloads require a separate authenticated student portal session. Training access is not extended after the internship ends.</p>
          </div>
        </article>

        <article className={`${PANEL} dashboard-enter p-5 sm:p-6`}>
          <SectionHeading
            title="Quick access"
            description="Everything you need for your workspace."
            icon={Zap}
          />

          <div className="mt-5 space-y-2.5">
            {[
              {
                title: "My profile",
                detail:
                  "Manage your student information",
                href: "/student/profile",
                icon: UserRound,
                enabled: actionsEnabled && profile.permissions.profile === true,
              },
              {
                title: "Learning progress",
                detail:
                  "Review your performance records",
                href: "/student/progress",
                icon: Activity,
                enabled:
                  actionsEnabled &&
                  workspace.canOpenProgress,
              },
              {
                title: "Daily assignments",
                detail:
                  "Access practical internship work",
                href: "/student/tasks",
                icon: BookOpenCheck,
                enabled:
                  actionsEnabled &&
                  workspace.canOpenTasks,
              },
              {
                title: "Certificate center",
                detail:
                  "Your internship achievement",
                href: "/student/certificates",
                icon: Award,
                enabled:
                  actionsEnabled &&
                  workspace.canOpenCertificate,
              },
            ].map((item) => {
              const Icon = item.icon;

              const content = (
                <>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-blue-600 shadow-sm">
                    <Icon className="h-4 w-4" />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-800">
                      {item.title}
                    </span>

                    <span className="mt-1 block text-[11px] leading-5 text-slate-500">
                      {item.detail}
                    </span>
                  </span>

                  {item.enabled ? (
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                  ) : (
                    <LockKeyhole className="h-4 w-4 shrink-0 text-slate-400" />
                  )}
                </>
              );

              const className =
                "flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/80 p-3 transition";

              return item.enabled ? (
                <Link
                  prefetch={false}
                  key={item.title}
                  href={item.href}
                  className={`${className} hover:border-blue-100 hover:bg-blue-50`}
                >
                  {content}
                </Link>
              ) : (
                <div
                  key={item.title}
                  className={`${className} opacity-65`}
                >
                  {content}
                </div>
              );
            })}
          </div>
        </article>
      </section>

      <section className="dashboard-enter flex flex-col gap-4 rounded-[22px] border border-blue-100 bg-gradient-to-r from-blue-50 to-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-blue-600 shadow-sm">
            <CircleHelp className="h-6 w-6" />
          </span>

          <div>
            <h2 className="text-sm font-bold text-slate-950">
              Need help with your internship?
            </h2>

            <p className="mt-1 text-xs leading-6 text-slate-500">
              Connect with the support team for assistance with your tasks, learning activities or workspace.
            </p>
          </div>
        </div>

        <a
          href="mailto:cybernet.tech.india@gmail.com"
          className={`${PRIMARY_BUTTON} shrink-0`}
        >
          Get support

          <ArrowRight className="h-4 w-4" />
        </a>
      </section>

      <footer className="flex flex-col gap-3 border-t border-slate-200 py-4 text-[11px] text-slate-500 sm:flex-row sm:items-center sm:justify-between">
        <span>
          CyberNet Technology · Student Workspace
        </span>

        <span className="inline-flex items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />

          {state.updatedAt
            ? `Last synchronized ${formatTime(
                state.updatedAt,
              )} IST`
            : "Synchronization pending"}
        </span>
      </footer>
    </main>
  );
}