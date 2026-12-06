"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import StudentCamera from "@/components/proctoring/StudentCamera";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  GraduationCap,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  XCircle,
  Maximize2,
  AlertTriangle,
  Monitor,
} from "lucide-react";

const CONFIG = Object.freeze({
  questionCount: 90,
  easyCount: 30,
  mediumCount: 30,
  hardCount: 30,
  totalMarks: 90,
  passingMarks: 36,
  passingPercentage: 40,
  durationMinutes: 90,
  maxAnswerLength: 10,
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
};

type Attempt = {
  attemptId: string;
  monitoringAttemptId: string;
  status: string;
  questions: Question[];
  answers: AnswerMap;
  deadline: string;
  startedAt: string;
};

type InternshipFlow = {
  selectionAllowed: boolean;
  selectionDeadlineAt: string;
  nextStep: string;
  selectionWindowExpired: boolean;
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
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalizeDifficulty(value: unknown): Difficulty {
  const difficulty = asString(value).toLowerCase();

  if (difficulty === "medium") return "medium";
  if (difficulty === "hard") return "hard";

  return "easy";
}

function normalizeOptions(value: unknown): Option[] {
  return asArray(value)
    .slice(0, 4)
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
        id: asString(raw.optionId ?? raw.id ?? raw.key, fallbackId).toUpperCase(),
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
  const result: AnswerMap = {};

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
    student.domain,
    student.domainName,
    student.domainTitle,
    student.domainKey,
    student.assignedDomain,
    student.internshipDomain,
    student.selectedDomain,
    student.internshipTrackName,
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
    passingPercentage: asNumber(raw.passingPercentage ?? raw.passingScore, CONFIG.passingPercentage),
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

  return {
    attemptId: asString(raw.attemptId ?? raw.id),
    monitoringAttemptId: asString(raw.monitoringAttemptId),
    status: asString(raw.status, "in-progress").toLowerCase(),
    questions,
    answers: normalizeAnswers(raw.answers ?? raw.mcqAnswers),
    deadline: asString(
      raw.deadline ?? raw.finalDeadline ?? timing.finalDeadline,
    ),
    startedAt: asString(raw.startedAt ?? raw.createdAt),
  };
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
  } catch (cause) {
    if (cause instanceof Error && ["AbortError", "TimeoutError"].includes(cause.name)) throw cause;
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

function getRemainingSeconds(deadline: string): number {
  if (!deadline) return 0;

  const timestamp = new Date(deadline).getTime();

  if (!Number.isFinite(timestamp)) return 0;

  return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
}

function isAnswered(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeInternshipFlow(value: unknown): InternshipFlow | null {
  if (!value || typeof value !== "object") return null;
  const raw = asRecord(value);
  return {
    selectionAllowed: raw.selectionAllowed === true,
    selectionDeadlineAt: asString(raw.selectionDeadlineAt),
    nextStep: asString(raw.nextStep),
    selectionWindowExpired: raw.selectionWindowExpired === true,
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
    passed: !pending && (raw.passed === true || status === "passed"),
    message: asString(
      raw.message,
      pending
        ? "Your assessment has been submitted and is awaiting evaluation."
        : "Your assessment result has been recorded.",
    ),
  };
}

export default function StudentAssessmentPage() {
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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "unsaved">("saved");
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [activeSection, setActiveSection] = useState<Difficulty>("easy");
  const [fullscreenActive, setFullscreenActive] = useState(false);
  const [proctorWarning, setProctorWarning] = useState("");

  const answersRef = useRef<AnswerMap>({});
  const attemptRef = useRef<Attempt | null>(null);
  const submittingRef = useRef(false);
  const nextAutoSubmitRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastSavedRef = useRef("");
  const [resumeAttempt, setResumeAttempt] = useState(false);
  const startLockRef = useRef(false);
  const eventQueueRef = useRef<Promise<void>>(Promise.resolve());
  const eventTimesRef = useRef<Record<string, number>>({});
  const [integrityError, setIntegrityError] = useState(false);
  const [online, setOnline] = useState(true);
  const [selectionSeconds, setSelectionSeconds] = useState(0);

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
  const unlockedSectionIndex = sectionOrder.reduce((highest, section, index) => {
    if (index === 0) return 0;
    const priorQuestions = questions.filter((question) => question.difficulty === sectionOrder[index - 1]);
    return highest === index - 1 && priorQuestions.length === 30 &&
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
      const response = await fetch("/api/student/assessment", {
        method,
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(body?.action === "start" ? 45000 : 20000),
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

      const payload = await parseResponse(response);

      if (!response.ok || payload.success !== true) {
        throw new Error(
          getErrorMessage(payload, `Assessment request failed (${response.status}).`),
        );
      }

      return payload;
    },
    [],
  );



  const [monitorStatus, setMonitorStatus] = useState<"idle" | "monitoring" | "stopped" | "error">("idle");
  const [monitorConsent, setMonitorConsent] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraBusy, setCameraBusy] = useState(false);
  const cameraRef = useRef<MediaStream | null>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const cameraGeneration = useRef(0);
  const cameraCheckLock = useRef(false);
  const preflightController = useRef<AbortController | null>(null);
  const [microphoneChecked, setMicrophoneChecked] = useState(false);
  const [preflightReady, setPreflightReady] = useState(false);
  const stopMedia = useCallback(() => {
    cameraGeneration.current += 1;
    preflightController.current?.abort();
    preflightController.current = null;
    cameraCheckLock.current = false;
    cameraRef.current?.getTracks().forEach(track => track.stop());
    cameraRef.current = null;
    setCameraStream(null);
    setCameraBusy(false);
    setMonitorStatus("idle");
    setMicrophoneChecked(false);
    setPreflightReady(false);
  }, []);
  useEffect(() => {
    if (previewRef.current) previewRef.current.srcObject = cameraStream;
  }, [cameraStream, screen]);
  useEffect(() => {
    const release = () => { cameraGeneration.current += 1; preflightController.current?.abort(); preflightController.current = null; cameraCheckLock.current = false; cameraRef.current?.getTracks().forEach(track => track.stop()); cameraRef.current = null; };
    window.addEventListener("pagehide", release);
    return () => { window.removeEventListener("pagehide", release); release(); };
  }, []);
  useEffect(() => {
    if (screen !== "result" && screen !== "error") return;
    cameraGeneration.current += 1;
    preflightController.current?.abort();
    preflightController.current = null;
    cameraCheckLock.current = false;
    cameraRef.current?.getTracks().forEach(track => track.stop());
    cameraRef.current = null;
  }, [screen]);
  const cameraReady = Boolean(cameraStream?.getVideoTracks().some(track => track.readyState === "live" && track.enabled));
  const prepareCamera = async () => {
    if (cameraCheckLock.current || busy || startLockRef.current || !navigator.onLine) return;
    stopMedia();
    cameraCheckLock.current = true;
    setMicrophoneChecked(false);
    setPreflightReady(false);
    const generation = ++cameraGeneration.current;
    const controller = new AbortController();
    preflightController.current = controller;
    setCameraBusy(true);
    setError("");
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection || !document.fullscreenEnabled) throw new Error("Use a supported secure browser with camera and full-screen access.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 24 } } });
      if (generation !== cameraGeneration.current) { stream.getTracks().forEach(track => track.stop()); return; }
      cameraRef.current = stream;
      const microphoneAvailable = stream.getAudioTracks().some(track => track.readyState === "live" && track.enabled);
      stream.getAudioTracks().forEach(track => track.stop());
      if (!microphoneAvailable) throw new Error("Microphone access is required.");
      const hasVideo = () => stream.getVideoTracks().some(track => track.readyState === "live" && track.enabled);
      if (!hasVideo()) throw new Error("No active camera was detected.");
      for (const track of stream.getVideoTracks()) track.addEventListener("ended", () => {
        if (cameraRef.current !== stream) return;
        stopMedia();
        setMicrophoneChecked(false);
        setPreflightReady(false);
        setMonitorStatus("error");
        setError("Camera disconnected. Restore camera access to continue.");
      }, { once: true });
      setCameraStream(stream);
      setMicrophoneChecked(true);
      for (let index = 0; index < 2; index += 1) {
        if (controller.signal.aborted || generation !== cameraGeneration.current) return;
        const timeout = AbortSignal.timeout(30000);
        try {
          const response = await fetch("/api/proctoring/session", {
            method: "POST", credentials: "same-origin", cache: "no-store",
            signal: AbortSignal.any([controller.signal, timeout]),
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ action: "preflight", consent: true, consentVersion: "live-proctoring-v1" }),
          });
          const readiness = await parseResponse(response);
          if (controller.signal.aborted || generation !== cameraGeneration.current) return;
          if (index === 0 && [502, 503, 504].includes(response.status)) continue;
          if (!response.ok || readiness.success !== true || readiness.data?.configurationReady !== true || readiness.data?.databaseReady !== true) throw new Error(getErrorMessage(readiness, "Monitoring service unavailable. Please retry device checks."));
          if (!hasVideo()) throw new Error("Camera access was lost during monitoring checks.");
          setPreflightReady(true);
          return;
        } catch (cause) {
          if (controller.signal.aborted || generation !== cameraGeneration.current) return;
          if (index === 0 && (timeout.aborted || cause instanceof TypeError)) continue;
          if (timeout.aborted) throw new Error("Monitoring service took too long to respond. Please retry device checks.");
          throw cause;
        }
      }
    } catch (cause) {
      if (generation !== cameraGeneration.current) return;
      stopMedia();
      setMicrophoneChecked(false);
      setPreflightReady(false);
      setError(cause instanceof Error ? cause.message : "Camera access unavailable.");
    } finally {
      if (generation === cameraGeneration.current) {
        preflightController.current = null;
        cameraCheckLock.current = false;
        setCameraBusy(false);
      }
    }
  };
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const reportEvent = useCallback((event: "tab-switch" | "fullscreen-exit" | "copy" | "paste" | "shortcut") => {
    const active = attemptRef.current;
    if (!active || submittingRef.current || Date.now() >= Date.parse(active.deadline)) return;
    const now = Date.now();
    if (now - (eventTimesRef.current[event] ?? 0) < 750) return;
    eventTimesRef.current[event] = now;
    eventQueueRef.current = eventQueueRef.current.catch(() => undefined).then(async () => {
      try {
        const response = await fetch("/api/student/assessment/attempt", {
          method: "POST", credentials: "include", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attemptId: active.attemptId, event }),
          signal: AbortSignal.timeout(10000),
          keepalive: true,
        });
        if (!response.ok) throw new Error("Activity sync failed");
        setIntegrityError(false);
      } catch { setIntegrityError(true); }
    });
  }, []);

  useEffect(() => {
    const fullscreen = () => {
      const active = Boolean(document.fullscreenElement);
      setFullscreenActive(active);
      if (screen === "assessment" && !active) reportEvent("fullscreen-exit");
    };
    const visibility = () => {
      if (screen === "assessment" && document.hidden) reportEvent("tab-switch");
    };
    const copy = (event: ClipboardEvent) => { event.preventDefault(); reportEvent("copy"); };
    const paste = (event: ClipboardEvent) => { event.preventDefault(); reportEvent("paste"); };
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ["p", "s", "u"].includes(event.key.toLowerCase()) || event.key === "F12") {
        event.preventDefault(); reportEvent("shortcut");
      }
    };
    fullscreen();
    document.addEventListener("fullscreenchange", fullscreen);
    document.addEventListener("visibilitychange", visibility);
    if (screen === "assessment") {
      document.addEventListener("copy", copy);
      document.addEventListener("paste", paste);
      document.addEventListener("keydown", key);
    }
    return () => {
      document.removeEventListener("fullscreenchange", fullscreen);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("copy", copy);
      document.removeEventListener("paste", paste);
      document.removeEventListener("keydown", key);
    };
  }, [screen, reportEvent]);

  useEffect(() => {
    if (screen !== "result") return;
    const update = () => setSelectionSeconds(getRemainingSeconds(internshipFlow?.selectionDeadlineAt ?? ""));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [screen, internshipFlow]);

  useEffect(() => {
    if (screen === "result" || screen === "error") {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    }
  }, [screen]);


  const loadAssessment = useCallback(async () => {
    stopMedia();
    setMonitorConsent(false);
    setResumeAttempt(false);
    attemptRef.current = null;
    setAttempt(null);
    setAnswers({});
    answersRef.current = {};
    lastSavedRef.current = "";
    setSaveState("saved");
    setConfirmSubmit(false);
    setScreen("loading");
    setError("");
    setResult(null);
    setInternshipFlow(null);
    submittingRef.current = false;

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
          !existingAttempt.attemptId || !/^[a-f0-9]{24}$/i.test(existingAttempt.monitoringAttemptId) ||
          !Number.isFinite(Date.parse(existingAttempt.deadline)) ||
          new Set(existingAttempt.questions.map((q) => q.id)).size !== CONFIG.questionCount ||
          existingAttempt.questions.some((q) => !q.id || !q.question || q.options.length !== 4 || new Set(q.options.map((o) => o.id)).size !== 4) ||
          (["easy", "medium", "hard"] as const).some(difficulty => existingAttempt.questions.filter(q => q.difficulty === difficulty).length !== 30) ||
          existingAttempt.questions.length !== CONFIG.questionCount
        ) {
          throw new Error(
            "The active assessment data is incomplete. Please contact support.",
          );
        }

        const restoredAnswers = Object.fromEntries(existingAttempt.questions.filter(q => q.options.some(o => o.id === existingAttempt.answers[q.id])).map(q => [q.id, existingAttempt.answers[q.id]]));

        setAttempt(existingAttempt);
        attemptRef.current = existingAttempt;
        setAnswers(restoredAnswers);
        answersRef.current = restoredAnswers;
        lastSavedRef.current = JSON.stringify(restoredAnswers);
        const firstEasyIndex = existingAttempt.questions.findIndex((question) => question.difficulty === "easy");
        const initialIndex = firstEasyIndex >= 0 ? firstEasyIndex : 0;
        setCurrentIndex(initialIndex);
        setActiveSection(existingAttempt.questions[initialIndex]?.difficulty ?? "easy");
        setTimeLeft(getRemainingSeconds(existingAttempt.deadline));
        setResumeAttempt(true);
        stopMedia();
        setMonitorConsent(false);
        setScreen("instructions");
        return;
      }

      if (!assessmentSource) throw new Error(asString(root.message, "No published assessment is available for your assigned domain."));
      setScreen("instructions");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to load your assessment.",
      );
      setScreen("error");
    }
  }, [requestApi, stopMedia]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void loadAssessment();
    });

    return () => {
      cancelled = true;
    };
  }, [loadAssessment]);

  const saveAnswers = useCallback(
    (snapshot?: AnswerMap): Promise<void> => {
      const activeAttempt = attemptRef.current;

      if (!activeAttempt?.attemptId || submittingRef.current) {
        return Promise.resolve();
      }

      const answerSnapshot = snapshot ?? answersRef.current;
      const serialized = JSON.stringify(answerSnapshot);


      setSaveState("saving");

      const operation = async () => {
        try {
          if (attemptRef.current?.attemptId !== activeAttempt.attemptId || submittingRef.current) return;
          if (serialized === lastSavedRef.current) { setSaveState("saved"); return; }
          const saved = await requestApi("POST", {
            action: "save",
            attemptId: activeAttempt.attemptId,
            answers: Object.entries(answerSnapshot).map(([questionId, answer]) => ({
              questionId,
              answer,
            })),
          });

          const finalized = asRecord(saved.data).result;
          if (finalized) {
            setResult(normalizeResult(finalized));
            setInternshipFlow(extractInternshipFlow(finalized, saved.data));
            setScreen("result");
            return;
          }
          lastSavedRef.current = serialized;
          setSaveState(JSON.stringify(answersRef.current) === serialized ? "saved" : "saving");
        } catch (cause) {
          setSaveState("unsaved");
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to save your answers. Please retry.",
          );
          throw cause;
        }
      };

      const queued = saveQueueRef.current
        .catch(() => undefined)
        .then(operation);

      saveQueueRef.current = queued;
      return queued;
    },
    [requestApi],
  );

  useEffect(() => {
    if (screen !== "assessment" || !attempt) return;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
    }

    saveTimerRef.current = setTimeout(() => {
      void saveAnswers().catch(() => undefined);
    }, 250);

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, [answers, attempt, screen, saveAnswers]);

  const startAssessment = async () => {
    if (busy || cameraCheckLock.current || submittingRef.current || startLockRef.current || !online) return;
    if (!monitorConsent || !microphoneChecked || !preflightReady || !cameraReady || !cameraRef.current?.getVideoTracks().some(track => track.readyState === "live" && track.enabled)) return;
    setMonitorStatus("idle");
    startLockRef.current = true;
    if (document.documentElement.requestFullscreen) {
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        setError("Enable full screen before starting.");
        startLockRef.current = false;
        return;
      }
    }
    if (!cameraRef.current?.getVideoTracks().some(track => track.readyState === "live" && track.enabled)) {
      startLockRef.current = false;
      setError("Camera access was lost before starting.");
      return;
    }
    if (resumeAttempt && attemptRef.current) {
      startLockRef.current = false;
      setResumeAttempt(false);
      setTimeLeft(getRemainingSeconds(attemptRef.current.deadline));
      setScreen("assessment");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const payload = await requestApi("POST", {
        action: "start",
        consent: true,
        consentVersion: "live-proctoring-v1",
      });

      const root = asRecord(payload);
      const data = asRecord(root.data);
      if (data.result ?? root.result) {
        const finalResult = data.result ?? root.result;
        setResult(normalizeResult(finalResult));
        setInternshipFlow(extractInternshipFlow(finalResult, data, root));
        setScreen("result");
        return;
      }
      const source = data.attempt ?? root.attempt;
      const startedAttempt = normalizeAttempt(source);

      if (!startedAttempt) {
        throw new Error("The server did not return a valid assessment attempt.");
      }

      if (!startedAttempt.attemptId || !/^[a-f0-9]{24}$/i.test(startedAttempt.monitoringAttemptId)) {
        throw new Error("The assessment attempt ID is missing.");
      }

      if (!Number.isFinite(Date.parse(startedAttempt.deadline))) {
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
          question.options.some((option) => !option.id || !option.text) || new Set(question.options.map(option => option.id)).size !== 4,
      );

      if (invalidQuestion || new Set(startedAttempt.questions.map((q) => q.id)).size !== CONFIG.questionCount) {
        throw new Error(
          "Some assessment questions have invalid options. Please contact support.",
        );
      }

      const initialAnswers = Object.fromEntries(startedAttempt.questions.filter(q => q.options.some(o => o.id === startedAttempt.answers[q.id])).map(q => [q.id, startedAttempt.answers[q.id]]));

      setAttempt(startedAttempt);
      attemptRef.current = startedAttempt;
      setAnswers(initialAnswers);
      answersRef.current = initialAnswers;
      lastSavedRef.current = JSON.stringify(initialAnswers);
      const firstEasyIndex = startedAttempt.questions.findIndex((question) => question.difficulty === "easy");
      const initialIndex = firstEasyIndex >= 0 ? firstEasyIndex : 0;
      setCurrentIndex(initialIndex);
      setActiveSection(startedAttempt.questions[initialIndex]?.difficulty ?? "easy");
      setTimeLeft(getRemainingSeconds(startedAttempt.deadline));
      setScreen("assessment");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to start your assessment.",
      );
    } finally {
      startLockRef.current = false;
      setBusy(false);
    }
  };

  const selectAnswer = (questionId: string, optionId: string) => {
    if (submittingRef.current || !attemptRef.current?.attemptId || monitorStatus !== "monitoring" || !fullscreenActive || !online || getRemainingSeconds(attemptRef.current.deadline) <= 0) return;
    if (!attemptRef.current.questions.some((q) => q.id === questionId && q.options.some((o) => o.id === optionId))) return;

    const next = {
      ...answersRef.current,
      [questionId]: optionId,
    };

    answersRef.current = next;
    setAnswers(next);
    setSaveState("saving");
    setError("");

  };

  const submitAssessment = useCallback(
    async (automatic = false) => {
      if (submittingRef.current) return;

      const activeAttempt = attemptRef.current;

      if (!activeAttempt?.attemptId) {
        setError("Your assessment attempt could not be verified.");
        return;
      }

      if (!automatic && activeAttempt.questions.filter(q => q.options.some(o => o.id === answersRef.current[q.id])).length !== CONFIG.questionCount) {
        setError("Answer all 90 questions before submitting.");
        return;
      }
      submittingRef.current = true;
      setBusy(true);
      setConfirmSubmit(false);
      setMonitorStatus("idle");
      setScreen("submitting");
      setError("");

      try {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }

        await saveQueueRef.current.catch(() => undefined);
        await eventQueueRef.current.catch(() => undefined);

        const payload = await requestApi("POST", {
          action: "submit",
          attemptId: activeAttempt.attemptId,
          answers: Object.entries(answersRef.current).map(([questionId, answer]) => ({
            questionId,
            answer,
          })),
          autoSubmitted: automatic && getRemainingSeconds(activeAttempt.deadline) === 0,
        });

        const root = asRecord(payload);
        const data = asRecord(root.data);
        const resultSource = data.result ?? root.result ?? data.assessment ?? root.assessment;

        setResult(
          normalizeResult(
            resultSource ?? {
              status: asString(data.status ?? root.status, "pending"),
              message: asString(
                root.message,
                "Your assessment has been submitted successfully.",
              ),
            },
          ),
        );
        setInternshipFlow(extractInternshipFlow(resultSource, data, root));

        stopMedia();
        setScreen("result");
      } catch (cause) {
        submittingRef.current = false;
        setResumeAttempt(true);
        setScreen("instructions");
        setError(
          cause instanceof Error
            ? cause.message
            : "Submission failed. Your attempt is still active.",
        );
      } finally {
        setBusy(false);
      }
    },
    [requestApi, stopMedia],
  );

  useEffect(() => {
    if ((screen !== "assessment" && !(screen === "instructions" && resumeAttempt)) || !attempt?.deadline) return;

    const updateTimer = () => {
      const remaining = getRemainingSeconds(attempt.deadline);
      setTimeLeft(remaining);

      if (remaining <= 0 && !submittingRef.current && Date.now() >= nextAutoSubmitRef.current) {
        nextAutoSubmitRef.current = Date.now() + 10000;
        void submitAssessment(true);
      }
    };

    updateTimer();

    const interval = window.setInterval(updateTimer, 1000);

    return () => window.clearInterval(interval);
  }, [screen, attempt, resumeAttempt, submitAssessment]);

  const changeSection = (section: Difficulty) => {
    const requestedIndex = sectionOrder.indexOf(section);
    if (requestedIndex < 0 || requestedIndex > unlockedSectionIndex) return;
    const first = questions.findIndex((question) => question.difficulty === section);
    if (first >= 0) {
      setActiveSection(section);
      setCurrentIndex(first);
    }
  };

  const navigateToQuestion = (index: number) => {
    const question = questions[index];
    if (!question || question.difficulty !== activeSection) return;
    setCurrentIndex(index);
  };

  const goToNext = () => {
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
    if (activeSectionIndex > 0) {
      const previous = sectionQuestions[activeSectionIndex - 1];
      if (previous) setCurrentIndex(previous.index);
    }
  };

  const retrySave = async () => {
    try {
      await saveAnswers();
      setError("");
    } catch {
      setSaveState("unsaved");
    }
  };

  const continueAfterResult = () => {
    if (!result?.passed || !internshipFlow) return;
    if (internshipFlow.selectionAllowed && getRemainingSeconds(internshipFlow.selectionDeadlineAt) > 0) router.push("/student/internships");
    else if (internshipFlow.nextStep === "payment-required") router.push("/student/payment");
    else if (internshipFlow.nextStep === "operations-approval") router.push("/student/internships");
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
      <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6">
        <section className="mx-auto max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <header className="bg-slate-900 px-6 py-6 text-white sm:px-9">
            <p className="text-xs font-semibold tracking-widest text-blue-200">CYBERNET CAREERS</p>
            <h1 className="mt-2 text-2xl font-bold">Technical Assessment</h1>
            <p className="mt-2 text-sm text-slate-300">{studentName} · {assessment?.domain || studentDomain || "Technical Assessment"}</p>
          </header>
          <div className="p-5 sm:p-8">
            <div className="grid grid-cols-3 gap-3 text-center">
              {[["Questions", "90 MCQs"], ["Duration", "90 min"], ["Passing marks", "36/90"]].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-lg font-bold text-slate-900">{value}</p></div>)}
            </div>
            <p className="mt-5 text-sm leading-6 text-slate-600">30 questions per section. Answer all questions before submitting. Answers are saved automatically; the timer continues during interruptions.</p>
            <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-5">
              <h2 className="font-bold text-slate-900">Live assessment monitoring</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">Authorized assessment reviewers may view your live video during the assessment. Camera and microphone permissions are required before starting. Microphone access is checked and immediately released; audio is not transmitted or recorded. You can stop sharing at any time; answering will be unavailable until monitoring resumes. The official timer continues running. Camera access ends when you submit or leave this page.</p>
              <label className="mt-4 flex items-start gap-3 text-sm font-medium"><input type="checkbox" checked={monitorConsent} disabled={busy} onChange={event => { setMonitorConsent(event.target.checked); if (!event.target.checked) { stopMedia(); setMicrophoneChecked(false); setPreflightReady(false); } else void prepareCamera(); }} />I understand the monitoring requirements and wish to proceed.</label>
              <video ref={previewRef} autoPlay muted playsInline className="mt-4 aspect-video w-full max-w-sm rounded-xl bg-slate-950 object-contain" />
              <p role="status" className="mt-3 text-sm font-medium">{cameraBusy ? (cameraReady ? "Devices ready. Checking monitoring service…" : "Checking device permissions…") : cameraReady && preflightReady ? "Camera and microphone checks complete" : "Camera and microphone permissions required before starting"}</p>
              <button type="button" disabled={!monitorConsent || busy || (cameraBusy && !cameraReady)} onClick={() => { if (cameraReady) { stopMedia(); setMicrophoneChecked(false); setPreflightReady(false); } else void prepareCamera(); }} className="mt-3 rounded-xl bg-slate-900 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{cameraReady ? "Stop camera" : "Check camera and microphone"}</button>
              <p className="mt-3 text-xs text-slate-600">{resumeAttempt ? "Your existing assessment deadline continues running." : "Your assessment timer will not start during camera permission checks."} Live reviewer connectivity is established after the attempt is created.</p>
            </div>

            {error && (
              <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={busy || cameraBusy || !monitorConsent || !microphoneChecked || !preflightReady || !cameraReady || !online}
              onClick={() => void startAssessment()}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-blue-700 to-indigo-700 px-5 py-4 text-sm font-bold text-white shadow-lg shadow-blue-700/20 transition hover:-translate-y-0.5 hover:from-blue-800 hover:to-indigo-800 hover:shadow-xl disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  Starting assessment...
                </>
              ) : (
                <>
                  {resumeAttempt ? "Resume Assessment" : "Start Assessment"}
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
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-5">
        <section className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm sm:p-10">
          <div
            className={`mx-auto grid h-16 w-16 place-items-center rounded-2xl ${
              result.status === "pending" ||
              result.status === "submitted" ||
              result.status === "evaluating"
                ? "bg-amber-50 text-amber-600"
                : result.passed
                  ? "bg-emerald-50 text-emerald-600"
                  : "bg-red-50 text-red-600"
            }`}
          >
            {result.status === "pending" ||
            result.status === "submitted" ||
            result.status === "evaluating" ? (
              <Clock3 className="h-8 w-8" />
            ) : result.passed ? (
              <CheckCircle2 className="h-8 w-8" />
            ) : (
              <XCircle className="h-8 w-8" />
            )}
          </div>

          <h1 className="mt-5 text-2xl font-bold text-slate-900">
            {result.status === "pending" ||
            result.status === "submitted" ||
            result.status === "evaluating"
              ? "Evaluation Pending"
              : result.passed
                ? "Assessment Passed"
                : "Assessment Result"}
          </h1>

          <p className="mt-2 text-sm leading-6 text-slate-600">
            {result.message}
          </p>

          <div className="mt-6 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Score</p>
              <p className="mt-1 text-lg font-bold text-slate-900">
                {result.score === null
                  ? "Pending"
                  : `${result.score}/${CONFIG.totalMarks}`}
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Percentage</p>
              <p className="mt-1 text-lg font-bold text-slate-900">
                {result.percentage === null
                  ? "Pending"
                  : `${result.percentage}%`}
              </p>
            </div>
          </div>

          {result.passed && internshipFlow?.selectionAllowed && selectionSeconds > 0 ? (
            <div className="mt-6 space-y-3">
              <p className="text-sm text-slate-600">Select your assigned internship plan within the official 72-hour window. Student Operations review follows verified payment.</p>
              <div className="grid grid-cols-3 gap-2 text-sm">{[["1 Month", "₹499"], ["3 Months", "₹999"], ["6 Months", "₹1699"]].map(([duration, price]) => <div key={duration} className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">{duration}</p><strong>{price}</strong></div>)}</div>
              <p className="text-sm text-slate-600">Selection closes in <strong className="font-mono text-slate-900">{formatTime(selectionSeconds)}</strong></p>
              <button type="button" onClick={continueAfterResult} className="w-full rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white">Continue to Internship Selection</button>
            </div>
          ) : result.passed && ["payment-required", "operations-approval"].includes(internshipFlow?.nextStep ?? "") ? (
            <button type="button" onClick={continueAfterResult} className="mt-6 w-full rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white">{internshipFlow?.nextStep === "payment-required" ? "Continue to Payment" : "View Internship Status"}</button>
          ) : (
            <button type="button" onClick={() => void loadAssessment()} className="mt-6 w-full rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-700">Refresh result</button>
          )}
        </section>
      </main>
    );
  }

  if (screen !== "assessment" || !attempt || !currentQuestion) {
    return null;
  }

  return (
    <main className="fixed inset-0 z-40 flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[#f3f6fb] text-slate-900">
      <header className="z-30 flex h-[68px] shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 shadow-sm sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-600 text-white">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-extrabold sm:text-base">CyberNet Careers · Assessment</h1>
            <p className="truncate text-xs text-slate-500">{assessment?.domain || studentDomain || "Technical Assessment"} · 90 MCQs</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className={`flex items-center gap-2 rounded-xl px-3 py-2 font-mono text-sm font-extrabold tabular-nums sm:text-base ${timeLeft <= 300 ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-700"}`}>
            <Clock3 className="h-4 w-4" />{formatTime(timeLeft)}
          </div>
          <button type="button" onClick={() => {
            if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => undefined);
          }} className="hidden items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 sm:flex">
            <Maximize2 className="h-4 w-4" /> Full screen
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-3 sm:p-5">
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {(["easy", "medium", "hard"] as Difficulty[]).map((section) => {
                const count = questions.filter((question) => question.difficulty === section).length;
                const answered = questions.filter((question) => question.difficulty === section && isAnswered(answers[question.id])).length;
                const active = activeSection === section;
                const locked = sectionOrder.indexOf(section) > unlockedSectionIndex;
                const complete = count === 30 && answered === 30;
                return (
                  <button key={section} type="button" onClick={() => changeSection(section)} disabled={locked || busy} aria-current={active ? "step" : undefined} className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-extrabold capitalize transition sm:text-sm ${active ? "border-blue-600 bg-blue-600 text-white shadow-md shadow-blue-600/20" : complete ? "border-emerald-200 bg-emerald-50 text-emerald-800" : locked ? "cursor-not-allowed border-slate-100 bg-slate-100 text-slate-400" : "border-slate-200 bg-white text-slate-700 hover:border-blue-300"}`}>
                    {complete && <CheckCircle2 className="h-4 w-4" />}
                    {locked && <ShieldCheck className="h-3.5 w-3.5" />}
                    {section} <span className={active ? "text-blue-100" : "text-slate-400"}>{answered}/{count || 30}</span>
                  </button>
                );
              })}
            </div>
            <div className="text-right text-xs font-semibold text-slate-500">
              Question {currentIndex + 1} / 90 · {currentQuestion.difficulty.toUpperCase()} section
            </div>
          </div>

          <div className="mb-3 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">{activeSection} section · Questions {sectionPosition * 30 + 1}–{sectionPosition * 30 + 30}</p>
              <p className="mt-1 text-xs text-slate-500">{sectionAnsweredCount}/30 answered in this section · Complete all questions to unlock the next section</p>
            </div>
            <span className="shrink-0 rounded-lg bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700">1 mark · No negative marking</span>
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
                  <button key={`${currentQuestion.id}-${option.id}`} type="button" onClick={() => selectAnswer(currentQuestion.id, option.id)} disabled={busy || monitorStatus !== "monitoring" || !online || !fullscreenActive} aria-pressed={selected} className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition sm:p-5 ${selected ? "border-blue-600 bg-blue-50 ring-2 ring-blue-100" : "border-slate-200 bg-white hover:border-blue-300 hover:bg-slate-50"}`}>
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
                  {isLastQuestionInSection ? `Continue to ${nextSection}` : "Save & Next"} <ArrowRight className="h-4 w-4" />
                </button>
              ) : isLastQuestionInSection ? (
                <button type="button" disabled={busy || !activeSectionComplete} onClick={() => setConfirmSubmit(true)} className="rounded-xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-40">Submit Assessment</button>
              ) : (
                <button type="button" disabled={busy} onClick={goToNext} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-blue-700 disabled:opacity-40">Save & Next <ArrowRight className="h-4 w-4" /></button>
              )}
            </div>
          </div>
          {(monitorStatus === "error" || monitorStatus === "stopped") && <div role="alert" className="mt-2 shrink-0 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">Monitoring interrupted. Return to device checks to resume. Your timer continues. <button type="button" className="font-bold underline" onClick={() => { stopMedia(); setMonitorConsent(false); setMicrophoneChecked(false); setPreflightReady(false); setResumeAttempt(true); setScreen("instructions"); }}>Device checks</button></div>}
          {error && <div role="alert" className="mt-2 shrink-0 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>}
        </section>

        <aside className="flex max-h-[34dvh] w-full shrink-0 flex-col overflow-y-auto border-t border-slate-200 bg-white p-3 lg:max-h-none lg:w-[310px] lg:border-l lg:border-t-0 lg:p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-extrabold">Question palette</h2>
            <span className="text-xs font-bold text-slate-500">{answeredCount}/90</span>
          </div>
          <div className="grid grid-cols-10 gap-1.5 sm:grid-cols-15 lg:grid-cols-5">
            {sectionQuestions.map(({ question, index }) => {
              const selected = index === currentIndex;
              const done = isAnswered(answers[question.id]);
              return (
                <button key={question.id} type="button" onClick={() => navigateToQuestion(index)} aria-label={`Question ${index + 1}${done ? ", answered" : ", unanswered"}`} aria-current={selected ? "step" : undefined} className={`grid aspect-square min-h-8 place-items-center rounded-lg text-xs font-bold transition ${selected ? "bg-blue-600 text-white ring-2 ring-blue-200" : done ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{index + 1}</button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-blue-600" /> Current</span>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-emerald-500" /> Answered</span>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-slate-300" /> Unanswered</span>
          </div>
          <div className="mt-3 rounded-xl bg-slate-50 p-3">
            <div className="flex justify-between text-xs"><span className="text-slate-500">Overall progress</span><strong>{progress}%</strong></div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} /></div>
            <p className="mt-2 text-[11px] text-slate-500">{answeredCount} answered · {90 - answeredCount} remaining</p>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
            <div className="rounded-lg bg-emerald-50 p-2"><strong className="block text-emerald-800">{easyCount}/30</strong><span className="text-emerald-700">Easy</span></div>
            <div className="rounded-lg bg-amber-50 p-2"><strong className="block text-amber-800">{mediumCount}/30</strong><span className="text-amber-700">Medium</span></div>
            <div className="rounded-lg bg-rose-50 p-2"><strong className="block text-rose-800">{hardCount}/30</strong><span className="text-rose-700">Hard</span></div>
          </div>
          <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-500">Answer sync</span>
            <strong className={saveState === "saved" ? "text-emerald-700" : saveState === "saving" ? "text-blue-700" : "text-red-600"}>{saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving..." : "Not saved"}</strong>
          </div>
          <div className="mt-3">
            <StudentCamera key={attempt.attemptId} attemptId={attempt.monitoringAttemptId} active={timeLeft > 0} preparedStream={cameraStream} preauthorized={monitorConsent} onStatusChange={setMonitorStatus} />

          </div>
          {integrityError && <p role="alert" className="mt-2 text-xs text-amber-700">Activity sync interrupted.</p>}
          {!online && <p role="alert" className="mt-2 text-xs text-red-700">Offline. Reconnect to save answers.</p>}
          {saveState === "unsaved" && <button type="button" onClick={() => void retrySave()} className="mt-2 text-xs font-bold text-blue-700">Retry saving</button>}
          {proctorWarning && <div role="alert" className="mt-3 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-4 text-amber-800"><AlertTriangle className="h-4 w-4 shrink-0" />{proctorWarning}</div>}
          <button type="button" disabled={answeredCount !== CONFIG.questionCount || busy} onClick={() => setConfirmSubmit(true)} className="mt-3 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-extrabold text-slate-700 hover:bg-slate-50">Finish Assessment</button>
        </aside>
      </div>

      {!fullscreenActive && (
        <div className="fixed inset-0 z-[65] grid place-items-center bg-slate-950/85 p-5">
          <section className="w-full max-w-md rounded-2xl bg-white p-6 text-center">
            <Monitor className="mx-auto h-9 w-9 text-blue-600" />
            <h2 className="mt-3 text-lg font-bold">Full-screen mode required</h2>
            <p className="mt-2 text-sm">Your assessment timer continues running.</p>
            <button type="button" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => setProctorWarning("Full screen unavailable. Please retry."))} className="mt-5 rounded-xl bg-blue-600 px-4 py-3 text-white">Return to full screen</button>
            {proctorWarning && <p role="alert">{proctorWarning}</p>}
          </section>
        </div>
      )}

      {confirmSubmit && fullscreenActive && monitorStatus === "monitoring" && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="submit-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="submit-title" className="text-xl font-extrabold text-slate-900">Submit assessment?</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">You have answered {answeredCount} out of 90 questions. {90 - answeredCount} questions are unanswered. Unanswered questions receive zero marks.</p>
            <p className="mt-3 text-sm font-semibold text-amber-700">You cannot restart after submission.</p>
            <div className="mt-6 flex gap-3">
              <button type="button" disabled={busy} onClick={() => setConfirmSubmit(false)} className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700">Continue Exam</button>
              <button type="button" disabled={busy || !online || answeredCount !== CONFIG.questionCount} onClick={() => void submitAssessment(false)} className="flex-1 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">Submit Now</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}