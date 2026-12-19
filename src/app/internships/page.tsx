
import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/home/Navbar";
import Footer from "@/components/home/Footer";
import StructuredData from "@/components/seo/StructuredData";
import {
  COMPANY,
  SITE,
  INTERNSHIP_PUBLIC_INFO,
} from "@/config/seo";
import { createPageMetadata } from "@/lib/seo";

const title =
  "Software Development Internships | CyberNet Careers (CNT)";

const description = `Explore software development internships at ${SITE.name}, an initiative of ${COMPANY.name} (CNT). Discover six technology domains, internship plans, assessment eligibility, secure payment and the student admission process.`;

export const metadata: Metadata = createPageMetadata({
  path: "/internships",
  title,
  description,
});

const {
  assessment,
  plans,
  selectionWindowHours,
  currency,
  pricingNotice,
} = INTERNSHIP_PUBLIC_INFO;

type DomainIcon =
  | "java"
  | "python"
  | "frontend"
  | "backend"
  | "web"
  | "mern";

type InternshipDomain = Readonly<{
  id: DomainIcon;
  name: string;
  description: string;
  skills: readonly string[];
}>;

const domains = [
  {
    id: "java",
    name: "Java Full Stack Development",
    description:
      "Develop practical full-stack applications using Java, server-side architecture, databases and modern frontend technologies.",
    skills: ["Java", "REST APIs", "SQL", "Frontend"],
  },
  {
    id: "python",
    name: "Python Full Stack Development",
    description:
      "Build web applications using Python, backend development workflows, database integration and responsive user interfaces.",
    skills: ["Python", "Web APIs", "Databases", "Frontend"],
  },
  {
    id: "frontend",
    name: "Frontend Development",
    description:
      "Create responsive, accessible and interactive user interfaces using modern frontend development technologies.",
    skills: ["HTML", "CSS", "JavaScript", "React"],
  },
  {
    id: "backend",
    name: "Backend Development",
    description:
      "Explore server-side programming, secure authentication, API development, database operations and application architecture.",
    skills: ["REST APIs", "Authentication", "SQL", "Backend"],
  },
  {
    id: "web",
    name: "Web Development",
    description:
      "Build responsive websites and practical web applications through structured learning and development projects.",
    skills: ["HTML", "CSS", "JavaScript", "Web Projects"],
  },
  {
    id: "mern",
    name: "MERN Stack Development",
    description:
      "Develop full-stack JavaScript applications using MongoDB, Express, React and Node.js.",
    skills: ["MongoDB", "Express", "React", "Node.js"],
  },
] as const satisfies readonly InternshipDomain[];

const stages = [
  {
    title: "Application and Email Verification",
    description:
      "Submit accurate personal and academic information through the official application form and verify your registered email address.",
  },
  {
    title: "Main Admin Approval",
    description:
      "The Main Admin reviews your application. Approved applicants receive their initial student login credentials through their registered email address.",
  },
  {
    title: "Entrance Assessment",
    description: `Complete ${assessment.questions} multiple-choice questions within ${assessment.durationMinutes} minutes. A minimum score of ${assessment.passingMarks} out of ${assessment.totalMarks} is required to pass.`,
  },
  {
    title: "Internship Plan Selection",
    description: `After your official passing result is declared, select an available internship plan within your assigned technology domain before the ${selectionWindowHours}-hour selection deadline.`,
  },
  {
    title: "Secure Payment Verification",
    description:
      "Complete payment through Razorpay using the authenticated student portal. The server validates the selected plan, payable amount and payment evidence before confirming payment.",
  },
  {
    title: "Student Operations Approval",
    description:
      "Successfully verified payment automatically initiates Student Operations review. No separate Student Operations approval is required before plan selection or payment.",
  },
  {
    title: "Student Dashboard Activation",
    description:
      "After Student Operations approval and the required credential issuance, access your internship dashboard, assigned projects and structured learning activities.",
  },
] as const;

