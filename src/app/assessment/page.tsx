"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  FileQuestion,
  GraduationCap,
  LoaderCircle,
  Maximize,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  XCircle,
} from "lucide-react";

const CONFIG = Object.freeze({
  questionCount: 90,
  easyCount: 30,
  mediumCount: 30,
  hardCount: 30,
  totalMarks: 90,
  durationMinutes: 90,
});

type Screen = "loading" | "instructions" | "assessment" | "submitting" | "result" | "error";

type Difficulty = "easy" | "medium" | "hard";

type Option = {
  id: string;
  text: string;
};

type Question = {
  id: string;
  question: string;
  options: Option[];
  difficulty: Difficulty;
  order: number;
};

type AnswerMap = Record<string, string>;

type AssessmentInfo = {
  id: string;
  title: string;
  domain: string;
  questionCount: number;
  totalMarks: number;
  durationMinutes: number;
  passingPercentage: number;
  passingMarks: number;
};

type Attempt = {
  attemptId: string;
  status: string;
  questions: Question[];
  answers: AnswerMap;
  deadline: string;
  startedAt: string;
};

type InternshipPlan = {
  id: string;
  name: string;
  durationMonths: number;
  durationDays: number;
  price: number;
  amountInPaise: number;
};

type InternshipFlow = {
  canContinueToInternship: boolean;
  applicantNextPath: string;
  applicantJourneyStage: string;
  eligible: boolean;
  selectionAllowed: boolean;
  checkoutAllowed: boolean;
  paymentVerified: boolean;
  paymentRequired: boolean;
  operationsApprovalRequired: boolean;
  nextStep: string;
  plans: InternshipPlan[];
  selectionDeadlineAt: string;
  paymentRetryDeadlineAt: string;
  checkoutExpiresAt: string;
  retryPaymentAllowed: boolean;
  resumeCheckoutAllowed: boolean;
  paymentRecoveryRequired: boolean;
  reviewReady: boolean;
  operationsApprovalStatus: string;
  selectedPlanCode: string;
};

type AssessmentResult = {
  status: string;
  score: number | null;
  percentage: number | null;
  passed: boolean;
  message: string;
};

type ApiResponse = {
  success?: boolean;
  message?: string;
  error?: string | { message?: string; code?: string };
  data?: Record<string, unknown>;
  attempt?: unknown;
  assessment?: unknown;
  student?: unknown;
  result?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return {};
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string" || typeof value === "number") {
    return String(value).trim();
  }

  return fallback;
}

function asNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalizeDifficulty(value: unknown): Difficulty {
  const difficulty = asString(value).toLowerCase();

  if (!["easy", "medium", "hard"].includes(difficulty)) throw new Error("Invalid question difficulty.");
  if (difficulty === "medium") return "medium";
  if (difficulty === "hard") return "hard";

  return "easy";
}

function normalizeOptions(value: unknown): Option[] {
  return asArray(value)
    .map((item, index) => {
      const raw = asRecord(item);
      const fallbackId = String.fromCharCode(65 + index);

      if (typeof item === "string") {
        return {
          id: fallbackId,
          text: item.trim(),
        };
      }

      return {
        id: asString(raw.optionId ?? raw.id ?? raw.key, fallbackId),
        text: asString(raw.text ?? raw.label ?? raw.value ?? raw.option),
      };
    })
    .filter((option) => option.text.length > 0);
}

function normalizeQuestion(value: unknown, index: number): Question {
  const raw = asRecord(value);

  return {
    id: asString(
      raw.questionId ?? raw.id ?? raw._id,
      "",
    ),
    question: asString(
      raw.question ?? raw.questionText ?? raw.text,
      "",
    ),
    options: normalizeOptions(raw.options ?? raw.choices),
    difficulty: normalizeDifficulty(raw.difficulty ?? raw.section),
    order: asNumber(raw.order, index + 1),
  };
}

function normalizeAnswers(value: unknown): AnswerMap {
  const result: AnswerMap = Object.create(null) as AnswerMap;

  if (Array.isArray(value)) {
    for (const item of value) {
      const answer = asRecord(item);
      const questionId = asString(answer.questionId);
      const selected = asString(answer.answer ?? answer.selectedOption);

      if (questionId && selected) {
        result[questionId] = selected;
      }
    }

    return result;
  }

  const raw = asRecord(value);

  for (const [questionId, answer] of Object.entries(raw)) {
    const selected = asString(answer);

    if (questionId && selected) {
      result[questionId] = selected;
    }
  }

  return result;
}

function extractStudentDomain(studentValue: unknown): string {
  const student = asRecord(studentValue);
  const internship = asRecord(
    student.assignedInternship ??
      student.internship ??
      student.internshipDetails ??
      student.internshipTrack,
  );
  const application = asRecord(student.application);
  const candidates = [
    student.applicationDomain,
    student.domain,
    student.domainName,
    student.domainTitle,
    student.domainKey,
    student.assignedDomain,
    student.internshipDomain,
    student.selectedDomain,
    student.internshipTrackName,
    student.internshipTrack,
    internship.domain,
    internship.domainName,
    internship.title,
    internship.name,
    internship.track,
    application.domain,
    application.domainName,
    application.selectedDomain,
  ];

  for (const candidate of candidates) {
    const value = asString(candidate);
    if (value && !["assigned domain", "not assigned", "unknown"].includes(value.toLowerCase())) {
      return value;
    }
  }

  return "";
}

function normalizeAssessment(value: unknown, fallbackDomain = ""): AssessmentInfo {
  const raw = asRecord(value);
  const internship = asRecord(
    raw.internship ?? raw.internshipTrack ?? raw.assignedInternship,
  );

  const passingPercentage = asNumber(raw.passingPercentage ?? raw.passingScore, NaN);
  const passingMarks = asNumber(raw.passingMarks, Math.ceil(CONFIG.totalMarks * passingPercentage / 100));
  return {
    id: asString(raw.assessmentId ?? raw.id ?? raw._id),
    title: asString(raw.title ?? raw.name, "Technical Assessment"),
    domain: asString(
      raw.domain ?? raw.domainName ?? raw.domainKey ?? raw.trackName ??
        internship.domain ?? internship.domainName ?? internship.name,
      fallbackDomain || "Domain not assigned",
    ),
    questionCount: asNumber(raw.questionCount ?? raw.mcqCount ?? raw.totalQuestions, CONFIG.questionCount),
    totalMarks: asNumber(raw.totalMarks ?? raw.totalMarksAvailable, CONFIG.totalMarks),
    durationMinutes: asNumber(raw.durationMinutes ?? raw.totalDurationMinutes, CONFIG.durationMinutes),
    passingPercentage: Number.isFinite(passingPercentage) ? passingPercentage : passingMarks / CONFIG.totalMarks * 100,
    passingMarks,
  };
}

function normalizeAttempt(value: unknown): Attempt | null {
  if (!value || typeof value !== "object") return null;

  const raw = asRecord(value);
  const timing = asRecord(raw.timing);

  const questions = asArray(raw.questions)
    .map(normalizeQuestion)
    .sort((a, b) => {
      const rank: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };
      return rank[a.difficulty] - rank[b.difficulty] || a.order - b.order;
    });

  const answers = normalizeAnswers(raw.answers ?? raw.mcqAnswers);
  const validAnswers = Object.fromEntries(questions.flatMap(q => q.options.some(o => o.id === answers[q.id]) ? [[q.id, answers[q.id]]] : []));
  return {
    attemptId: asString(raw.attemptId ?? raw.id),
    status: asString(raw.status, "in-progress").toLowerCase(),
    questions,
    answers: validAnswers,
    deadline: asString(
      raw.deadline ?? raw.finalDeadline ?? timing.finalDeadline,
    ),
    startedAt: asString(raw.startedAt ?? raw.createdAt),
  };
}

