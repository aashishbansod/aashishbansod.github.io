
import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/home/Navbar";
import Footer from "@/components/home/Footer";
import StructuredData from "@/components/seo/StructuredData";
import { COMPANY, FOUNDER, SITE } from "@/config/seo";
import {
  createPageMetadata,
  getFounderAge,
  getFounderExperience,
  getPublicFinancialRecord,
} from "@/lib/seo";

const title = `${FOUNDER.name} — Founder & CEO of ${COMPANY.name} (CNT)`;

const description = `${FOUNDER.name} is a software development engineer and founder of ${COMPANY.name} (CNT). Explore his professional background, technical expertise, software projects and official professional profiles.`;

export const metadata: Metadata = createPageMetadata({
  path: "/founder",
  title,
  description,
});

export const revalidate = 3600;

type ProfileIcon =
  | "portfolio"
  | "linkedin"
  | "instagram"
  | "github";

type ProfessionalProfile = Readonly<{
  label: string;
  url: string;
  icon: ProfileIcon;
}>;

const profiles: readonly ProfessionalProfile[] = [
  {
    label: "Personal Portfolio",
    url: FOUNDER.url,
    icon: "portfolio",
  },
  {
    label: "LinkedIn",
    url: FOUNDER.social.linkedin,
    icon: "linkedin",
  },
  {
    label: "Instagram",
    url: FOUNDER.social.instagram,
    icon: "instagram",
  },
  {
    label: "GitHub",
    url: FOUNDER.social.github,
    icon: "github",
  },
];

const professionalFocus = [
  {
    title: "Software Engineering",
    description:
      "Modern application development, scalable software architecture, backend systems and full-stack engineering.",
  },
  {
    title: "Artificial Intelligence",
    description:
      "Exploring artificial intelligence, machine learning and intelligent software solutions for practical applications.",
  },
  {
    title: "Product Engineering",
    description:
      "Developing practical software products, SaaS applications and technology-driven solutions.",
  },
  {
    title: "Technology Education",
    description:
      "Supporting structured technical learning, practical project development and professional skill development through CyberNet Careers.",
  },
] as const;

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

const sectionClass =
  "mx-auto flex w-full max-w-7xl flex-col items-center px-5 py-16 text-center sm:px-8 sm:py-20 lg:px-10 lg:py-24";

const headingClass =
  "mx-auto max-w-3xl text-balance text-[clamp(2rem,5vw,3.5rem)] font-black leading-[1.12] tracking-[-0.045em] text-slate-950";

const paragraphClass =
  "mx-auto max-w-2xl text-pretty text-sm leading-7 text-slate-600 sm:text-base sm:leading-8";

const focusClass =
  "outline-none focus-visible:ring-4 focus-visible:ring-blue-500/25 focus-visible:ring-offset-2";

const primaryButtonClass =
  `inline-flex min-h-12 items-center justify-center gap-3 rounded-xl bg-blue-700 px-6 py-3.5 text-center text-sm font-bold !text-white shadow-lg shadow-blue-600/15 transition-colors hover:bg-blue-800 motion-reduce:transition-none ${focusClass}`;

const secondaryButtonClass =
  `inline-flex min-h-12 items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-6 py-3.5 text-center text-sm font-bold !text-slate-900 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:!text-blue-700 motion-reduce:transition-none ${focusClass}`;

function getSafeExternalUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  try {
    const url = new URL(value.trim());

    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

function getSafeEmail(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const email = value.trim();

  if (
    email.length > 254 ||
    !/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)
  ) {
    return null;
  }

  return email;
}

function getSafeText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const text = value.trim();

  return text.length > 0 ? text : null;
}

function isValidNonNegativeNumber(
  value: unknown
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
  );
}

function isValidCompletedYears(
  value: unknown
): value is number {
  return (
    isValidNonNegativeNumber(value) &&
    Number.isInteger(value) &&
    value <= 120
  );
}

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

function ArrowIcon({
  external = false,
}: {
  external?: boolean;
}) {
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
      {external ? (
        <>
          <path d="M7 17 17 7" />
          <path d="M7 7h10v10" />
        </>
      ) : (
        <>
          <path d="M5 12h14" />
          <path d="m12 5 7 7-7 7" />
        </>
      )}
    </svg>
  );
}

