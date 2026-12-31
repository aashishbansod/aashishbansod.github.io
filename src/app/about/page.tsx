
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import Navbar from "@/components/home/Navbar";
import Footer from "@/components/home/Footer";
import StructuredData from "@/components/seo/StructuredData";
import { COMPANY, FOUNDER, SITE } from "@/config/seo";
import { createPageMetadata } from "@/lib/seo";

const title = `About ${COMPANY.name} (CNT) | ${SITE.name}`;

const description = `Learn about ${COMPANY.name} (CNT), founder ${FOUNDER.name}, software engineering, technology development and structured internship opportunities through ${SITE.name}.`;

export const metadata: Metadata = createPageMetadata({
  path: "/about",
  title,
  description,
});

type FocusIcon = "software" | "product" | "education";

type TechnologyFocus = Readonly<{
  id: FocusIcon;
  title: string;
  description: string;
}>;

const technologyFocus = [
  {
    id: "software",
    title: "Software Engineering",
    description:
      "Focused on modern software development, scalable application architecture, reliable backend systems and accessible user experiences.",
  },
  {
    id: "product",
    title: "Product Development",
    description:
      "Building practical technology solutions through structured development workflows, problem-solving and continuous improvement.",
  },
  {
    id: "education",
    title: "Technology Education",
    description:
      "Connecting technical knowledge with practical development experience through structured learning, assessments and project-based internships.",
  },
] as const satisfies readonly TechnologyFocus[];

