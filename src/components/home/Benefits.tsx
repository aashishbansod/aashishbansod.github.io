
type BenefitIcon = "learning" | "assessment" | "projects" | "certificate";

type Benefit = {
  readonly number: string;
  readonly icon: BenefitIcon;
  readonly title: string;
  readonly description: string;
};

const benefits: readonly Benefit[] = [
  {
    number: "01",
    icon: "learning",
    title: "Practical Learning",
    description:
      "Develop practical technology skills through structured learning, modern development tools and industry-oriented software development workflows.",
  },
  {
    number: "02",
    icon: "assessment",
    title: "Skill Assessment",
    description:
      "Complete a structured entrance assessment after Main Admin approval. Qualified students can select an internship plan in their assigned domain.",
  },
  {
    number: "03",
    icon: "projects",
    title: "Real Projects",
    description:
      "Apply your knowledge through practical development projects, strengthen problem-solving skills and build your professional technology portfolio.",
  },
  {
    number: "04",
    icon: "certificate",
    title: "Verified Completion",
    description:
      "Earn a verifiable internship certificate after achieving 100% required student progress and satisfying all applicable completion and approval requirements.",
  },
];

function BenefitSymbol({ icon }: { icon: BenefitIcon }) {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {icon === "learning" && (
        <>
          <path d="m8 6-6 6 6 6" />
          <path d="m16 6 6 6-6 6" />
          <path d="m14 4-4 16" />
        </>
      )}

      {icon === "assessment" && (
        <>
          <rect x="5" y="4" width="14" height="18" rx="2" />
          <rect x="9" y="2" width="6" height="4" rx="1" />
          <path d="m8 12 2 2 4-4" />
          <path d="M8 18h8" />
        </>
      )}

      {icon === "projects" && (
        <>
          <rect x="3" y="3" width="18" height="14" rx="2" />
          <path d="M8 21h8" />
          <path d="M12 17v4" />
          <path d="m9 7-3 3 3 3" />
          <path d="m15 7 3 3-3 3" />
        </>
      )}

      {icon === "certificate" && (
        <>
          <circle cx="12" cy="9" r="6" />
          <path d="m9.5 9 1.7 1.7 3.3-3.4" />
          <path d="m8 14-2 8 6-3 6 3-2-8" />
        </>
      )}
    </svg>
  );
}

export default function Benefits() {
  return (
    <section
      id="benefits"
      aria-labelledby="benefits-heading"
      className="relative isolate w-full scroll-mt-24 overflow-hidden border-t border-slate-100 bg-white px-5 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      >
        <div className="absolute left-1/2 top-0 h-[340px] w-[680px] -translate-x-1/2 rounded-full bg-blue-500/[0.035] blur-[100px]" />

        <div className="absolute -left-40 top-1/3 size-80 rounded-full bg-blue-400/[0.035] blur-[100px]" />

        <div className="absolute -right-40 bottom-0 size-80 rounded-full bg-cyan-400/[0.035] blur-[100px]" />
      </div>

      <div className="mx-auto flex w-full max-w-7xl flex-col items-center">
        <header className="mx-auto flex w-full max-w-3xl flex-col items-center text-center">
          <div className="inline-flex max-w-full items-center justify-center gap-2.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-2">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-blue-600"
            />

            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-700 sm:text-xs">
              Why CyberNet Careers
            </span>
          </div>

          <h2
            id="benefits-heading"
            className="mx-auto mt-6 max-w-3xl text-balance text-[clamp(2rem,5vw,3.5rem)] font-black leading-[1.12] tracking-[-0.045em] text-slate-950"
          >
            More than just an{" "}
            <span className="text-blue-600">
              internship
            </span>
          </h2>

          <p className="mx-auto mt-5 max-w-2xl text-pretty text-sm leading-relaxed text-slate-600 sm:text-base sm:leading-7 lg:text-lg">
            CyberNet Careers, an initiative of CyberNet
            Technology (CNT), provides structured software
            development internships designed to strengthen
            practical skills, project experience and professional
            career readiness.
          </p>

          <div
            aria-hidden="true"
            className="mt-7 h-1 w-14 rounded-full bg-blue-600"
          />
        </header>

        <ul
          aria-label="CyberNet Careers internship benefits"
          className="mx-auto mt-10 grid w-full max-w-6xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6 lg:mt-14 lg:grid-cols-4"
        >
          {benefits.map((benefit) => (
            <li
              key={benefit.number}
              className="flex min-w-0"
            >
              <article className="group relative flex h-full w-full flex-col items-center overflow-hidden rounded-2xl border border-slate-200 bg-white px-6 pb-8 pt-7 text-center shadow-sm transition-[border-color,box-shadow] duration-300 hover:border-blue-200 hover:shadow-xl hover:shadow-blue-600/[0.07] motion-safe:transition-all motion-safe:hover:-translate-y-1 motion-reduce:transition-none sm:px-7 lg:px-5">
                <span
                  aria-hidden="true"
                  className="absolute right-4 top-4 text-xs font-bold tabular-nums tracking-widest text-slate-400"
                >
                  {benefit.number}
                </span>

                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-0 h-32 w-48 -translate-x-1/2 rounded-full bg-blue-500/[0.025] blur-3xl"
                />

                <div className="relative flex size-[68px] shrink-0 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700 transition-colors duration-300 group-hover:border-blue-600 group-hover:bg-blue-600 group-hover:text-white motion-reduce:transition-none">
                  <BenefitSymbol icon={benefit.icon} />
                </div>

                <h3 className="relative mt-6 text-lg font-extrabold leading-snug tracking-tight text-slate-950 sm:text-xl">
                  {benefit.title}
                </h3>

                <p className="relative mx-auto mt-3 max-w-sm flex-1 text-sm leading-7 text-slate-600">
                  {benefit.description}
                </p>

                <div
                  aria-hidden="true"
                  className="mt-7 h-1 w-10 rounded-full bg-blue-100 transition-colors duration-300 group-hover:bg-blue-600 motion-reduce:transition-none"
                />
              </article>
            </li>
          ))}
        </ul>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto h-px w-full max-w-6xl bg-gradient-to-r from-transparent via-slate-200 to-transparent"
      />
    </section>
  );
}