function ProfileSymbol({
  icon,
}: {
  icon: ProfileIcon;
}) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {icon === "portfolio" && (
        <>
          <rect x="3" y="7" width="18" height="14" rx="2" />
          <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <path d="M3 12h18" />
          <path d="M10 12v2h4v-2" />
        </>
      )}

      {icon === "linkedin" && (
        <>
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <path d="M8 10v7" />
          <path d="M8 7h.01" strokeWidth="3" />
          <path d="M12 17v-7" />
          <path d="M12 13a3 3 0 0 1 6 0v4" />
        </>
      )}

      {icon === "instagram" && (
        <>
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <path d="M17.5 6.5h.01" strokeWidth="2.5" />
        </>
      )}

      {icon === "github" && (
        <>
          <path d="M9 19c-4.3 1.3-4.3-2.2-6-2.7" />
          <path d="M15 22v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.6-1.3 5.6-6A4.7 4.7 0 0 0 18.5 7a4.3 4.3 0 0 0-.1-3.3S17.4 3.4 15 5a13 13 0 0 0-6 0C6.6 3.4 5.6 3.7 5.6 3.7A4.3 4.3 0 0 0 5.5 7a4.7 4.7 0 0 0-1.3 3.3c0 4.7 2.9 5.7 5.6 6a3 3 0 0 0-.8 2.3V22" />
        </>
      )}
    </svg>
  );
}