const principles = [
  {
    title: "Practical Innovation",
    description:
      "Applying technology to meaningful problems through practical engineering and thoughtful product development.",
  },
  {
    title: "Structured Learning",
    description:
      "Encouraging continuous skill development through organized learning pathways and practical project experience.",
  },
  {
    title: "Transparent Processes",
    description:
      "Maintaining clearly defined application, assessment, payment verification and approval procedures.",
  },
  {
    title: "Professional Development",
    description:
      "Helping students strengthen technical knowledge, problem-solving abilities and professional development practices.",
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

function FocusSymbol({
  icon,
}: {
  icon: FocusIcon;
}) {
  return (
    <svg
      width="30"
      height="30"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {icon === "software" && (
        <>
          <rect
            x="2"
            y="3"
            width="20"
            height="18"
            rx="3"
          />
          <path d="M2 8h20" />
          <path d="m8 12-3 3 3 3" />
          <path d="m16 12 3 3-3 3" />
          <path d="m13 11-2 8" />
        </>
      )}

      {icon === "product" && (
        <>
          <path d="m12 2 10 5-10 5L2 7Z" />
          <path d="m2 12 10 5 10-5" />
          <path d="m2 17 10 5 10-5" />
        </>
      )}

      {icon === "education" && (
        <>
          <path d="m2 8 10-5 10 5-10 5Z" />
          <path d="M6 10v6c3 4 9 4 12 0v-6" />
          <path d="M22 8v8" />
        </>
      )}
    </svg>
  );
}

export default function AboutPage() {
  const companyUrl = getSafeExternalUrl(COMPANY.url);

  const companyEmail = getSafeEmail(COMPANY.email);

  const expertise = Array.from(
    new Set(
      FOUNDER.expertise
        .filter((skill) => skill.trim().length > 0)
        .map((skill) => skill.trim())
    )
  );

  return (
    <>
      <StructuredData
        path="/about"
        title={title}
        description={description}
        kind="AboutPage"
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
            aria-labelledby="about-heading"
            data-scroll-reveal
            className="relative isolate overflow-hidden border-b border-slate-100 bg-white"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
            >
              <div className="absolute left-1/2 top-1/2 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.065] blur-[110px]" />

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
                    About
                  </li>
                </ol>
              </nav>

              <div className="flex size-24 items-center justify-center overflow-hidden rounded-3xl border border-slate-200 bg-white p-4 shadow-xl shadow-blue-600/[0.08] sm:size-28">
                <Image
                  src="/logos/CompanyLogo.png"
                  alt={`${COMPANY.name} logo`}
                  width={88}
                  height={88}
                  sizes="88px"
                  priority
                  className="size-full object-contain"
                />
              </div>

              <div className="mt-7">
                <SectionLabel>
                  About Our Company
                </SectionLabel>
              </div>

              <h1
                id="about-heading"
                className="mx-auto mt-7 max-w-5xl text-balance text-[clamp(2.4rem,6vw,4.75rem)] font-black leading-[1.1] tracking-[-0.05em] text-slate-950"
              >
                About{" "}
                <span className="text-blue-600">
                  {COMPANY.name}
                </span>
              </h1>

              <p className="mt-4 text-sm font-semibold uppercase tracking-[0.2em] text-slate-500 sm:text-base">
                Technology · Innovation · Learning
              </p>

              <p className={`${paragraphClass} mt-7 max-w-3xl lg:text-lg`}>
                {COMPANY.description}
              </p>

              <p className={`${paragraphClass} mt-4 max-w-3xl`}>
                Founded by {FOUNDER.name}, the company focuses
                on modern software development, practical
                technology solutions and professional skill
                development.
              </p>

              <div className="mx-auto mt-8 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center">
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
                  href="/founder"
                  className={secondaryButtonClass}
                >
                  Meet Our Founder
                  <ArrowIcon />
                </Link>
              </div>

              <SectionAccent />
            </div>
          </section>

          <section
            aria-labelledby="technology-heading"
            data-scroll-reveal
            className="border-b border-slate-100 bg-slate-50"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Our Technology Focus
              </SectionLabel>

              <h2
                id="technology-heading"
                className={`${headingClass} mt-6`}
              >
                Building technology with{" "}
                <span className="text-blue-600">
                  purpose
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                Our focus connects software engineering,
                product development and practical technology
                education with modern application development
                workflows.
              </p>

              <SectionAccent />

              <ul className="mx-auto mt-10 grid w-full max-w-6xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
                {technologyFocus.map((item, index) => (
                  <li
                    key={item.id}
                    className={[
                      "flex min-w-0",
                      index === technologyFocus.length - 1
                        ? "sm:col-span-2 sm:mx-auto sm:w-full sm:max-w-[calc(50%-12px)] lg:col-span-1 lg:max-w-none"
                        : "",
                    ].join(" ")}
                  >
                    <article className="group flex h-full w-full flex-col items-center rounded-2xl border border-slate-200 bg-white px-6 py-8 text-center shadow-sm transition-[border-color,box-shadow] duration-300 hover:border-blue-200 hover:shadow-lg hover:shadow-blue-600/[0.07] motion-safe:transition-all motion-safe:hover:-translate-y-1 motion-reduce:transition-none sm:px-8">
                      <div className="flex size-[68px] shrink-0 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700 transition-colors group-hover:border-blue-600 group-hover:bg-blue-600 group-hover:text-white motion-reduce:transition-none">
                        <FocusSymbol icon={item.id} />
                      </div>

                      <h3 className="mt-6 text-xl font-extrabold tracking-tight text-slate-950">
                        {item.title}
                      </h3>

                      <p className="mt-4 flex-1 text-sm leading-7 text-slate-600">
                        {item.description}
                      </p>

                      <div
                        aria-hidden="true"
                        className="mt-7 h-1 w-10 rounded-full bg-blue-100 transition-colors group-hover:bg-blue-600 motion-reduce:transition-none"
                      />
                    </article>
                  </li>
                ))}
              </ul>

              {expertise.length > 0 && (
                <div className="mx-auto mt-12 w-full max-w-4xl">
                  <h3 className="text-lg font-extrabold tracking-tight text-slate-950 sm:text-xl">
                    Technology and Professional Expertise
                  </h3>

                  <ul
                    aria-label="Technology expertise"
                    className="mt-5 flex flex-wrap items-center justify-center gap-3"
                  >
                    {expertise.map((skill) => (
                      <li
                        key={skill}
                        className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold leading-5 text-slate-700 shadow-sm sm:text-sm"
                      >
                        {skill}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          <section
            aria-labelledby="principles-heading"
            className="bg-white"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Our Principles
              </SectionLabel>

              <h2
                id="principles-heading"
                className={`${headingClass} mt-6`}
              >
                What{" "}
                <span className="text-blue-600">
                  drives us
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5`}>
                We aim to create meaningful technology and
                learning experiences through practical
                development, transparent processes and
                continuous improvement.
              </p>

              <SectionAccent />

              <ul className="mx-auto mt-10 grid w-full max-w-5xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6">
                {principles.map((principle, index) => (
                  <li
                    key={principle.title}
                    className="flex min-w-0"
                  >
                    <article className="group flex h-full w-full flex-col items-center rounded-2xl border border-slate-200 bg-white px-6 py-8 text-center shadow-sm transition-[border-color,box-shadow] duration-300 hover:border-blue-200 hover:shadow-lg hover:shadow-blue-600/[0.06] motion-reduce:transition-none sm:px-8">
                      <span
                        aria-hidden="true"
                        className="flex size-12 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-sm font-black tabular-nums text-blue-700"
                      >
                        {String(index + 1).padStart(2, "0")}
                      </span>

                      <h3 className="mt-5 text-lg font-extrabold tracking-tight text-slate-950 sm:text-xl">
                        {principle.title}
                      </h3>

                      <p className="mt-3 max-w-sm flex-1 text-sm leading-7 text-slate-600">
                        {principle.description}
                      </p>
                    </article>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section
            aria-labelledby="careers-heading"
            className="relative isolate overflow-hidden border-y border-slate-100 bg-slate-50"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-96 w-96 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.045] blur-[100px]"
            />

            <div className={sectionClass}>
              <SectionLabel>
                Our Internship Initiative
              </SectionLabel>

              <h2
                id="careers-heading"
                className={`${headingClass} mt-6`}
              >
                <span className="text-blue-600">
                  {SITE.name}
                </span>
              </h2>

              <p className={`${paragraphClass} mt-5 max-w-3xl`}>
                {SITE.name} is an initiative of {COMPANY.name}
                {" "}designed to connect structured software
                development learning with practical projects,
                technical assessments and professional career
                preparation.
              </p>

              <p className={`${paragraphClass} mt-4 max-w-3xl`}>
                Internship admission follows a structured
                process involving application verification,
                Main Admin approval, an entrance assessment,
                eligible plan selection, verified payment and
                Student Operations approval before dashboard
                activation.
              </p>

              <div className="mx-auto mt-8 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center">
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
                  Admission Process
                  <ArrowIcon />
                </Link>
              </div>

              <p className="mx-auto mt-6 max-w-2xl text-xs leading-6 text-slate-500 sm:text-sm">
                Admission, plan availability, payment
                verification and dashboard permissions are
                subject to the applicable eligibility and
                approval requirements enforced by the student
                portal.
              </p>
            </div>
          </section>

          <section
            aria-labelledby="leadership-heading"
            className="bg-white"
          >
            <div className={sectionClass}>
              <SectionLabel>
                Company Leadership
              </SectionLabel>

              <h2
                id="leadership-heading"
                className={`${headingClass} mt-6`}
              >
                Meet our{" "}
                <span className="text-blue-600">
                  founder
                </span>
              </h2>

              <div className="mx-auto mt-8 flex w-full max-w-3xl flex-col items-center rounded-3xl border border-slate-200 bg-white px-6 py-9 text-center shadow-sm sm:px-10 sm:py-10">
                <div
                  aria-hidden="true"
                  className="flex size-16 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700"
                >
                  <svg
                    width="30"
                    height="30"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 22v-3a8 8 0 0 1 16 0v3" />
                  </svg>
                </div>

                <h3 className="mt-5 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">
                  {FOUNDER.name}
                </h3>

                <p className="mt-3 text-sm font-semibold leading-6 text-blue-700 sm:text-base">
                  {FOUNDER.jobTitle}
                </p>

                <p className="mt-1 text-sm font-medium text-slate-500">
                  {FOUNDER.profession}
                </p>

                <p className={`${paragraphClass} mt-5`}>
                  {FOUNDER.description}
                </p>

                <Link
                  href="/founder"
                  className={`${secondaryButtonClass} mt-7`}
                >
                  View Founder Profile
                  <ArrowIcon />
                </Link>
              </div>
            </div>
          </section>

          <section
            aria-labelledby="contact-heading"
            className="border-t border-slate-100 bg-slate-50"
          >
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
                For company information, internship enquiries
                and student support, connect with us through
                our official contact channels.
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

              <Link
                href="/contact"
                className={`${primaryButtonClass} mt-6`}
              >
                Contact Us
                <ArrowIcon />
              </Link>
            </div>
          </section>
        </main>

        <Footer />
      </div>
    </>
  );
}