function validateAttempt(attempt: Attempt): void {
  if (!attempt.attemptId || !Number.isFinite(Date.parse(attempt.deadline)) ||
      attempt.questions.length !== CONFIG.questionCount ||
      new Set(attempt.questions.map(q => q.id)).size !== CONFIG.questionCount ||
      ["easy", "medium", "hard"].some(d => attempt.questions.filter(q => q.difficulty === d).length !== 30) ||
      attempt.questions.some(q => !q.id || !q.question || q.options.length !== 4 ||
        new Set(q.options.map(o => o.id)).size !== 4 || q.options.some(o => !o.id || !o.text))) {
    throw new Error("The server returned an invalid assessment attempt. Please contact support.");
  }
}

function validateAssessment(info: AssessmentInfo, domain: string): void {
  const key = (v: string) => v.normalize("NFKC").trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150);
  if (!info.id || !domain || key(info.domain) !== key(domain) ||
      info.questionCount !== CONFIG.questionCount || info.totalMarks !== CONFIG.totalMarks ||
      info.durationMinutes !== CONFIG.durationMinutes ||
      !Number.isInteger(info.passingMarks) || info.passingMarks < 1 || info.passingMarks > CONFIG.totalMarks ||
      !Number.isFinite(info.passingPercentage) || info.passingPercentage <= 0 || info.passingPercentage > 100 ||
      Math.ceil(info.passingPercentage * CONFIG.totalMarks / 100 - 1e-9) !== info.passingMarks) {
    throw new Error("Your assigned assessment configuration could not be verified. Please contact support.");
  }
}

function getErrorMessage(payload: unknown, fallback: string): string {
  const root = asRecord(payload);
  const error = asRecord(root.error);

  return asString(
    root.message ?? error.message ?? root.error,
    fallback,
  );
}