const questions = [
  {
    question: "Who can apply for an internship?",
    answer:
      "Students and eligible applicants can submit an application through the official CyberNet Careers platform. Admission is subject to application verification, Main Admin approval, assessment performance and applicable program requirements.",
  },
  {
    question: "Is Main Admin approval required?",
    answer:
      "Yes. Your application must be reviewed and approved by the Main Admin before initial student credentials are issued and assessment access is authorized.",
  },
  {
    question: "What is the entrance assessment pattern?",
    answer: `The entrance assessment contains ${assessment.questions} multiple-choice questions with a total of ${assessment.totalMarks} marks. The duration is ${assessment.durationMinutes} minutes, and the minimum passing score is ${assessment.passingMarks} marks.`,
  },
  {
    question: "Does the entrance assessment include coding questions?",
    answer:
      "No. The entrance assessment is multiple-choice based. Practical coding exercises and development projects may form part of the internship learning activities after dashboard activation.",
  },
  {
    question: "Can I select any internship domain?",
    answer:
      "No. Internship plan selection is restricted to your assigned technology domain and the eligible programs available to your student account.",
  },
  {
    question: "How long do I have to select an internship plan?",
    answer: `Eligible students must select an available internship plan within ${selectionWindowHours} hours of the official passing assessment result declaration. The selection deadline is enforced by the student portal.`,
  },
  {
    question: "What happens if my selection deadline expires?",
    answer:
      "New plan selection becomes unavailable after the applicable deadline expires. Contact the official support team if you require assistance. An expired selection window does not automatically renew.",
  },
  {
    question: "Can I pay before passing the assessment?",
    answer:
      "No. Main Admin approval, an official passing assessment result and an eligible internship plan selection are required before checkout becomes available.",
  },
  {
    question: "Are the displayed plan fees final?",
    answer:
      "The displayed fees are informational. The authenticated student portal validates the selected internship, applicable plan, availability, eligibility and authoritative payable amount before creating a payment order.",
  },
  {
    question: "Is Student Operations approval required before payment?",
    answer:
      "No. Student Operations review begins after successful server-side payment verification. Students do not require a separate Student Operations approval before selecting an eligible plan or completing payment.",
  },
  {
    question: "Does payment immediately activate my dashboard?",
    answer:
      "No. Verified payment is followed by Student Operations review and approval. Dashboard access becomes available only after the applicable authorization and credential issuance requirements are completed.",
  },
  {
    question: "When can I receive an internship certificate?",
    answer:
      "Certificate eligibility requires 100% eligible internship progress and fulfillment of the applicable completion, verification and approval requirements. Payment alone does not qualify a student for a certificate.",
  },
  {
    question: "Does the internship guarantee employment?",
    answer:
      "No. The internship supports practical learning, technical skill development and professional career preparation. Employment, placement, salary and stipend are not guaranteed.",
  },
] as const;

const sectionClass =
  "mx-auto flex w-full max-w-7xl flex-col items-center px-5 py-16 text-center sm:px-8 sm:py-20 lg:px-10 lg:py-24";

const headingClass =
  "mx-auto max-w-3xl text-balance text-[clamp(2rem,5vw,3.5rem)] font-black leading-[1.12] tracking-[-0.045em] text-slate-950";

const paragraphClass =
  "mx-auto max-w-2xl text-pretty text-sm leading-7 text-slate-600 sm:text-base sm:leading-8";

const focusClass =
  "outline-none focus-visible:ring-4 focus-visible:ring-blue-500/25 focus-visible:ring-offset-2";

const primaryButtonClass =
  `inline-flex min-h-12 items-center justify-center gap-3 rounded-xl bg-blue-700 px-7 py-3.5 text-center text-sm font-bold !text-white shadow-lg shadow-blue-600/15 transition-colors hover:bg-blue-800 motion-reduce:transition-none ${focusClass}`;

const secondaryButtonClass =
  `inline-flex min-h-12 items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-7 py-3.5 text-center text-sm font-bold !text-slate-900 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:!text-blue-700 motion-reduce:transition-none ${focusClass}`;

const validCurrency =
  typeof currency === "string" &&
  /^[A-Z]{3}$/.test(currency)
    ? currency
    : "INR";

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: validCurrency,
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const publicPlans = Array.from(
  new Map(
    plans
      .filter(
        (plan) =>
          Number.isInteger(plan.months) &&
          plan.months > 0 &&
          typeof plan.amount === "number" &&
          Number.isFinite(plan.amount) &&
          plan.amount > 0
      )
      .map((plan) => [plan.months, plan] as const)
  ).values()
).sort((first, second) => first.months - second.months);