export default function FounderPage() {
  const now = new Date();

  const age = getFounderAge(now);

  const experience = getFounderExperience(now);

  const year = Number(
    new Intl.DateTimeFormat("en-IN", {
      year: "numeric",
      timeZone: "Asia/Kolkata",
    }).format(now)
  );

  const financial = getPublicFinancialRecord(year, now);

  const companyUrl = getSafeExternalUrl(COMPANY.url);

  const companyEmail = getSafeEmail(COMPANY.email);

  const country = getSafeText(FOUNDER.country);

  const birthDate = FOUNDER.publishBirthDate
    ? getSafeText(FOUNDER.birthDate)
    : null;

  const initials =
    FOUNDER.name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => Array.from(part)[0] ?? "")
      .join("")
      .toUpperCase() || "CNT";

  const validProfiles = profiles.flatMap((profile) => {
    const url = getSafeExternalUrl(profile.url);

    return url
      ? [{ ...profile, url }]
      : [];
  });

  const expertise = Array.from(
    new Set(
      FOUNDER.expertise.flatMap((skill) => {
        const value = getSafeText(skill);

        return value ? [value] : [];
      })
    )
  );

  const relatedProjects = FOUNDER.relatedProjects.flatMap(
    (project) => {
      const name = getSafeText(project.name);
      const url = getSafeExternalUrl(project.url);

      return name && url
        ? [{ name, url }]
        : [];
    }
  );

  const uniqueProjects = Array.from(
    new Map(
      relatedProjects.map((project) => [
        project.url,
        project,
      ])
    ).values()
  );

  const financialMetrics = financial
    ? [
        {
          label: "Reported Verified Net Worth",
          value: financial.verifiedNetWorth,
        },
        {
          label: "Reported Verified Annual Income",
          value: financial.verifiedAnnualIncome,
        },
        {
          label: "Annual Income Target",
          value: financial.annualIncomeTarget,
        },
      ].flatMap((metric) =>
        isValidNonNegativeNumber(metric.value)
          ? [
              {
                label: metric.label,
                value: metric.value,
              },
            ]
          : []
      )
    : [];

  const personalDetails = [
    ...(country
      ? [
          {
            label: "Country",
            value: country,
          },
        ]
      : []),

    ...(isValidCompletedYears(age)
      ? [
          {
            label: "Age",
            value: `${age} years`,
          },
        ]
      : []),

    ...(isValidCompletedYears(experience)
      ? [
          {
            label: "Professional Experience",
            value: `${experience} completed ${
              experience === 1 ? "year" : "years"
            }`,
          },
        ]
      : []),

    ...(birthDate
      ? [
          {
            label: "Date of Birth",
            value: birthDate,
          },
        ]
      : []),
  ];

  return (
    <>
      <StructuredData
        path="/founder"
        title={title}
        description={description}
        kind="ProfilePage"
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
            aria-labelledby="founder-heading"
            data-scroll-reveal
            className="relative isolate overflow-hidden border-b border-slate-100 bg-white"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
            >
              <div className="absolute left-1/2 top-1/2 size-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.065] blur-[110px]" />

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

                  <li>
                    <Link
                      href="/about"
                      className={`rounded-sm !text-slate-600 transition-colors hover:!text-blue-700 ${focusClass}`}
                    >
                      About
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
                    Founder
                  </li>
                </ol>
              </nav>

              <div
                aria-hidden="true"
                className="relative flex size-28 items-center justify-center rounded-[2rem] border border-blue-200 bg-blue-50 text-4xl font-black tracking-tight text-blue-700 shadow-xl shadow-blue-600/[0.08] sm:size-32 sm:text-5xl"
              >
                {initials}

                <span className="absolute -bottom-1 -right-1 flex size-9 items-center justify-center rounded-full border-4 border-white bg-blue-700 text-white">
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
                    <path d="m8 12 3 3 5-6" />
                  </svg>
                </span>
              </div>

              <div className="mt-8">
                <SectionLabel>
                  Founder Profile
                </SectionLabel>
              </div>

              <h1
                id="founder-heading"
                className="mx-auto mt-6 max-w-5xl text-balance text-[clamp(2.75rem,7vw,5rem)] font-black leading-[1.08] tracking-[-0.055em] text-slate-950"
              >
                {FOUNDER.name}
              </h1>

              <p className="mt-4 text-balance text-lg font-bold text-blue-700 sm:text-2xl">
                {FOUNDER.jobTitle}
              </p>

              <p className="mt-2 text-base font-semibold text-slate-600 sm:text-lg">
                {FOUNDER.profession}
              </p>

              <Link
                href="/about"
                className={`mt-3 rounded-md px-3 py-2 text-sm font-semibold !text-slate-600 transition-colors hover:!text-blue-700 motion-reduce:transition-none ${focusClass}`}
              >
                {COMPANY.name} (CNT)
              </Link>

              <p className={`${paragraphClass} mt-5 max-w-3xl lg:text-lg`}>
                {FOUNDER.description}
              </p>

              {personalDetails.length > 0 && (
                <dl className="mx-auto mt-8 flex w-full max-w-4xl flex-wrap items-stretch justify-center gap-3 sm:gap-4">
                  {personalDetails.map((detail) => (
                    <div
                      key={detail.label}
                      className="flex min-w-[140px] max-w-full flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm"
                    >
                      <dt className="text-xs font-medium leading-5 text-slate-500">
                        {detail.label}
                      </dt>

                      <dd className="mt-1.5 text-sm font-bold leading-6 text-slate-950 sm:text-base">
                        {detail.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              {validProfiles.length > 0 && (
                <nav
                  aria-label={`${FOUNDER.name} professional profiles`}
                  className="mx-auto mt-8 w-full max-w-3xl"
                >
                  <ul className="flex flex-wrap items-center justify-center gap-3">
                    {validProfiles.map((profile) => (
                      <li
                        key={profile.label}
                        className="max-w-full"
                      >
                        <a
                          href={profile.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={
                            profile.icon === "portfolio"
                              ? primaryButtonClass
                              : secondaryButtonClass
                          }
                        >
                          <ProfileSymbol icon={profile.icon} />

                          {profile.label}

                          <span className="sr-only">
                            (opens in a new tab)
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}

              <SectionAccent />
            </div>
          </section>

          <section
            aria-labelledby="biography-heading"
            className="border-b border-slate-100 bg-slate-50"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Professional Background
              </SectionLabel>

              <h2
                id="biography-heading"
                className={`${headingClass} mt-6`}
              >
                Technology, innovation and{" "}
                <span className="text-blue-600">
                  engineering
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5 max-w-3xl`}>
                {FOUNDER.name} founded {COMPANY.name} with
                a focus on developing software products
                and practical technology solutions. His
                professional interests include full-stack
                development, artificial intelligence,
                machine learning, SaaS and product
                engineering.
              </p>

              <p className={`${paragraphClass} mt-4 max-w-3xl`}>
                Through {SITE.name}, he aims to connect
                technology education with structured
                learning, technical assessments, practical
                projects and professional skill development.
              </p>

              <SectionAccent />

              <ul className="mx-auto mt-10 grid w-full max-w-5xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6">
                {professionalFocus.map((item, index) => (
                  <li
                    key={item.title}
                    className="flex min-w-0"
                  >
                    <article className="group flex h-full w-full flex-col items-center rounded-2xl border border-slate-200 bg-white px-6 py-8 text-center shadow-sm transition-[border-color,box-shadow] duration-300 hover:border-blue-200 hover:shadow-lg hover:shadow-blue-600/[0.06] motion-safe:transition-all motion-safe:hover:-translate-y-1 motion-reduce:transition-none sm:px-8">
                      <span
                        aria-hidden="true"
                        className="flex size-12 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-sm font-black tabular-nums text-blue-700"
                      >
                        {String(index + 1).padStart(2, "0")}
                      </span>

                      <h3 className="mt-5 text-lg font-extrabold tracking-tight text-slate-950 sm:text-xl">
                        {item.title}
                      </h3>

                      <p className="mt-3 max-w-sm flex-1 text-sm leading-7 text-slate-600">
                        {item.description}
                      </p>

                      <div
                        aria-hidden="true"
                        className="mt-6 h-1 w-10 rounded-full bg-blue-100 transition-colors group-hover:bg-blue-600 motion-reduce:transition-none"
                      />
                    </article>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {expertise.length > 0 && (
            <section
              aria-labelledby="expertise-heading"
              className="bg-white"
            >
              <div className={sectionClass}>
                <SectionLabel>
                  Technical Expertise
                </SectionLabel>

                <h2
                  id="expertise-heading"
                  className={`${headingClass} mt-6`}
                >
                  Skills and{" "}
                  <span className="text-blue-600">
                    professional interests
                  </span>
                </h2>

                <p className={`${paragraphClass} mt-5`}>
                  A technology-focused professional
                  background spanning software engineering,
                  application development and modern
                  technology solutions.
                </p>

                <SectionAccent />

                <ul
                  aria-label="Founder technical expertise"
                  className="mx-auto mt-10 flex w-full max-w-4xl flex-wrap items-center justify-center gap-3 sm:gap-4"
                >
                  {expertise.map((skill) => (
                    <li
                      key={skill}
                      className="inline-flex min-h-11 max-w-full items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-5 py-3 text-sm font-semibold leading-6 text-slate-700 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 motion-reduce:transition-none"
                    >
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-blue-600"
                      />

                      <span className="break-words">
                        {skill}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          <section
            aria-labelledby="projects-heading"
            className="border-y border-slate-100 bg-slate-50"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Company and Projects
              </SectionLabel>

              <h2
                id="projects-heading"
                className={`${headingClass} mt-6`}
              >
                Building meaningful{" "}
                <span className="text-blue-600">
                  technology
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Explore the company, internship initiative
                and related technology projects associated
                with {FOUNDER.name}.
              </p>

              <SectionAccent />

              <div className="mx-auto mt-10 grid w-full max-w-5xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6">
                <article className="flex h-full min-w-0 flex-col items-center rounded-3xl border border-slate-200 bg-white px-6 py-9 text-center shadow-sm sm:px-8">
                  <div
                    aria-hidden="true"
                    className="flex size-[68px] items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-lg font-black text-blue-700"
                  >
                    CNT
                  </div>

                  <h3 className="mt-6 text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
                    {COMPANY.name}
                  </h3>

                  <p className="mt-2 text-xs font-semibold uppercase tracking-widest text-blue-700">
                    Technology Company
                  </p>

                  <p className="mt-4 max-w-md flex-1 text-sm leading-7 text-slate-600">
                    {COMPANY.description}
                  </p>

                  <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                    {companyUrl && (
                      <a
                        href={companyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={primaryButtonClass}
                      >
                        Company Website
                        <ArrowIcon external />

                        <span className="sr-only">
                          (opens in a new tab)
                        </span>
                      </a>
                    )}

                    <Link
                      href="/about"
                      className={secondaryButtonClass}
                    >
                      About CNT
                      <ArrowIcon />
                    </Link>
                  </div>
                </article>

                <article className="flex h-full min-w-0 flex-col items-center rounded-3xl border border-slate-200 bg-white px-6 py-9 text-center shadow-sm sm:px-8">
                  <div
                    aria-hidden="true"
                    className="flex size-[68px] items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700"
                  >
                    <svg
                      width="32"
                      height="32"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m2 8 10-5 10 5-10 5Z" />
                      <path d="M6 10v6c3 4 9 4 12 0v-6" />
                      <path d="M22 8v8" />
                    </svg>
                  </div>

                  <h3 className="mt-6 text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
                    {SITE.name}
                  </h3>

                  <p className="mt-2 text-xs font-semibold uppercase tracking-widest text-blue-700">
                    Internship and Student Portal
                  </p>

                  <p className="mt-4 max-w-md flex-1 text-sm leading-7 text-slate-600">
                    {SITE.description}
                  </p>

                  <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                    <Link
                      href="/#internships"
                      className={primaryButtonClass}
                    >
                      Internship Domains
                      <ArrowIcon />
                    </Link>

                    <Link
                      href="/#process"
                      className={secondaryButtonClass}
                    >
                      How It Works
                    </Link>
                  </div>
                </article>
              </div>

              {uniqueProjects.length > 0 && (
                <div className="mx-auto mt-12 w-full max-w-5xl">
                  <h3 className="text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
                    Related Technology Projects
                  </h3>

                  <ul className="mt-6 flex flex-wrap items-stretch justify-center gap-5">
                    {uniqueProjects.map((project) => (
                      <li
                        key={project.url}
                        className="flex w-full max-w-md min-w-0 flex-col items-center rounded-2xl border border-slate-200 bg-white px-6 py-7 text-center shadow-sm sm:w-[calc(50%_-_10px)]"
                      >
                        <div
                          aria-hidden="true"
                          className="flex size-12 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-700"
                        >
                          <svg
                            width="24"
                            height="24"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="m8 6-6 6 6 6" />
                            <path d="m16 6 6 6-6 6" />
                            <path d="m14 4-4 16" />
                          </svg>
                        </div>

                        <h4 className="mt-5 max-w-full break-words text-lg font-extrabold text-slate-950">
                          {project.name}
                        </h4>

                        <a
                          href={project.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`${secondaryButtonClass} mt-5`}
                        >
                          Visit Project
                          <ArrowIcon external />

                          <span className="sr-only">
                            (opens in a new tab)
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          {financial && financialMetrics.length > 0 && (
            <section
              aria-labelledby="financial-heading"
              className="bg-white"
            >
              <div className={sectionClass}>
                <SectionLabel>
                  Public Financial Information
                </SectionLabel>

                <h2
                  id="financial-heading"
                  className={`${headingClass} mt-6`}
                >
                  Financial profile{" "}
                  <span className="text-blue-600">
                    {financial.year}
                  </span>
                </h2>

                <p className={`${paragraphClass} mt-5`}>
                  Published founder-reported financial
                  information. Income targets represent
                  personal goals, not realized income,
                  guaranteed earnings or financial
                  forecasts.
                </p>

                {financial.verifiedAsOf && (
                  <p className="mt-3 text-xs font-medium leading-6 text-slate-500 sm:text-sm">
                    Reported record verification date:{" "}
                    {financial.verifiedAsOf}
                  </p>
                )}

                <dl className="mx-auto mt-8 flex w-full max-w-5xl flex-wrap items-stretch justify-center gap-4 sm:gap-5">
                  {financialMetrics.map((metric) => (
                    <div
                      key={metric.label}
                      className="flex w-full max-w-sm min-w-0 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 px-5 py-7 text-center shadow-sm sm:flex-1 sm:basis-[260px]"
                    >
                      <dt className="text-sm font-semibold leading-6 text-slate-600">
                        {metric.label}
                      </dt>

                      <dd className="mt-3 max-w-full break-words text-[clamp(1.5rem,4vw,2.25rem)] font-black tabular-nums tracking-tight text-slate-950">
                        {money.format(metric.value)}
                      </dd>

                      {metric.label === "Annual Income Target" && (
                        <p className="mt-3 text-xs font-medium leading-5 text-slate-500">
                          Target only, not actual income
                        </p>
                      )}
                    </div>
                  ))}
                </dl>

                <p className="mx-auto mt-6 max-w-2xl text-xs leading-6 text-slate-500">
                  These disclosures are founder-reported
                  and should not be interpreted as
                  independently audited financial
                  statements.
                </p>
              </div>
            </section>
          )}

          <section
            aria-labelledby="contact-heading"
            className="relative isolate overflow-hidden border-t border-slate-100 bg-slate-50"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -z-10 size-96 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.045] blur-[100px]"
            />

            <div className="mx-auto flex w-full max-w-4xl flex-col items-center px-5 py-14 text-center sm:px-8 sm:py-16">
              <SectionLabel>
                Connect With Us
              </SectionLabel>

              <h2
                id="contact-heading"
                className={`${headingClass} mt-6`}
              >
                Connect with{" "}
                <span className="text-blue-600">
                  CyberNet
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                For professional enquiries, company
                information, technology collaborations
                and internship support, connect through
                our official communication channels.
              </p>

              {companyEmail && (
                <address className="mt-5 max-w-full not-italic">
                  <a
                    href={`mailto:${companyEmail}`}
                    className={`inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold !text-blue-700 transition-colors hover:!text-blue-900 motion-reduce:transition-none ${focusClass}`}
                  >
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="shrink-0"
                    >
                      <rect
                        x="3"
                        y="5"
                        width="18"
                        height="14"
                        rx="2"
                      />

                      <path d="m3 7 9 6 9-6" />
                    </svg>

                    <span className="min-w-0 break-all">
                      {companyEmail}
                    </span>
                  </a>
                </address>
              )}

              <div className="mx-auto mt-7 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center">
                <Link
                  href="/contact"
                  className={primaryButtonClass}
                >
                  Contact Us
                  <ArrowIcon />
                </Link>

                <Link
                  href="/about"
                  className={secondaryButtonClass}
                >
                  About CyberNet
                  <ArrowIcon />
                </Link>
              </div>
            </div>
          </section>
        </main>

        <Footer />
      </div>
    </>
  );
}