async function parseResponse(response: Response): Promise<ApiResponse> {
  try {
    return (await response.json()) as ApiResponse;
  } catch {
    return {};
  }
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remaining = safe % 60;

  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
  }

  return `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
}

function isAnswered(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeInternshipFlow(value: unknown): InternshipFlow | null {
  if (!value || typeof value !== "object") return null;

  const raw = asRecord(value);
  if (typeof raw.eligible !== "boolean" && typeof raw.paymentVerified !== "boolean") return null;
  const rawPlans = asArray(raw.plans);
  const plans = rawPlans
    .map((item) => {
      const plan = asRecord(item);
      const id = asString(plan.id ?? plan.planId ?? plan.planCode ?? plan.key ?? plan.code).toUpperCase();
      
      const amountInPaise = asNumber(
        plan.amountInPaise ?? plan.priceInPaise ?? plan.amount,
        0,
      );
      const priceValue = asNumber(plan.price ?? plan.priceInRupees, amountInPaise / 100);
      return {
        id: id,
        name: asString(plan.name ?? plan.title ?? plan.label ?? plan.duration, ""),
        durationMonths: asNumber(plan.durationMonths ?? plan.months, 0),
        durationDays: asNumber(plan.durationDays ?? plan.days, 0),
        price: priceValue,
        amountInPaise: amountInPaise || Math.round(priceValue * 100),
      };
    })
    .filter((plan) => Boolean(plan.id && plan.name && plan.durationDays > 0 && plan.amountInPaise > 0));

  return {
    canContinueToInternship: raw.canContinueToInternship === true || (raw.canContinueToInternship === undefined && raw.selectionAllowed === true),
    applicantNextPath: asString(raw.applicantNextPath),
    applicantJourneyStage: asString(raw.applicantJourneyStage),
    eligible: raw.eligible === true,
    selectionAllowed: raw.eligible === true && raw.selectionAllowed === true && raw.paymentVerified !== true,
    checkoutAllowed: raw.eligible === true && raw.checkoutAllowed === true && raw.paymentVerified !== true,
    paymentVerified: raw.paymentVerified === true,
    paymentRequired: raw.paymentRequired === true,
    operationsApprovalRequired: raw.operationsApprovalRequired !== false,
    nextStep: asString(raw.nextStep, "assessment-required"),
    plans,
    selectionDeadlineAt: asString(raw.selectionDeadlineAt),
    paymentRetryDeadlineAt: asString(raw.paymentRetryDeadlineAt),
    checkoutExpiresAt: asString(raw.checkoutExpiresAt),
    retryPaymentAllowed: raw.retryPaymentAllowed === true,
    resumeCheckoutAllowed: raw.resumeCheckoutAllowed === true,
    paymentRecoveryRequired: raw.paymentRecoveryRequired === true,
    reviewReady: raw.reviewReady === true,
    operationsApprovalStatus: asString(raw.operationsApprovalStatus),
    selectedPlanCode: asString(raw.selectedPlanCode),
  };
}

function extractInternshipFlow(...values: unknown[]): InternshipFlow | null {
  for (const value of values) {
    const record = asRecord(value);
    const nested = normalizeInternshipFlow(
      record.planFlow ?? record.internshipFlow ?? record.internship ?? record.eligibility,
    );
    if (nested) return nested;
  }
  return null;
}

function normalizeResult(value: unknown): AssessmentResult {
  const raw = asRecord(value);
  const scoreValue = raw.score ?? raw.totalScore;
  const percentageValue = raw.percentage;
  const status = asString(raw.status, "pending").toLowerCase();

  const pending = [
    "pending",
    "submitted",
    "evaluating",
    "evaluation-pending",
    "pending-evaluation",
  ].includes(status);

  const score =
    scoreValue === null || scoreValue === undefined || pending
      ? null
      : Number.isFinite(Number(scoreValue))
        ? Number(scoreValue)
        : null;

  const percentage =
    percentageValue === null || percentageValue === undefined || pending
      ? null
      : Number.isFinite(Number(percentageValue))
        ? Number(percentageValue)
        : null;

  return {
    status,
    score,
    percentage,
    passed: !pending && raw.passed === true && status === "passed" && score !== null && score >= 0 && score <= CONFIG.totalMarks,
    message: asString(
      raw.message,
      pending
        ? "Your assessment has been submitted and is awaiting evaluation."
        : "Your assessment result has been recorded.",
    ),
  };
}

export default function EligibilityAssessmentPage() {
  const router = useRouter();

  const [screen, setScreen] = useState<Screen>("loading");
  const [studentName, setStudentName] = useState("Student");
  const [studentDomain, setStudentDomain] = useState("");
  const [assessment, setAssessment] = useState<AssessmentInfo | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [timeLeft, setTimeLeft] = useState(CONFIG.durationMinutes * 60);
  const [result, setResult] = useState<AssessmentResult | null>(null);
  const [internshipFlow, setInternshipFlow] = useState<InternshipFlow | null>(null);
  const [resultClock, setResultClock] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const ownsFullscreen = useRef(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const isExamFullscreen = useCallback(() => document.fullscreenElement === document.documentElement, []);
  const enterFullscreen = useCallback(async (): Promise<boolean> => {
    setFullscreenError("");
    try {
      if (!isExamFullscreen()) {
        if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) {
          throw new Error("Fullscreen is unavailable. Use a supported browser to continue.");
        }
        await document.documentElement.requestFullscreen();
      }
      if (!isExamFullscreen()) throw new Error("Fullscreen was not activated. Please try again.");
      ownsFullscreen.current = true;
      setFullscreen(true);
      return true;
    } catch (cause) {
      setFullscreen(false);
      setFullscreenError(cause instanceof Error ? cause.message : "Fullscreen could not be activated. Please try again.");
      return false;
    }
  }, [isExamFullscreen]);
  const leaveFullscreen = useCallback(() => {
    const owned = ownsFullscreen.current;
    ownsFullscreen.current = false;
    if (owned && isExamFullscreen()) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [isExamFullscreen]);
  useEffect(() => {
    const sync = () => {
      const active = isExamFullscreen();
      setFullscreen(active);
      if (!active) setConfirmSubmit(false);
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      if (ownsFullscreen.current && isExamFullscreen()) void document.exitFullscreen().catch(() => {});
    };
  }, [isExamFullscreen]);
  useEffect(() => {
    if (screen === "result" || screen === "error") void leaveFullscreen();
  }, [screen, leaveFullscreen]);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [savedCount, setSavedCount] = useState(0);
  const [saveError, setSaveError] = useState("");
  const [confirmedAnswers, setConfirmedAnswers] = useState<AnswerMap>({});
  const confirmedRef = useRef<AnswerMap>({});
  const nextAutoRetry = useRef(0);
  const pendingRef = useRef<AnswerMap>(Object.create(null));
  const flushRunning = useRef(false);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const clockOffset = useRef(0);
  useEffect(() => {
    setConfirmedAnswers({ ...confirmedRef.current });
  }, [answers, saveState]);
  const remaining = useCallback((deadline: string) => {
    const timestamp = Date.parse(deadline);
    return Number.isFinite(timestamp) ? Math.max(0, Math.ceil((timestamp - Date.now() - clockOffset.current) / 1000)) : 0;
  }, []);
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [activeSection, setActiveSection] = useState<Difficulty>("easy");

  const answersRef = useRef<AnswerMap>({});
  const attemptRef = useRef<Attempt | null>(null);
  const submittingRef = useRef(false);
  const startingRef = useRef(false);
  const autoSubmitRef = useRef(false);

  const questions = useMemo(() => attempt?.questions ?? [], [attempt?.questions]);
  const sectionOrder: Difficulty[] = ["easy", "medium", "hard"];
  const sectionPosition = sectionOrder.indexOf(activeSection);
  const currentQuestion = questions[currentIndex] ?? null;
  const sectionQuestions = useMemo(
    () => questions
      .map((question, index) => ({ question, index }))
      .filter((item) => item.question.difficulty === activeSection),
    [questions, activeSection],
  );
  const activeSectionIndex = sectionQuestions.findIndex((item) => item.index === currentIndex);
  const isLastQuestionInSection = activeSectionIndex === sectionQuestions.length - 1;
  const nextSection = sectionPosition < sectionOrder.length - 1 ? sectionOrder[sectionPosition + 1] : null;
  const activeSectionComplete = sectionQuestions.length === 30 &&
    sectionQuestions.every(({ question }) => isAnswered(answers[question.id]));
  const unlockedSectionIndex = sectionOrder.reduce((highest, _section, index) => {
    if (index === 0) return 0;
    if (highest !== index - 1) return highest;
    const priorQuestions = questions.filter((question) => question.difficulty === sectionOrder[index - 1]);
    return priorQuestions.length === 30 &&
      priorQuestions.every((question) => isAnswered(answers[question.id]))
      ? index
      : highest;
  }, 0);
  const sectionAnsweredCount = sectionQuestions.filter(
    ({ question }) => isAnswered(answers[question.id]),
  ).length;

  const answeredCount = useMemo(
    () => questions.filter((question) => isAnswered(answers[question.id])).length,
    [questions, answers],
  );

  const easyCount = useMemo(
    () => questions.filter((question) => question.difficulty === "easy").length,
    [questions],
  );

  const mediumCount = useMemo(
    () => questions.filter((question) => question.difficulty === "medium").length,
    [questions],
  );

  const hardCount = useMemo(
    () => questions.filter((question) => question.difficulty === "hard").length,
    [questions],
  );

  const progress = questions.length
    ? Math.round((answeredCount / questions.length) * 100)
    : 0;

  const requestApi = useCallback(
    async (
      method: "GET" | "POST",
      body?: Record<string, unknown>,
    ): Promise<ApiResponse> => {
      const action = asString(body?.action);
      const sentAt = Date.now();
      const endpoint = action === "save" ? "/api/student/assessment?scope=selection" : method === "GET"
        ? "/api/assessment/result"
        : action === "start"
          ? "/api/assessment/start"
          : action === "submit"
            ? "/api/assessment/submit"
            : "/api/assessment/result";
      const requestBody = action === "save" ? body : body ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== "action")) : undefined;
      const response = await fetch(endpoint, {
        method,
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(requestBody ? { body: JSON.stringify(requestBody) } : {}),
      });
      const payload = await parseResponse(response);
      if (response.status === 401) {
        router.replace("/login?next=%2Fassessment");
        throw new Error("Your session has expired. Please sign in again.");
      }
      if (!response.ok || payload.success !== true) {
        const code = asString(asRecord(payload).code ?? asRecord(payload.error).code);
        const diagnostic = asString(asRecord(payload).diagnosticId);
        throw new Error(`${getErrorMessage(payload, `Assessment request failed (${response.status}).`)}${code ? ` (${code})` : ""}${diagnostic ? ` Reference: ${diagnostic}` : ""}`);
      }
      const serverTime = Date.parse(asString(asRecord(payload.data).serverTime ?? asRecord(asRecord(payload).meta).serverTime));
      if (Number.isFinite(serverTime)) clockOffset.current = serverTime - Math.round((sentAt + Date.now()) / 2);
      return payload;
    },
    [router],
  );

  const flushAnswers = useCallback((): Promise<void> => {
    const active = attemptRef.current;
    if (!active || flushRunning.current || !Object.keys(pendingRef.current).length) return saveQueue.current;
    flushRunning.current = true;
    setSaveState("saving");
    setSaveError("");
    const task = (async () => {
      try {
        while (attemptRef.current?.attemptId === active.attemptId && Object.keys(pendingRef.current).length) {
          if (remaining(active.deadline) <= 0) throw new Error("Assessment expired.");
          const changes = Object.entries(pendingRef.current);
          const payload = await requestApi("POST", { action: "save", attemptId: active.attemptId, answers: changes.map(([questionId, answer]) => ({ questionId, answer })) });
          const data = asRecord(payload.data);
          if (attemptRef.current?.attemptId !== active.attemptId) return;
          if (data.attemptId !== active.attemptId || !Array.isArray(data.answers)) throw new Error("Save confirmation unavailable.");
          const confirmed = normalizeAnswers(data.answers);
          if (data.answeredCount !== Object.keys(confirmed).length || data.answers.length !== Object.keys(confirmed).length) throw new Error("Invalid server answer count.");
          if (changes.some(([id, answer]) => confirmed[id] !== answer)) throw new Error("Answer was not confirmed.");
          const verified = Object.fromEntries(active.questions.flatMap(q => q.options.some(o => o.id === confirmed[q.id]) ? [[q.id, confirmed[q.id]]] : []));
          if (Object.keys(verified).length !== Object.keys(confirmed).length) throw new Error("Invalid saved answer identity.");
          for (const [id, answer] of changes) {
            if (pendingRef.current[id] === answer) delete pendingRef.current[id];
          }
          confirmedRef.current = verified;
          setSavedCount(Object.keys(verified).length);
          const merged = { ...verified, ...pendingRef.current };
          answersRef.current = merged;
          setAnswers(merged);
        }
        setSaveState("saved");
      } catch (cause) {
        setSaveError(cause instanceof Error ? cause.message : "Unable to save answers.");
        setSaveState("error");
      } finally {
        flushRunning.current = false;
      }
    })();
    saveQueue.current = task;
    return task;
  }, [requestApi, remaining]);

  useEffect(() => {
    if (screen !== "assessment") return;
    const retry = () => {
      const active = attemptRef.current;
      if (active && !submittingRef.current && remaining(active.deadline) > 0 && Object.keys(pendingRef.current).length) void flushAnswers();
    };
    const timer = window.setInterval(retry, 8000);
    window.addEventListener("online", retry);
    return () => { window.clearInterval(timer); window.removeEventListener("online", retry); };
  }, [screen, flushAnswers, remaining]);

  useEffect(() => {
    if (screen !== "assessment") return;
    const warn = (event: BeforeUnloadEvent) => {
      if (Object.keys(pendingRef.current).length) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [screen]);

  const loadAssessment = useCallback(async () => {
    autoSubmitRef.current = false;
    nextAutoRetry.current = 0;
    setScreen("loading");
    setError("");
    submittingRef.current = false;
    attemptRef.current = null;
    setAttempt(null);
    setResult(null);
    setInternshipFlow(null);

    try {
      const payload = await requestApi("GET");
      const root = asRecord(payload);
      const data = asRecord(root.data);

      const student = asRecord(data.student ?? root.student);
      const assessmentSource = data.assessment ?? root.assessment;
      const resolvedStudentDomain = extractStudentDomain(student);
      setStudentDomain(resolvedStudentDomain);
      setAssessment(null);
      const attemptSource = data.attempt ?? root.attempt;
      const resultSource = data.result ?? root.result;

      setStudentName(
        asString(student.fullName ?? student.name, "Student"),
      );

      if (assessmentSource) {
        setAssessment(normalizeAssessment(assessmentSource, resolvedStudentDomain));
      }

      if (resultSource) {
        setResult(normalizeResult(resultSource));
        setInternshipFlow(
          extractInternshipFlow(resultSource, data, root),
        );
        setScreen("result");
        return;
      }

      const existingAttempt = normalizeAttempt(attemptSource);

      if (existingAttempt) {
        if (
          ["submitted", "evaluating", "passed", "failed", "expired", "completed"].includes(
            existingAttempt.status,
          )
        ) {
          const completedResult = data.result ?? {
            status: existingAttempt.status,
          };
          setResult(normalizeResult(completedResult));
          setInternshipFlow(extractInternshipFlow(completedResult, data, root));
          setScreen("result");
          return;
        }

        if (
          !existingAttempt.attemptId ||
          !existingAttempt.deadline ||
          existingAttempt.questions.length !== CONFIG.questionCount
        ) {
          throw new Error(
            "The active assessment data is incomplete. Please contact support.",
          );
        }

        validateAttempt(existingAttempt);
        validateAssessment(normalizeAssessment(assessmentSource, resolvedStudentDomain), resolvedStudentDomain);
        const restoredAnswers = existingAttempt.answers;

        setAttempt(existingAttempt);
        attemptRef.current = existingAttempt;
        setAnswers(restoredAnswers);
        pendingRef.current = Object.create(null);
        confirmedRef.current = restoredAnswers;
        setSaveError("");
        setSavedCount(Object.keys(restoredAnswers).length);
        setSaveState("saved");
        answersRef.current = restoredAnswers;
        const firstUnanswered = existingAttempt.questions.findIndex(q => !isAnswered(restoredAnswers[q.id]));
        const initialIndex = firstUnanswered >= 0 ? firstUnanswered : 0;
        setCurrentIndex(initialIndex);
        setActiveSection(existingAttempt.questions[initialIndex]?.difficulty ?? "easy");
        setTimeLeft(remaining(existingAttempt.deadline));
        setScreen("assessment");
        return;
      }

      if (["expired", "cancelled"].includes(asString(data.status))) {
        setResult(normalizeResult({ status: data.status, message: root.message }));
        setScreen("result");
        return;
      }
      if (data.status !== "not-started") throw new Error("Assessment state requires review. Please refresh or contact support.");
      if (!assessmentSource) throw new Error("No published assessment is available for your domain.");
      validateAssessment(normalizeAssessment(assessmentSource, resolvedStudentDomain), resolvedStudentDomain);
      setScreen("instructions");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to load your assessment.",
      );
      setScreen("error");
    }
  }, [requestApi, remaining]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAssessment();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadAssessment]);

  const submitAssessment = useCallback(async (automatic = false) => {
    if (submittingRef.current || (!automatic && !isExamFullscreen())) return;

    const activeAttempt = attemptRef.current;

    if (!activeAttempt?.attemptId) {
      setError("Your assessment attempt could not be verified.");
      return;
    }

    if (!automatic && remaining(activeAttempt.deadline) > 0 && activeAttempt.questions.some(q => !isAnswered(answersRef.current[q.id]))) {
      setConfirmSubmit(false);
      setError("Answer all 90 questions before submitting.");
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    setConfirmSubmit(false);
    setScreen("submitting");
    setError("");

    try {
      if (!automatic && remaining(activeAttempt.deadline) > 0) await saveQueue.current;
      if (!automatic && remaining(activeAttempt.deadline) > 0) {
        await flushAnswers();
        if (Object.keys(pendingRef.current).length || activeAttempt.questions.some(q => confirmedRef.current[q.id] !== answersRef.current[q.id])) throw new Error("Some answers are not saved. Retry saving before submission.");
      }
      const expired = remaining(activeAttempt.deadline) <= 0;
      if (automatic && !expired) throw new Error("The assessment timer is still running.");
      if (!expired && activeAttempt.questions.some(q => !isAnswered(confirmedRef.current[q.id]))) throw new Error("All 90 answers must be confirmed by the server.");
      const payload = await requestApi("POST", {
        action: "submit",
        attemptId: activeAttempt.attemptId,
        answers: Object.entries(expired ? {} : confirmedRef.current).map(([questionId, answer]) => ({
          questionId,
          answer,
        })),
        autoSubmitted: expired,
      });

      const root = asRecord(payload);
      const data = asRecord(root.data);
      const resultSource = data.result ?? root.result;
      if (!resultSource) throw new Error("Official result unavailable. Retry submission or refresh status.");

      setResult(normalizeResult(resultSource));
      setInternshipFlow(null);
      setScreen("result");
      await loadAssessment();
    } catch (cause) {
      try {
        const statusPayload = await requestApi("GET");
        const statusData = asRecord(statusPayload.data);
        const official = statusData.result ?? statusPayload.result;
        if (official && ["passed", "failed"].includes(asString(asRecord(official).status))) {
          await loadAssessment();
          return;
        }
      } catch {
      }
      submittingRef.current = false;
      autoSubmitRef.current = false;
      nextAutoRetry.current = Date.now() + 8000;
      setScreen("assessment");
      setError(
        cause instanceof Error
          ? cause.message
          : "Submission could not be confirmed. Your saved answers are retained; retry or check the official status.",
      );
    } finally {
      setBusy(false);
    }
  }, [requestApi, remaining, flushAnswers, isExamFullscreen, loadAssessment]);

  useEffect(() => {
    if (screen !== "assessment" || !attempt?.deadline) return;

    const updateTimer = () => {
      const seconds = remaining(attempt.deadline);
      setTimeLeft(seconds);

      if (seconds <= 0 && !submittingRef.current && !autoSubmitRef.current && Date.now() >= nextAutoRetry.current) {
        autoSubmitRef.current = true;
        void submitAssessment(true);
      }
    };

    updateTimer();

    const interval = window.setInterval(updateTimer, 1000);
    window.addEventListener("online", updateTimer);
    document.addEventListener("visibilitychange", updateTimer);
    return () => { window.clearInterval(interval); window.removeEventListener("online", updateTimer); document.removeEventListener("visibilitychange", updateTimer); };
  }, [screen, attempt, submitAssessment, remaining]);

  const startAssessment = async () => {
    if (!acceptedRules || busy || submittingRef.current || startingRef.current) return;
    startingRef.current = true;
    setBusy(true);
    setError("");

    try {
      if (!(await enterFullscreen())) return;
      const payload = await requestApi("POST", {
        action: "start",
      });

      const root = asRecord(payload);
      const data = asRecord(root.data);
      const source = data.attempt ?? root.attempt;
      const startedAttempt = normalizeAttempt(source);

      if (!startedAttempt) {
        throw new Error("The server did not return a valid assessment attempt.");
      }

      if (!startedAttempt.attemptId) {
        throw new Error("The assessment attempt ID is missing.");
      }

      if (!startedAttempt.deadline) {
        throw new Error("The server did not return the assessment deadline.");
      }

      if (startedAttempt.questions.length !== CONFIG.questionCount) {
        throw new Error(
          `The assessment must contain exactly ${CONFIG.questionCount} questions.`,
        );
      }

      const difficultyCounts = {
        easy: startedAttempt.questions.filter((q) => q.difficulty === "easy").length,
        medium: startedAttempt.questions.filter((q) => q.difficulty === "medium").length,
        hard: startedAttempt.questions.filter((q) => q.difficulty === "hard").length,
      };

      if (
        difficultyCounts.easy !== CONFIG.easyCount ||
        difficultyCounts.medium !== CONFIG.mediumCount ||
        difficultyCounts.hard !== CONFIG.hardCount
      ) {
        throw new Error(
          "The question bank must contain 30 Easy, 30 Medium and 30 Hard questions.",
        );
      }

      const invalidQuestion = startedAttempt.questions.some(
        (question) =>
          !question.id ||
          !question.question ||
          question.options.length !== 4 ||
          question.options.some((option) => !option.id || !option.text),
      );

      if (invalidQuestion) {
        throw new Error(
          "Some assessment questions have invalid options. Please contact support.",
        );
      }

      validateAttempt(startedAttempt);
      const verifiedAssessment = normalizeAssessment(data.assessment ?? root.assessment, studentDomain);
      validateAssessment(verifiedAssessment, studentDomain);
      setAssessment(verifiedAssessment);
      const initialAnswers = startedAttempt.answers;

      setAttempt(startedAttempt);
      attemptRef.current = startedAttempt;
      setAnswers(initialAnswers);
      pendingRef.current = Object.create(null);
      confirmedRef.current = initialAnswers;
       setSaveError("");
       setSavedCount(Object.keys(initialAnswers).length);
      setSaveState("saved");
      answersRef.current = initialAnswers;
      const firstEasyIndex = startedAttempt.questions.findIndex((question) => question.difficulty === "easy");
      const initialIndex = firstEasyIndex >= 0 ? firstEasyIndex : 0;
      setCurrentIndex(initialIndex);
      setActiveSection(startedAttempt.questions[initialIndex]?.difficulty ?? "easy");
      setTimeLeft(remaining(startedAttempt.deadline));
      setScreen("assessment");
    } catch (cause) {
      await leaveFullscreen();
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to start your assessment.",
      );
    } finally {
      startingRef.current = false;
      setBusy(false);
    }
  };

  const selectAnswer = (questionId: string, optionId: string) => {
    const active = attemptRef.current;
    if (!isExamFullscreen() || submittingRef.current || !active || remaining(active.deadline) <= 0 || !active.questions.some(q => q.id === questionId && q.options.some(o => o.id === optionId))) return;

    const next = {
      ...answersRef.current,
      [questionId]: optionId,
    };

    answersRef.current = next;
    setAnswers(next);
    pendingRef.current[questionId] = optionId;
    void flushAnswers();
    setError("");
  };

  const changeSection = (section: Difficulty) => {
    if (!isExamFullscreen()) return;
    const requestedIndex = sectionOrder.indexOf(section);
    if (requestedIndex < 0 || requestedIndex > unlockedSectionIndex) return;
    const first = questions.findIndex((question) => question.difficulty === section);
    if (first >= 0) {
      setActiveSection(section);
      setCurrentIndex(first);
    }
  };

  const navigateToQuestion = (index: number) => {
    if (!isExamFullscreen()) return;
    const question = questions[index];
    if (!question || question.difficulty !== activeSection) return;
    setCurrentIndex(index);
  };

  const goToNext = () => {
    if (!isExamFullscreen()) return;
    if (!currentQuestion) return;
    if (!isLastQuestionInSection) {
      const next = sectionQuestions[activeSectionIndex + 1];
      if (next) setCurrentIndex(next.index);
      return;
    }
    if (!activeSectionComplete) {
      setError("Please answer all 30 questions in this section before moving to the next section.");
      return;
    }
    if (nextSection) {
      const nextIndex = questions.findIndex((question) => question.difficulty === nextSection);
      if (nextIndex >= 0) {
        setError("");
        setActiveSection(nextSection);
        setCurrentIndex(nextIndex);
      }
      return;
    }
    setConfirmSubmit(true);
  };

  const goToPrevious = () => {
    if (!isExamFullscreen()) return;
    if (activeSectionIndex > 0) {
      const previous = sectionQuestions[activeSectionIndex - 1];
      if (previous) setCurrentIndex(previous.index);
    }
  };

  useEffect(() => {
    if (screen !== "result") return;
    const tick = () => setResultClock(Date.now() + clockOffset.current);
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [screen, internshipFlow]);

  const selectionDeadline = Date.parse(internshipFlow?.selectionDeadlineAt || "");
  const paymentDeadline = Date.parse(internshipFlow?.paymentRetryDeadlineAt || "");
  const eligibilityDeadline = internshipFlow?.checkoutAllowed === true && Number.isFinite(paymentDeadline) && paymentDeadline > resultClock ? paymentDeadline : selectionDeadline;
  const secondsUntil = (deadline: number) => resultClock > 0 && Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - resultClock) / 1000)) : 0;
  const eligibilitySeconds = secondsUntil(eligibilityDeadline);
  const canProceed = result?.passed === true && internshipFlow?.eligible === true && !internshipFlow.paymentVerified && !internshipFlow.paymentRecoveryRequired;
  const canSelect = canProceed && internshipFlow?.canContinueToInternship === true && internshipFlow.selectionAllowed === true && secondsUntil(selectionDeadline) > 0;
  const nextPath = result?.passed === true && internshipFlow?.applicantNextPath === "/student/internships" &&
    internshipFlow.applicantJourneyStage === "internship-selection" && canSelect
    ? "/student/internships"
    : result?.passed === true && internshipFlow?.applicantNextPath === "/student/payment" &&
      ((internshipFlow.applicantJourneyStage === "payment-required" && canProceed && internshipFlow.checkoutAllowed && secondsUntil(paymentDeadline) > 0) ||
       (internshipFlow.applicantJourneyStage === "payment-verified" && internshipFlow.paymentVerified) ||
       (internshipFlow.applicantJourneyStage === "payment-reconciliation" && internshipFlow.paymentRecoveryRequired))
      ? "/student/payment"
      : null;

  const continueAfterResult = () => {
    if (busy || screen !== "result") return;
    if (result?.status === "passed" && result.passed && result.score !== null && nextPath) {
      router.push(nextPath);
      return;
    }
    void loadAssessment();
  };

  if (screen === "loading") {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-5">
        <div className="text-center">
          <LoaderCircle className="mx-auto h-10 w-10 animate-spin text-blue-600" />
          <p className="mt-4 text-sm font-medium text-slate-600">
            Preparing your assessment...
          </p>
        </div>
      </main>
    );
  }

  if (screen === "error") {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-5">
        <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <XCircle className="mx-auto h-11 w-11 text-red-500" />
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Assessment unavailable
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">{error}</p>
          <button
            type="button"
            onClick={() => void loadAssessment()}
            className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-700"
          >
            <RefreshCw className="h-4 w-4" />
            Try again
          </button>
        </section>
      </main>
    );
  }

  if (screen === "instructions") {
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-[#f2f6fc] px-4 py-8 sm:px-6 sm:py-12">
        <section className="mx-auto w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-blue-950/5">
          <header className="relative overflow-hidden bg-[#102b62] px-6 py-8 text-white sm:px-10 sm:py-10">
            <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full border-[36px] border-white/5" />
            <div className="pointer-events-none absolute -bottom-28 right-24 h-64 w-64 rounded-full bg-cyan-300/10 blur-3xl" />
            <div className="relative text-center">
              <div className="flex flex-col items-center justify-center gap-4">
                <div className="flex flex-col items-center gap-3">
                  <div className="grid h-12 w-12 place-items-center rounded-2xl border border-white/20 bg-white/10 shadow-lg backdrop-blur">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-blue-100">
                      CyberNet Careers
                    </p>
                    <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
                      Technical Assessment
                    </h1>
                  </div>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold text-blue-50 backdrop-blur">
                  <Sparkles className="h-3.5 w-3.5" />
                  Candidate evaluation
                </span>
              </div>

              <p className="mt-7 text-sm text-blue-100">Welcome back,</p>
              <p className="mt-1 text-xl font-bold">{studentName}</p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <span className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-sm font-semibold">
                  <GraduationCap className="h-4 w-4 text-cyan-200" />
                  {assessment?.domain || studentDomain || "Domain not assigned"}
                </span>
                <span className="rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50">
                  {assessment?.title || "Internship eligibility assessment"}
                </span>
              </div>
            </div>
          </header>

          <div className="border-b border-slate-200 bg-white px-5 py-4 sm:px-9">
            <div className="grid grid-cols-4 gap-2 text-xs font-semibold">
              {["Application approved", "Assessment", "Internship selection", "Enrollment review"].map((label, index) => <div key={label} className={index < 2 ? "border-t-2 border-blue-600 pt-2 text-blue-700" : "border-t-2 border-slate-200 pt-2 text-slate-500"}>{index + 1}. {label}</div>)}
            </div>
          </div>
          <div className="p-5 sm:p-9">
            <div className="mb-6 flex flex-col items-center justify-center gap-3 text-center">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Assessment overview</p>
                <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900">Your evaluation details</h2>
              </div>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                Ready to begin
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="group text-center rounded-2xl border border-slate-200 bg-white p-5 transition hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-lg hover:shadow-blue-900/5">
                <div className="flex items-center justify-between">
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-blue-100 text-blue-700">
                    <FileQuestion className="h-5 w-5" />
                  </div>
                  <span className="text-xs font-semibold text-slate-400">01 / QUESTIONS</span>
                </div>
                <h3 className="mt-5 text-2xl font-extrabold text-slate-900">90 MCQs</h3>
                <p className="mt-1 text-sm text-slate-500">One mark for each correct answer</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">30 Easy</span>
                  <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700">30 Medium</span>
                  <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700">30 Hard</span>
                </div>
              </div>

              <div className="group text-center rounded-2xl border border-slate-200 bg-white p-5 transition hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-lg hover:shadow-indigo-900/5">
                <div className="flex items-center justify-between">
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-indigo-100 text-indigo-700">
                    <Clock3 className="h-5 w-5" />
                  </div>
                  <span className="text-xs font-semibold text-slate-400">02 / DURATION</span>
                </div>
                <h3 className="mt-5 text-2xl font-extrabold text-slate-900">{assessment?.durationMinutes} Minutes</h3>
                <p className="mt-1 text-sm text-slate-500">One continuous timer; refreshing does not reset it</p>
                <div className="mt-4 flex items-center justify-center gap-2 text-sm font-bold text-indigo-700">
                  <Target className="h-4 w-4" />
                  {Number(assessment?.passingPercentage.toFixed(2))}% passing score · {assessment?.passingMarks} marks
                </div>
              </div>
            </div>

            <div className="mt-6 rounded-2xl border border-blue-100 bg-blue-50/70 p-5 sm:p-6">
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 place-items-center rounded-xl bg-white text-blue-700 shadow-sm">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-bold text-slate-900">Important assessment instructions</h2>
                  <p className="text-xs text-slate-500">Please read before you start</p>
                </div>
              </div>
              <div className="mt-4 grid gap-x-8 gap-y-3 text-sm leading-6 text-slate-700 sm:grid-cols-2">
                <p className="flex gap-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />Each question carries one mark.</p>
                <p className="flex gap-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />Select one correct option per question.</p>
                <p className="flex gap-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />Answers are saved to the server as you select them. Wait for save confirmation before leaving or refreshing.</p>
                <p className="flex gap-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />Use the question palette to navigate. Complete each section before unlocking the next.</p>
                <p className="flex gap-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />When time expires, only server-saved answers count. The server handles expired attempts; return to check your official result.</p>
                <p className="flex gap-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />The server controls the official timer and score.</p>
                <p className="flex gap-2 sm:col-span-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />Once submitted, the attempt cannot be restarted.</p>
                <p className="flex gap-2 sm:col-span-2"><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-blue-600" />Fullscreen is required. Exiting fullscreen locks the questions, but the timer continues. Return to fullscreen to resume.</p>
              </div>
            </div>



            <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">Passing this assessment allows eligible applicants to proceed to internship selection. Review the program details and applicable fees on the selection page before enrolling. Final admission requires completion of the enrollment process.</div>
            {error && (
              <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
              </p>
            )}

            {fullscreenError && <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{fullscreenError}</p>}
            <label className="mt-5 flex items-start gap-3 rounded-xl border border-slate-200 p-4 text-sm text-slate-700"><input type="checkbox" checked={acceptedRules} onChange={event => setAcceptedRules(event.target.checked)} className="mt-1 h-4 w-4 accent-blue-700" />I have read the instructions and understand the fullscreen requirement, one-attempt rule and optional paid enrollment.</label>
            <button
              type="button"
              disabled={busy || !acceptedRules}
              onClick={() => void startAssessment()}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-700 px-5 py-4 text-sm font-bold text-white shadow-lg shadow-blue-700/20 transition hover:-translate-y-0.5 hover:bg-blue-800 hover:shadow-xl disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  Starting assessment...
                </>
              ) : (
                <>
                  Start Assessment
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </section>
      </main>
    );
  }

  if (screen === "submitting") {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-5">
        <div className="text-center">
          <LoaderCircle className="mx-auto h-10 w-10 animate-spin text-blue-600" />
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Submitting assessment
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            Please keep this page open while your answers are submitted.
          </p>
        </div>
      </main>
    );
  }

  if (screen === "result" && result) {
    const pending = result.score === null || !["passed", "failed"].includes(result.status);
    const canContinue = !pending && result.passed && nextPath !== null;
    const headline = pending ? "Result pending" : result.passed ? "Assessment passed" : "Assessment not passed";
    const actionLabel = canContinue ? nextPath === "/student/internships" ? "Select Internship" : "Continue Enrollment" : "Refresh result status";
    return (
      <main className="min-h-[100dvh] bg-[#f2f6fc] px-4 py-8 sm:py-12">
        <section className="mx-auto max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-blue-950/5">
          <header className="bg-[#102b62] p-8 text-center text-white sm:p-10">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-200">CyberNet Careers · Official assessment result</p>
            <div className="mx-auto mt-5 grid h-16 w-16 place-items-center rounded-2xl bg-white/10">{pending ? <Clock3 className="h-9 w-9 text-amber-200" /> : result.passed ? <CheckCircle2 className="h-9 w-9 text-emerald-200" /> : <XCircle className="h-9 w-9 text-rose-200" />}</div>
            <h1 className="mt-4 text-3xl font-extrabold">{headline}</h1>
            <p className="mt-2 text-sm text-blue-100">{studentName} · {assessment?.domain || studentDomain}</p>
            <p className="mt-3 text-sm text-blue-100">{pending ? "Your official result is being verified." : result.passed ? "Congratulations! You have successfully cleared the technical assessment." : "The required passing marks were not achieved."}</p>
          </header>
          <div className="p-5 sm:p-8">
            <div className="grid grid-cols-3 gap-3 text-center">
              {[["Official score", result.score === null ? "Pending" : `${result.score}/${assessment?.totalMarks ?? CONFIG.totalMarks}`], ["Percentage", result.percentage === null ? "Pending" : `${result.percentage}%`], ["Passing marks", assessment?.passingMarks ?? "Pending"]].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-5"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-xl font-extrabold text-slate-900">{value}</p></div>)}
            </div>
            {!pending && result.passed && <div className="mt-6 space-y-4">
              <div className="rounded-2xl border border-blue-100 bg-blue-50 p-5">
                <h2 className="font-extrabold text-blue-950">{canContinue ? "Next step" : "Enrollment eligibility"}</h2>
                <p className="mt-2 text-sm leading-6 text-blue-900">{canContinue ? "Your official result is verified. Select the button below when you are ready to continue." : internshipFlow?.nextStep === "plan-selection-expired" || (Number.isFinite(eligibilityDeadline) && resultClock > 0 && eligibilitySeconds === 0) ? "Your enrollment window has expired. Contact support for assistance." : "Enrollment eligibility is not currently confirmed. Refresh your result status or contact support."}</p>
                {canSelect && <div className="mt-4 rounded-xl bg-white p-4"><p className="text-xs font-semibold text-slate-500">Selection window remaining</p><p className="mt-1 font-mono text-2xl font-bold text-blue-800">{formatTime(secondsUntil(selectionDeadline))}</p></div>}
              </div>
              <p className="text-xs leading-5 text-slate-500">Final internship admission is subject to completion of the enrollment process.</p>
            </div>}
            {!pending && !result.passed && <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-700">Internship enrollment is unavailable because the required passing marks were not achieved.</p>}
            <button type="button" onClick={continueAfterResult} disabled={busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-4 text-sm font-bold text-white hover:bg-blue-800">{actionLabel}<ArrowRight className="h-4 w-4" /></button>
            {canContinue && <button type="button" onClick={() => void loadAssessment()} className="mt-3 w-full rounded-xl border border-slate-200 p-3 text-sm font-semibold text-slate-600">Refresh status</button>}
          </div>
        </section>
      </main>
    );
  }

  if (screen !== "assessment" || !attempt || !currentQuestion) {
    return null;
  }

  if (!fullscreen) {
    return (
      <main className="fixed inset-0 z-50 grid overflow-y-auto bg-[#102b62] p-5 text-white place-items-center">
        <section className="w-full max-w-lg rounded-3xl border border-white/20 bg-white/10 p-7 text-center shadow-xl sm:p-10">
          <ShieldCheck className="mx-auto h-12 w-12 text-amber-300" />
          <h1 className="mt-5 text-2xl font-extrabold">Assessment Locked</h1>
          <p className="mt-3 text-sm leading-6 text-blue-100">Fullscreen is required to view questions and select answers. Your existing attempt and server-saved answers are preserved.</p>
          <div className="mt-6 rounded-2xl border border-white/20 p-5">
            <p className="text-xs text-blue-100">Remaining time</p>
            <p className="mt-2 font-mono text-3xl font-bold tabular-nums">{formatTime(timeLeft)}</p>
            <p className="mt-2 text-sm text-amber-200">Your assessment timer is still running.</p>
          </div>
          <p role="status" className="mt-4 text-sm text-blue-100">{savedCount} answers saved on server · {saveState === "error" ? "Some answers are not saved" : saveState === "saving" ? "Saving answers" : "Save queue complete"}</p>
          {fullscreenError && <p role="alert" className="mt-3 text-sm text-amber-200">{fullscreenError}</p>}
          {error && <p role="alert" className="mt-3 text-sm text-rose-200">{error}</p>}
          {timeLeft > 0 ? <button type="button" onClick={() => void enterFullscreen()} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 p-4 text-sm font-bold hover:bg-blue-500"><Maximize className="h-5 w-5" /> Resume Fullscreen</button> : <button type="button" disabled={busy} onClick={() => void submitAssessment(true)} className="mt-6 w-full rounded-xl bg-blue-600 p-4 text-sm font-bold disabled:opacity-50">Complete expired submission</button>}
        </section>
      </main>
    );
  }

  return (
    <main className="fixed inset-0 z-40 flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[#edf2f8] text-slate-900">
      <header className="z-30 flex h-[68px] shrink-0 items-center justify-between border-b border-slate-200 bg-[#102b62] px-4 text-white shadow-sm sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-600 text-white">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-extrabold sm:text-base">CyberNet Careers · Eligibility Assessment</h1>
            <p className="truncate text-xs text-blue-100">{assessment?.domain || studentDomain || "Technical Assessment"} · 90 MCQs</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-2 text-xs font-semibold text-blue-100 sm:flex"><ShieldCheck className="h-4 w-4" /> Fullscreen required</span>
          <div className={`flex items-center gap-2 rounded-xl px-3 py-2 font-mono text-sm font-extrabold tabular-nums sm:text-base ${timeLeft <= 300 ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-700"}`}>
            <Clock3 className="h-4 w-4" />{formatTime(timeLeft)}
          </div>

        </div>
      </header>

      {fullscreenError && <p role="status" className="shrink-0 bg-amber-50 px-4 py-2 text-xs text-amber-800">{fullscreenError}</p>}
      <div className="grid min-h-0 w-full flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] lg:grid-cols-[minmax(190px,19fr)_minmax(0,59fr)_minmax(250px,22fr)] lg:grid-rows-1">
        <aside aria-label="Candidate and assessment sections" className="min-w-0 overflow-y-auto border-b border-slate-200 bg-white p-3 lg:border-b-0 lg:border-r lg:p-5">
          <div className="mb-5 hidden lg:block">
            <p className="text-xs font-bold uppercase tracking-wider text-blue-700">Candidate</p>
            <p className="mt-2 break-words text-base font-extrabold">{studentName}</p>
            <p className="mt-1 break-words text-xs leading-5 text-slate-500">{assessment?.domain || studentDomain}</p>
          </div>
          <h2 className="mb-3 hidden text-sm font-extrabold lg:block">Assessment sections</h2>
            <div className="grid grid-cols-3 gap-2 lg:grid-cols-1">
              {(["easy", "medium", "hard"] as Difficulty[]).map((section) => {
                const count = questions.filter((question) => question.difficulty === section).length;
                const answered = questions.filter((question) => question.difficulty === section && isAnswered(answers[question.id])).length;
                const active = activeSection === section;
                const locked = sectionOrder.indexOf(section) > unlockedSectionIndex;
                const complete = count === 30 && answered === 30;
                return (
                  <button key={section} type="button" onClick={() => changeSection(section)} disabled={locked || busy} aria-current={active ? "step" : undefined} className={`flex min-w-0 flex-wrap items-center justify-between gap-1 rounded-xl border px-2 py-2.5 lg:px-3 text-xs font-extrabold capitalize transition sm:text-sm ${active ? "border-blue-600 bg-blue-600 text-white shadow-md shadow-blue-600/20" : complete ? "border-emerald-200 bg-emerald-50 text-emerald-800" : locked ? "cursor-not-allowed border-slate-100 bg-slate-100 text-slate-400" : "border-slate-200 bg-white text-slate-700 hover:border-blue-300"}`}>
                    {complete && <CheckCircle2 className="h-4 w-4" />}
                    {locked && <ShieldCheck className="h-3.5 w-3.5" />}
                    {section} <span className={active ? "text-blue-100" : "text-slate-400"}>{answered}/{count}</span>
                  </button>
                );
              })}
            </div>
          <div className="mt-6 hidden space-y-4 border-t border-slate-200 pt-5 lg:block">
            <h2 className="text-sm font-extrabold">Assessment details</h2>
            <dl className="space-y-3 text-xs">
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Questions</dt><dd className="font-bold">{questions.length}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Duration</dt><dd className="font-bold">{assessment?.durationMinutes} min</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Passing marks</dt><dd className="font-bold">{assessment?.passingMarks}/{assessment?.totalMarks}</dd></div>
            </dl>
            <div className="rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-900"><p className="font-bold">Assessment rules</p><p className="mt-2">One attempt. No negative marking. Complete each section to unlock the next. Wait for server save confirmation before leaving.</p></div>
          </div>
        </aside>
        <section aria-label="Current question" className="flex min-h-0 min-w-0 flex-col overflow-hidden p-3 sm:p-4 lg:p-5">
          <div className="mb-3 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">{activeSection} section · Questions {sectionPosition * 30 + 1}–{sectionPosition * 30 + 30}</p>
              <p className="mt-1 text-xs text-slate-500">{sectionAnsweredCount}/30 answered in this section · Complete all questions to unlock the next section</p>
            </div>
            <span className="hidden shrink-0 rounded-lg bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 sm:inline">1 mark · No negative marking</span>
          </div>

          <article key={currentQuestion.id} className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-blue-700">Question {currentIndex + 1}</p>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold capitalize text-slate-600">{currentQuestion.difficulty} · 1 mark</span>
            </div>
            <h2 className="mt-5 whitespace-pre-wrap text-lg font-semibold leading-8 text-slate-900 sm:text-xl">{currentQuestion.question}</h2>
            <div className="mt-7 grid gap-3">
              {currentQuestion.options.map((option, optionIndex) => {
                const selected = answers[currentQuestion.id] === option.id;
                return (
                  <button key={`${currentQuestion.id}-${option.id}`} type="button" onClick={() => selectAnswer(currentQuestion.id, option.id)} disabled={busy || timeLeft <= 0} aria-pressed={selected} className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition sm:p-5 ${selected ? "border-blue-600 bg-blue-50 ring-2 ring-blue-100" : "border-slate-200 bg-white hover:border-blue-300 hover:bg-slate-50"}`}>
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border text-sm font-extrabold ${selected ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white text-slate-600"}`}>{String.fromCharCode(65 + optionIndex)}</span>
                    <span className="pt-1 text-sm leading-7 text-slate-800 sm:text-base">{option.text}</span>
                  </button>
                );
              })}
            </div>
          </article>

          <div className="mt-3 flex shrink-0 items-center justify-between gap-3">
            <button type="button" disabled={activeSectionIndex <= 0 || busy} onClick={goToPrevious} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700 disabled:opacity-40"><ArrowLeft className="h-4 w-4" /> Previous</button>
            <div className="flex items-center gap-2">
              {isLastQuestionInSection && nextSection && (
                <span className="hidden text-xs font-semibold text-slate-500 sm:inline">
                  {activeSectionComplete ? "Section complete" : `${30 - sectionAnsweredCount} answers remaining`}
                </span>
              )}
              {nextSection ? (
                <button type="button" disabled={busy || (isLastQuestionInSection && !activeSectionComplete)} onClick={goToNext} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40">
                  {isLastQuestionInSection ? `Continue to ${nextSection}` : "Next"} <ArrowRight className="h-4 w-4" />
                </button>
              ) : isLastQuestionInSection ? (
                <button type="button" disabled={busy || !activeSectionComplete} onClick={() => setConfirmSubmit(true)} className="rounded-xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-40">Submit Assessment</button>
              ) : (
                <button type="button" disabled={busy} onClick={goToNext} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-blue-700 disabled:opacity-40">Next <ArrowRight className="h-4 w-4" /></button>
              )}
            </div>
          </div>
          {error && <div role="alert" className="mt-2 shrink-0 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>}
        </section>

        <aside aria-label="Question navigation and submission" className="flex min-h-0 max-h-[30dvh] min-w-0 flex-col overflow-y-auto border-t border-slate-200 bg-white p-3 lg:max-h-none lg:border-l lg:border-t-0 lg:p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-extrabold">Question palette</h2>
            <span className="text-xs font-bold text-slate-500">{answeredCount}/90</span>
          </div>
          <div className="grid shrink-0 grid-cols-10 gap-1.5 lg:grid-cols-5">
            {sectionQuestions.map(({ question, index }) => {
              const selected = index === currentIndex;
              const done = isAnswered(answers[question.id]);
              const persisted = done && confirmedAnswers[question.id] === answers[question.id];
              return (
                <button key={question.id} type="button" onClick={() => navigateToQuestion(index)} aria-label={`Question ${index + 1}${done ? ", answered" : ", unanswered"}`} aria-current={selected ? "step" : undefined} className={`grid h-8 place-items-center lg:h-10 rounded-lg text-xs font-bold transition ${selected ? "bg-blue-600 text-white ring-2 ring-blue-200" : persisted ? "bg-emerald-100 text-emerald-800" : done ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{index + 1}</button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-blue-600" /> Current</span>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-emerald-500" /> Saved</span>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-amber-400" /> Pending save</span>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-slate-300" /> Unanswered</span>
          </div>
          <div className="mt-3 rounded-xl bg-slate-50 p-3">
            <div className="flex justify-between text-xs"><span className="text-slate-500">Overall progress</span><strong>{progress}%</strong></div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} /></div>
            <p className="mt-2 text-[11px] text-slate-500">{answeredCount} answered · {90 - answeredCount} remaining</p>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
            <div className="rounded-lg bg-emerald-50 p-2"><strong className="block text-emerald-800">{questions.filter(q => q.difficulty === "easy" && isAnswered(answers[q.id])).length}/{easyCount}</strong><span className="text-emerald-700">Easy</span></div>
            <div className="rounded-lg bg-amber-50 p-2"><strong className="block text-amber-800">{questions.filter(q => q.difficulty === "medium" && isAnswered(answers[q.id])).length}/{mediumCount}</strong><span className="text-amber-700">Medium</span></div>
            <div className="rounded-lg bg-rose-50 p-2"><strong className="block text-rose-800">{questions.filter(q => q.difficulty === "hard" && isAnswered(answers[q.id])).length}/{hardCount}</strong><span className="text-rose-700">Hard</span></div>
          </div>
          <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-500">Answer status</span>
            <strong className="text-slate-700">{savedCount} saved on server</strong>
          </div>
          <div role="status" className={`mt-2 rounded-lg px-3 py-2 text-center text-xs font-semibold ${saveState === "error" ? "bg-red-50 text-red-700" : saveState === "saving" ? "bg-blue-50 text-blue-700" : "bg-emerald-50 text-emerald-700"}`}>{saveState === "saving" ? "Saving answers…" : saveState === "error" ? "Some answers are not saved. Retrying automatically…" : "All selected answers saved"}</div>
          {saveError && <p role="alert" className="mt-2 break-words rounded-lg bg-red-50 p-2 text-xs text-red-800">{saveError}</p>}
           {saveState === "error" && timeLeft > 0 && <button type="button" onClick={() => void flushAnswers()} className="mt-2 rounded-lg border border-blue-200 p-2 text-xs font-bold text-blue-700">Retry saving</button>}
          {timeLeft <= 0 && <button type="button" onClick={() => void submitAssessment(true)} className="mt-2 rounded-lg bg-blue-700 p-3 text-sm font-bold text-white">Complete expired submission</button>}
          <button type="button" disabled={busy || answeredCount !== 90 || timeLeft <= 0} onClick={() => setConfirmSubmit(true)} className="mt-3 w-full disabled:opacity-40 rounded-xl border border-slate-200 px-4 py-3 text-sm font-extrabold text-slate-700 hover:bg-slate-50">Finish Assessment</button>
        </aside>
      </div>



      {confirmSubmit && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="submit-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="submit-title" className="text-xl font-extrabold text-slate-900">Submit assessment?</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">You have answered {answeredCount} out of 90 questions. {savedCount} answers are confirmed on the server. All 90 answers must be saved before manual submission.</p>
            <p className="mt-3 text-sm font-semibold text-amber-700">You cannot restart after submission.</p>
            <div className="mt-6 flex gap-3">
              <button type="button" disabled={busy} onClick={() => setConfirmSubmit(false)} className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700">Continue Exam</button>
              <button type="button" disabled={busy || answeredCount !== 90 || savedCount !== 90 || saveState !== "saved" || timeLeft <= 0} onClick={() => void submitAssessment(false)} className="flex-1 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">Submit Now</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}