const assessmentMetrics = [
  {
    label: "Assessment Questions",
    value: `${assessment.questions}`,
    detail: "Multiple-choice questions",
  },
  {
    label: "Assessment Duration",
    value: `${assessment.durationMinutes}`,
    detail: "Minutes",
  },
  {
    label: "Minimum Passing Score",
    value: `${assessment.passingMarks}/${assessment.totalMarks}`,
    detail: "Required marks",
  },
  {
    label: "Plan Selection Window",
    value: `${selectionWindowHours}h`,
    detail: "After official passing result",
  },
] as const;

function SectionLabel({
  children,
}: {
  children: string;
}) {
  return (
    <div className="inline-flex max-w-full items-center justify-center gap-2.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-2">
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full bg-blue-600"
      />

      <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-700 sm:text-xs">
        {children}
      </span>
    </div>
  );
}

function SectionAccent() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto mt-7 h-1 w-14 rounded-full bg-blue-600"
    />
  );
}

function ArrowIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="m5 12 4 4L19 6" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}

function DomainSymbol({
  icon,
}: {
  icon: DomainIcon;
}) {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {icon === "java" && (
        <>
          <path d="M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z" />
          <path d="M17 11h2a3 3 0 0 1 0 6h-2" />
          <path d="M3 22h17" />
          <path d="M9 7c-3-3 3-3 0-6" />
          <path d="M14 7c-2-2 2-3 1-5" />
        </>
      )}

      {icon === "python" && (
        <>
          <path d="M12 2H8a4 4 0 0 0-4 4v3h8a3 3 0 0 1 3 3v2" />
          <path d="M12 22h4a4 4 0 0 0 4-4v-3h-8a3 3 0 0 1-3-3v-2" />
          <path d="M4 7H3a2 2 0 0 0-2 2v5a3 3 0 0 0 3 3h5" />
          <path d="M20 17h1a2 2 0 0 0 2-2v-5a3 3 0 0 0-3-3h-5V5a3 3 0 0 0-3-3" />
          <path d="M8 5h.01M16 19h.01" strokeWidth="2.5" />
        </>
      )}

      {icon === "frontend" && (
        <>
          <rect x="2" y="3" width="20" height="18" rx="3" />
          <path d="M2 8h20" />
          <path d="m8 12-3 3 3 3" />
          <path d="m16 12 3 3-3 3" />
          <path d="m13 11-2 8" />
        </>
      )}

      {icon === "backend" && (
        <>
          <rect x="3" y="3" width="18" height="7" rx="2" />
          <rect x="3" y="14" width="18" height="7" rx="2" />
          <path d="M7 6.5h.01M7 17.5h.01" strokeWidth="3" />
          <path d="M11 6.5h6M11 17.5h6" />
          <path d="M12 10v4" />
        </>
      )}

      {icon === "web" && (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a16 16 0 0 1 0 20" />
          <path d="M12 2a16 16 0 0 0 0 20" />
          <path d="M4 6.5h16M4 17.5h16" />
        </>
      )}

      {icon === "mern" && (
        <>
          <path d="m12 2 10 5-10 5L2 7Z" />
          <path d="m2 12 10 5 10-5" />
          <path d="m2 17 10 5 10-5" />
        </>
      )}
    </svg>
  );
}

