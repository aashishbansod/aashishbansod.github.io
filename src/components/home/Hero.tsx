
import Link from "next/link";

const highlights = [
  "Real Project Experience",
  "Structured Learning",
] as const;

export default function Hero() {
  return (
    <section
      id="hero"
      aria-labelledby="hero-heading"
      className="relative isolate flex min-h-[calc(100svh-76px)] w-full items-center justify-center overflow-hidden bg-white"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="public-orb-drift absolute left-1/2 top-1/2 h-[360px] w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.07] blur-[100px] sm:h-[520px] sm:w-[520px] lg:h-[680px] lg:w-[680px]" />

        <div className="public-orb-drift absolute -left-48 top-1/3 h-96 w-96 rounded-full bg-blue-400/[0.045] blur-[100px]" />

        <div className="public-orb-drift absolute -right-48 top-1/3 h-96 w-96 rounded-full bg-sky-400/[0.045] blur-[100px]" />

        <div
          className="absolute inset-0 opacity-50"
          style={{
            backgroundImage:
              "linear-gradient(rgba(37,99,235,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(37,99,235,0.035) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage:
              "radial-gradient(ellipse at center, black 0%, transparent 75%)",
            WebkitMaskImage:
              "radial-gradient(ellipse at center, black 0%, transparent 75%)",
          }}
        />
      </div>

      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-col items-center justify-center px-5 py-16 text-center sm:px-8 sm:py-20 lg:px-12 lg:py-24">
        <div data-scroll-reveal className="inline-flex max-w-full items-center justify-center gap-2.5 rounded-full border border-blue-200 bg-white/95 px-4 py-2.5 text-xs font-semibold text-blue-700 shadow-sm shadow-blue-600/5 sm:px-5 sm:text-sm">
          <span
            aria-hidden="true"
            className="relative flex size-2.5 shrink-0"
          >
            <span className="public-status-breathe absolute inset-0 rounded-full bg-blue-400/35" />

            <span className="relative size-2.5 rounded-full bg-blue-600" />
          </span>

          <span>Internship Applications Open</span>
        </div>

        <h1
          id="hero-heading"
          data-scroll-reveal
          data-reveal-delay="1"
          className="mx-auto mt-8 w-full max-w-6xl text-balance text-[clamp(2.4rem,6.5vw,5.25rem)] font-black leading-[1.08] tracking-[-0.05em] text-slate-950 sm:mt-10"
        >
          <span className="block">
            Start Your{" "}
            <span className="public-gradient-flow relative inline-block bg-gradient-to-r from-blue-800 via-blue-600 to-sky-500 bg-clip-text text-transparent">
              Tech Career

              <span
                aria-hidden="true"
                className="absolute -bottom-1 left-[12%] h-1 w-[76%] rounded-full bg-gradient-to-r from-blue-700 to-sky-400 sm:-bottom-2 sm:h-1.5"
              />
            </span>
          </span>

          <span className="mt-1 block sm:mt-2">
            With CyberNet
          </span>
        </h1>

        <p data-scroll-reveal data-reveal-delay="2" className="mx-auto mt-7 max-w-[680px] text-pretty text-base font-normal leading-relaxed text-slate-600 sm:mt-9 sm:text-lg sm:leading-8 lg:text-xl">
          Build practical technology skills through structured
          software development internships, entrance assessments
          and real-world projects with CyberNet Careers, an
          initiative of CyberNet Technology (CNT).
        </p>

        <div data-scroll-reveal data-reveal-delay="3" className="mx-auto mt-9 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:mt-10 sm:max-w-none sm:flex-row sm:items-center sm:gap-4">
          <Link
            href="/apply"
            aria-label="Apply for a CyberNet Careers internship"
            className="group inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-xl bg-blue-700 px-8 py-4 text-sm font-bold !text-white shadow-lg shadow-blue-600/20 outline-none transition-colors duration-200 hover:bg-blue-800 focus-visible:ring-4 focus-visible:ring-blue-500/30 focus-visible:ring-offset-2 motion-reduce:transition-none sm:w-auto sm:min-w-[190px] sm:text-base"
          >
            <span>Apply Now</span>

            <svg
              aria-hidden="true"
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
            >
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
          </Link>

          <Link
            href="/#process"
            aria-label="Explore the CyberNet Careers internship admission process"
            className="group inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-8 py-4 text-sm font-bold !text-slate-900 shadow-sm outline-none transition-colors duration-200 hover:border-blue-200 hover:bg-blue-50 hover:!text-blue-700 focus-visible:ring-4 focus-visible:ring-blue-500/20 focus-visible:ring-offset-2 motion-reduce:transition-none sm:w-auto sm:min-w-[190px] sm:text-base"
          >
            <span>How It Works</span>

            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-y-0.5"
            >
              <path d="M12 5v14" />
              <path d="m5 12 7 7 7-7" />
            </svg>
          </Link>
        </div>

        <ul
          aria-label="Internship highlights"
          data-scroll-reveal
          data-reveal-delay="4"
          className="mx-auto mt-10 flex w-full max-w-2xl flex-wrap items-center justify-center gap-x-7 gap-y-4 sm:mt-12 sm:gap-x-10"
        >
          {highlights.map((highlight) => (
            <li
              key={highlight}
              className="inline-flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-600 sm:text-sm"
            >
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700 ring-1 ring-blue-100"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m5 12 4 4L19 6" />
                </svg>
              </span>

              <span>{highlight}</span>
            </li>
          ))}
        </ul>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto h-px w-full max-w-6xl bg-gradient-to-r from-transparent via-blue-200/70 to-transparent"
      />
    </section>
  );
}