export default function InternshipsPage() {
  return (
    <>
      <StructuredData
        path="/internships"
        title={title}
        description={description}
        kind="CollectionPage"
      />

      <div className="flex min-h-screen w-full flex-col bg-white text-slate-950">
        <a
          href="#main-content"
          className="skip-link"
        >
          Skip to main content
        </a>

        <Navbar />

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1"
        >
          <section
            aria-labelledby="internships-heading"
            className="relative isolate overflow-hidden border-b border-slate-100 bg-white"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
            >
              <div className="absolute left-1/2 top-1/2 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.065] blur-[110px]" />

              <div className="absolute -left-48 top-1/3 size-96 rounded-full bg-blue-400/[0.035] blur-[110px]" />

              <div className="absolute -right-48 bottom-0 size-96 rounded-full bg-cyan-400/[0.035] blur-[110px]" />
            </div>

            <div className="mx-auto flex w-full max-w-7xl flex-col items-center px-5 pb-16 pt-8 text-center sm:px-8 sm:pb-20 sm:pt-10 lg:px-10 lg:pb-24">
              <nav
                aria-label="Breadcrumb"
                className="mb-10 sm:mb-12"
              >
                <ol className="flex flex-wrap items-center justify-center gap-3 text-xs font-medium text-slate-500 sm:text-sm">
                  <li>
                    <Link
                      href="/"
                      className={`rounded-sm !text-slate-600 transition-colors hover:!text-blue-700 ${focusClass}`}
                    >
                      Home
                    </Link>
                  </li>

                  <li
                    aria-hidden="true"
                    className="text-slate-300"
                  >
                    /
                  </li>

                  <li
                    aria-current="page"
                    className="font-semibold text-blue-700"
                  >
                    Internships
                  </li>
                </ol>
              </nav>

              <SectionLabel>
                Technology Internship Programs
              </SectionLabel>

              <h1
                id="internships-heading"
                className="mx-auto mt-7 max-w-5xl text-balance text-[clamp(2.4rem,6vw,4.75rem)] font-black leading-[1.1] tracking-[-0.05em] text-slate-950"
              >
                Build your future with{" "}
                <span className="text-blue-600">
                  software development internships
                </span>
              </h1>

              <p className="mt-5 text-sm font-semibold uppercase tracking-[0.16em] text-slate-500 sm:text-base">
                Learn · Build · Develop
              </p>

              <p className={`${paragraphClass} mt-6 max-w-3xl lg:text-lg`}>
                Explore structured technology internships,
                practical development projects and professional
                skill development through {SITE.name}, an
                initiative of {COMPANY.name} (CNT).
              </p>

              <div className="mx-auto mt-8 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center">
                <Link
                  href="/apply"
                  className={primaryButtonClass}
                >
                  Apply for Internship
                  <ArrowIcon />
                </Link>

                <Link
                  href="/login"
                  className={secondaryButtonClass}
                >
                  Student Login
                  <ArrowIcon />
                </Link>
              </div>

              <ul className="mx-auto mt-8 flex max-w-3xl flex-wrap items-center justify-center gap-x-6 gap-y-3 text-xs font-semibold text-slate-600 sm:text-sm">
                {[
                  "Six Technology Domains",
                  "Structured Assessment",
                  "Practical Projects",
                ].map((item) => (
                  <li
                    key={item}
                    className="inline-flex items-center justify-center gap-2"
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700">
                      <CheckIcon />
                    </span>

                    {item}
                  </li>
                ))}
              </ul>

              <p className="mx-auto mt-6 max-w-2xl text-xs leading-6 text-slate-500 sm:text-sm">
                Applications, admission, program availability
                and eligibility are subject to server-side
                validation and the applicable administrative
                approval requirements.
              </p>

              <SectionAccent />
            </div>
          </section>

          <section
            id="domains"
            aria-labelledby="domains-heading"
            className="scroll-mt-24 border-b border-slate-100 bg-slate-50"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Explore Our Domains
              </SectionLabel>

              <h2
                id="domains-heading"
                className={`${headingClass} mt-6`}
              >
                Six technology{" "}
                <span className="text-blue-600">
                  internship domains
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Develop practical technical skills through
                structured learning pathways and projects
                within your assigned technology domain.
              </p>

              <SectionAccent />

              <ul className="mx-auto mt-10 grid w-full max-w-6xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
                {domains.map((domain, index) => (
                  <li
                    key={domain.id}
                    className="flex min-w-0"
                  >
                    <article
                      aria-labelledby={`domain-${domain.id}`}
                      className="group relative flex h-full w-full flex-col items-center overflow-hidden rounded-3xl border border-slate-200 bg-white px-6 py-8 text-center shadow-sm transition-[border-color,box-shadow] duration-300 hover:border-blue-200 hover:shadow-xl hover:shadow-blue-600/[0.07] motion-safe:transition-all motion-safe:hover:-translate-y-1 motion-reduce:transition-none sm:px-7"
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute left-1/2 top-0 h-32 w-48 -translate-x-1/2 rounded-full bg-blue-500/[0.035] blur-3xl"
                      />

                      <span className="relative inline-flex rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-blue-700">
                        Domain{" "}
                        {String(index + 1).padStart(2, "0")}
                      </span>

                      <div className="relative mt-5 flex size-[72px] shrink-0 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700 transition-colors duration-300 group-hover:border-blue-600 group-hover:bg-blue-600 group-hover:text-white motion-reduce:transition-none">
                        <DomainSymbol icon={domain.id} />
                      </div>

                      <h3
                        id={`domain-${domain.id}`}
                        className="relative mt-6 flex min-h-[56px] items-center justify-center text-balance text-lg font-extrabold leading-snug tracking-tight text-slate-950 sm:text-xl"
                      >
                        {domain.name}
                      </h3>

                      <p className="relative mt-3 max-w-sm flex-1 text-sm leading-7 text-slate-600">
                        {domain.description}
                      </p>

                      <ul
                        aria-label={`${domain.name} learning topics`}
                        className="relative mt-6 flex flex-wrap items-center justify-center gap-2"
                      >
                        {domain.skills.map((skill) => (
                          <li
                            key={skill}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold leading-5 text-slate-600"
                          >
                            {skill}
                          </li>
                        ))}
                      </ul>

                      <div
                        aria-hidden="true"
                        className="mt-7 h-1 w-10 rounded-full bg-blue-100 transition-colors group-hover:bg-blue-600 motion-reduce:transition-none"
                      />
                    </article>
                  </li>
                ))}
              </ul>

              <p className="mx-auto mt-8 max-w-3xl text-xs leading-6 text-slate-500 sm:text-sm">
                These are internship learning domains, not
                a real-time list of open positions or available
                seats. Actual program availability is determined
                by the authenticated student portal.
              </p>
            </div>
          </section>

          <section
            id="eligibility"
            aria-labelledby="eligibility-heading"
            className="scroll-mt-24 bg-white"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Assessment and Eligibility
              </SectionLabel>

              <h2
                id="eligibility-heading"
                className={`${headingClass} mt-6`}
              >
                Understand your{" "}
                <span className="text-blue-600">
                  internship eligibility
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Internship plan selection becomes available
                only after application verification, Main Admin
                approval and an official passing assessment
                result.
              </p>

              <SectionAccent />

              <dl className="mx-auto mt-10 grid w-full max-w-6xl auto-rows-fr grid-cols-2 gap-3 sm:mt-12 sm:gap-5 lg:grid-cols-4">
                {assessmentMetrics.map((metric) => (
                  <div
                    key={metric.label}
                    className="flex min-w-0 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 px-3 py-6 text-center shadow-sm sm:px-5 sm:py-8"
                  >
                    <dt className="text-xs font-semibold leading-5 text-slate-600 sm:text-sm">
                      {metric.label}
                    </dt>

                    <dd className="mt-3 text-[clamp(1.65rem,5vw,3rem)] font-black leading-none tracking-tight tabular-nums text-blue-700">
                      {metric.value}
                    </dd>

                    <dd className="mt-3 text-[11px] leading-5 text-slate-500 sm:text-xs">
                      {metric.detail}
                    </dd>
                  </div>
                ))}
              </dl>

              <div className="mx-auto mt-10 w-full max-w-4xl rounded-3xl border border-blue-100 bg-blue-50/50 px-6 py-8 text-center sm:px-10">
                <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-blue-100 bg-white text-blue-700 shadow-sm">
                  <ShieldIcon />
                </div>

                <h3 className="mt-5 text-xl font-extrabold tracking-tight text-slate-950">
                  Mandatory admission requirements
                </h3>

                <ul className="mx-auto mt-6 grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
                  {[
                    "Verified application and registered email",
                    "Official Main Admin approval",
                    "Passing entrance assessment result",
                    "Valid assigned-domain internship plan",
                    "Active plan selection deadline",
                    "Successful server-side payment verification",
                  ].map((requirement) => (
                    <li
                      key={requirement}
                      className="flex items-center justify-center gap-2.5 rounded-xl border border-blue-100 bg-white px-4 py-4 text-center text-xs font-semibold leading-6 text-slate-700 sm:text-sm"
                    >
                      <span className="shrink-0 text-blue-700">
                        <CheckIcon />
                      </span>

                      {requirement}
                    </li>
                  ))}
                </ul>

                <p className="mx-auto mt-6 max-w-2xl text-xs leading-6 text-slate-600 sm:text-sm">
                  The official assessment result determines
                  the plan selection deadline. Student
                  Operations approval is required after
                  successful payment verification and before
                  dashboard activation.
                </p>
              </div>
            </div>
          </section>

          <section
            id="plans"
            aria-labelledby="plans-heading"
            className="relative isolate scroll-mt-24 overflow-hidden border-y border-slate-100 bg-slate-50"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -z-10 size-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.045] blur-[110px]"
            />

            <div className={sectionClass}>
              <SectionLabel>
                Internship Plans
              </SectionLabel>

              <h2
                id="plans-heading"
                className={`${headingClass} mt-6`}
              >
                Choose your{" "}
                <span className="text-blue-600">
                  internship duration
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Eligible students can select an available
                internship plan in their assigned technology
                domain after successfully passing the
                entrance assessment.
              </p>

              <SectionAccent />

              {publicPlans.length > 0 ? (
                <ul
                  aria-label="Internship plan fees"
                  className="mx-auto mt-10 flex w-full max-w-6xl flex-wrap items-stretch justify-center gap-5 sm:mt-12 sm:gap-6"
                >
                  {publicPlans.map((plan) => (
                    <li
                      key={plan.months}
                      className="flex w-full max-w-sm min-w-0 sm:w-[calc(50%_-_12px)] lg:w-[calc(33.333%_-_16px)]"
                    >
                      <article className="group relative flex h-full w-full flex-col items-center overflow-hidden rounded-3xl border border-slate-200 bg-white px-6 py-9 text-center shadow-sm transition-[border-color,box-shadow] duration-300 hover:border-blue-300 hover:shadow-xl hover:shadow-blue-600/[0.08] motion-safe:transition-all motion-safe:hover:-translate-y-1 motion-reduce:transition-none sm:px-7">
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute left-1/2 top-0 h-36 w-56 -translate-x-1/2 rounded-full bg-blue-500/[0.04] blur-3xl"
                        />

                        <div className="relative flex size-16 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-2xl font-black tabular-nums text-blue-700">
                          {plan.months}
                        </div>

                        <h3 className="relative mt-5 text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
                          {plan.months}{" "}
                          {plan.months === 1
                            ? "Month"
                            : "Months"}
                        </h3>

                        <p className="mt-2 text-xs font-semibold uppercase tracking-widest text-slate-500">
                          Internship Plan
                        </p>

                        <div className="mt-6">
                          <p className="text-[clamp(2.5rem,6vw,3.5rem)] font-black leading-none tracking-tight tabular-nums text-blue-700">
                            {money.format(plan.amount)}
                          </p>

                          <p className="mt-3 text-xs font-medium text-slate-500">
                            Total displayed plan fee
                          </p>
                        </div>

                        <div
                          aria-hidden="true"
                          className="my-7 h-px w-full bg-slate-100"
                        />

                        <ul className="flex w-full flex-1 flex-col items-center gap-4">
                          {[
                            "Assigned-domain learning",
                            "Structured internship activities",
                            "Practical development projects",
                            "Authorized student dashboard",
                            "Completion-based certificate eligibility",
                          ].map((feature) => (
                            <li
                              key={feature}
                              className="flex items-center justify-center gap-2 text-xs font-medium leading-6 text-slate-600 sm:text-sm"
                            >
                              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700">
                                <CheckIcon />
                              </span>

                              {feature}
                            </li>
                          ))}
                        </ul>

                        <div className="mt-8 w-full rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-center text-xs font-semibold leading-6 text-blue-800">
                          Available after assessment
                          qualification
                        </div>

                        <p className="mt-4 text-xs leading-6 text-slate-500">
                          Subject to official eligibility,
                          assigned-domain availability and
                          student portal validation.
                        </p>
                      </article>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mx-auto mt-10 w-full max-w-2xl rounded-2xl border border-slate-200 bg-white px-6 py-8 text-center">
                  <h3 className="text-lg font-extrabold text-slate-950">
                    Plan information unavailable
                  </h3>

                  <p className="mt-3 text-sm leading-7 text-slate-600">
                    Internship plan information is currently
                    unavailable. Please contact the official
                    support team for assistance.
                  </p>

                  <Link
                    href="/contact"
                    className={`${secondaryButtonClass} mt-5`}
                  >
                    Contact Support
                    <ArrowIcon />
                  </Link>
                </div>
              )}

              <div className="mx-auto mt-8 w-full max-w-4xl rounded-2xl border border-blue-100 bg-white px-5 py-6 text-center sm:px-8">
                <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                  <ShieldIcon />
                </div>

                <h3 className="mt-4 text-base font-extrabold text-slate-950">
                  Important payment information
                </h3>

                <p className="mx-auto mt-3 max-w-3xl text-xs leading-6 text-slate-600 sm:text-sm">
                  {pricingNotice} These are internship plan
                  fees, not salary or stipend amounts. The
                  authenticated student portal determines the
                  authoritative payable amount before payment.
                </p>

                <p className="mx-auto mt-3 max-w-3xl text-xs leading-6 text-slate-600 sm:text-sm">
                  Payment is available only after Main Admin
                  approval, an official passing assessment
                  result and eligible plan selection. Review
                  the{" "}
                  <Link
                    href="/terms-and-conditions"
                    className={`rounded-sm font-semibold !text-blue-700 underline underline-offset-4 hover:!text-blue-900 ${focusClass}`}
                  >
                    terms and conditions
                  </Link>{" "}
                  before completing payment.
                </p>
              </div>

              <div className="mx-auto mt-8 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center">
                <Link
                  href="/apply"
                  className={primaryButtonClass}
                >
                  Apply for Internship
                  <ArrowIcon />
                </Link>

                <Link
                  href="/login"
                  className={secondaryButtonClass}
                >
                  Student Login
                  <ArrowIcon />
                </Link>
              </div>
            </div>
          </section>

          <section
            id="admission-process"
            aria-labelledby="journey-heading"
            className="scroll-mt-24 bg-white"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Application Process
              </SectionLabel>

              <h2
                id="journey-heading"
                className={`${headingClass} mt-6`}
              >
                Your complete{" "}
                <span className="text-blue-600">
                  internship journey
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Follow the official seven-step admission
                process from application submission to
                authorized student dashboard activation.
              </p>

              <SectionAccent />

              <ol
                aria-label="Internship application and admission process"
                className="mx-auto mt-10 grid w-full max-w-6xl grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-4 sm:gap-6 lg:grid-cols-6"
              >
                {stages.map((stage, index) => {
                  const isFinalStage =
                    index === stages.length - 1;

                  return (
                    <li
                      key={stage.title}
                      className={[
                        "flex min-w-0 sm:col-span-2",
                        isFinalStage
                          ? "sm:col-start-2 lg:col-start-3"
                          : "",
                      ].join(" ")}
                    >
                      <article
                        className={[
                          "group flex h-full w-full flex-col items-center rounded-2xl border px-6 py-8 text-center shadow-sm",
                          "transition-[border-color,box-shadow] duration-300",
                          "hover:border-blue-300 hover:shadow-lg hover:shadow-blue-600/[0.06]",
                          "motion-safe:transition-all motion-safe:hover:-translate-y-1 motion-reduce:transition-none",
                          isFinalStage
                            ? "border-blue-200 bg-blue-50/50"
                            : "border-slate-200 bg-white",
                        ].join(" ")}
                      >
                        <span
                          aria-hidden="true"
                          className={[
                            "flex size-14 items-center justify-center rounded-2xl border text-lg font-black tabular-nums",
                            isFinalStage
                              ? "border-blue-700 bg-blue-700 text-white"
                              : "border-blue-100 bg-blue-50 text-blue-700",
                          ].join(" ")}
                        >
                          {String(index + 1).padStart(2, "0")}
                        </span>

                        <h3 className="mt-6 flex min-h-[56px] items-center justify-center text-balance text-lg font-extrabold leading-snug tracking-tight text-slate-950 sm:text-xl">
                          {stage.title}
                        </h3>

                        <p className="mt-3 max-w-sm flex-1 text-sm leading-7 text-slate-600">
                          {stage.description}
                        </p>

                        <div
                          aria-hidden="true"
                          className={[
                            "mt-7 h-1 w-10 rounded-full",
                            isFinalStage
                              ? "bg-blue-600"
                              : "bg-blue-100",
                          ].join(" ")}
                        />
                      </article>
                    </li>
                  );
                })}
              </ol>

              <div className="mx-auto mt-10 flex w-full max-w-3xl flex-col items-center text-center">
                <div className="flex size-12 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700">
                  <ShieldIcon />
                </div>

                <p className="mt-4 text-sm font-bold leading-7 text-slate-700">
                  Verified admission. Secure payment.
                  Authorized dashboard access.
                </p>

                <p className="mt-2 max-w-2xl text-xs leading-6 text-slate-500 sm:text-sm">
                  All assessment results, eligibility decisions,
                  plan selection deadlines, payment verification
                  and dashboard permissions are enforced by the
                  authenticated student portal.
                </p>
              </div>
            </div>
          </section>

          <section
            id="faq"
            aria-labelledby="faq-heading"
            className="scroll-mt-24 border-y border-slate-100 bg-slate-50"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Frequently Asked Questions
              </SectionLabel>

              <h2
                id="faq-heading"
                className={`${headingClass} mt-6`}
              >
                Everything you{" "}
                <span className="text-blue-600">
                  need to know
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Find answers about internship applications,
                assessments, plan selection, payments,
                approvals and certificate eligibility.
              </p>

              <SectionAccent />

              <div className="mx-auto mt-10 w-full max-w-4xl space-y-3 sm:mt-12">
                {questions.map((item) => (
                  <details
                    key={item.question}
                    className="group overflow-hidden rounded-2xl border border-slate-200 bg-white text-center shadow-sm transition-colors open:border-blue-200 motion-reduce:transition-none"
                  >
                    <summary
                      className={`flex min-h-[68px] cursor-pointer list-none items-center justify-between gap-4 rounded-2xl px-5 py-5 text-sm font-bold leading-6 text-slate-950 hover:bg-slate-50 sm:px-7 sm:text-base [&::-webkit-details-marker]:hidden ${focusClass}`}
                    >
                      <span
                        aria-hidden="true"
                        className="size-8 shrink-0"
                      />

                      <span className="min-w-0 flex-1 text-center">
                        {item.question}
                      </span>

                      <span
                        aria-hidden="true"
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-700"
                      >
                        <svg
                          width="17"
                          height="17"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                        >
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </span>
                    </summary>

                    <div className="mx-5 border-t border-slate-100 px-1 pb-6 pt-5 sm:mx-7 sm:px-5">
                      <p className="mx-auto max-w-3xl text-sm leading-7 text-slate-600">
                        {item.answer}
                      </p>
                    </div>
                  </details>
                ))}
              </div>

              <p className="mx-auto mt-8 max-w-2xl text-sm leading-7 text-slate-600">
                Need additional assistance?{" "}
                <Link
                  href="/contact"
                  className={`rounded-sm font-bold !text-blue-700 underline underline-offset-4 hover:!text-blue-900 ${focusClass}`}
                >
                  Contact our support team
                </Link>
                .
              </p>
            </div>
          </section>

          <section
            aria-labelledby="next-heading"
            className="relative isolate overflow-hidden bg-white"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -z-10 size-96 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.055] blur-[100px]"
            />

            <div className="mx-auto flex w-full max-w-5xl flex-col items-center px-5 py-16 text-center sm:px-8 sm:py-20 lg:py-24">
              <SectionLabel>
                Start Your Journey
              </SectionLabel>

              <h2
                id="next-heading"
                className={`${headingClass} mt-6`}
              >
                Ready to build your{" "}
                <span className="text-blue-600">
                  technology career?
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Take the next step toward practical software
                development experience, structured technical
                learning and professional skill development
                with {SITE.name}.
              </p>

              <div className="mx-auto mt-8 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center">
                <Link
                  href="/apply"
                  className={primaryButtonClass}
                >
                  Apply Now
                  <ArrowIcon />
                </Link>

                <Link
                  href="/login"
                  className={secondaryButtonClass}
                >
                  Student Login
                  <ArrowIcon />
                </Link>
              </div>

              <nav
                aria-label="Additional company information"
                className="mt-7"
              >
                <ul className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
                  {[
                    {
                      label: "About CNT",
                      href: "/about",
                    },
                    {
                      label: "Founder Profile",
                      href: "/founder",
                    },
                    {
                      label: "Contact Us",
                      href: "/contact",
                    },
                  ].map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className={`inline-flex min-h-11 items-center justify-center rounded-md px-2 text-sm font-semibold !text-slate-600 transition-colors hover:!text-blue-700 motion-reduce:transition-none ${focusClass}`}
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>

              <p className="mx-auto mt-5 max-w-2xl text-xs leading-6 text-slate-500">
                Internship admission is subject to official
                eligibility, administrative approval and
                program availability. Employment, placement
                and stipend are not guaranteed.
              </p>
            </div>
          </section>
        </main>

        <Footer />
      </div>
    </>
  );
}
