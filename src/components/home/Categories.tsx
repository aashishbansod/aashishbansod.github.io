
import Link from "next/link";

type CategoryIcon =
  | "java"
  | "python"
  | "frontend"
  | "backend"
  | "web"
  | "mern";

type InternshipCategory = {
  readonly id: CategoryIcon;
  readonly title: string;
  readonly description: string;
  readonly tags: readonly string[];
};

const categories: readonly InternshipCategory[] = [
  {
    id: "java",
    title: "Java Full Stack Development",
    description:
      "Build scalable full-stack applications using Java, Spring Boot, REST APIs, relational databases and modern frontend technologies.",
    tags: ["Java", "Spring Boot", "React", "MySQL"],
  },
  {
    id: "python",
    title: "Python Full Stack Development",
    description:
      "Develop practical web applications using Python, Django, REST APIs, database integrations and modern frontend technologies.",
    tags: ["Python", "Django", "React", "MySQL"],
  },
  {
    id: "frontend",
    title: "Frontend Development",
    description:
      "Create responsive, accessible and interactive user interfaces using modern frontend development tools and frameworks.",
    tags: ["HTML", "CSS", "JavaScript", "React"],
  },
  {
    id: "backend",
    title: "Backend Development",
    description:
      "Develop backend systems with REST APIs, authentication, database management, server-side logic and application integrations.",
    tags: ["Node.js", "Express.js", "MongoDB", "REST APIs"],
  },
  {
    id: "web",
    title: "Web Development",
    description:
      "Design and develop responsive websites and modern web applications through structured learning and practical development projects.",
    tags: ["HTML", "CSS", "JavaScript", "Responsive Design"],
  },
  {
    id: "mern",
    title: "MERN Stack Development",
    description:
      "Build complete full-stack web applications using MongoDB, Express.js, React and Node.js through practical project workflows.",
    tags: ["MongoDB", "Express.js", "React", "Node.js"],
  },
];

function CategorySymbol({ icon }: { icon: CategoryIcon }) {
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
      {icon === "java" && (
        <>
          <path d="M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" />
          <path d="M17 11h2a3 3 0 0 1 0 6h-2" />
          <path d="M8 3c-2 2 2 3 0 5" />
          <path d="M12 2c-2 2 2 3 0 5" />
          <path d="M3 22h17" />
        </>
      )}

      {icon === "python" && (
        <>
          <path d="M12 3H7a4 4 0 0 0-4 4v4h9" />
          <path d="M12 3a4 4 0 0 1 4 4v5H8a4 4 0 0 0-4 4v1" />
          <path d="M12 21h5a4 4 0 0 0 4-4v-4h-9" />
          <path d="M12 21a4 4 0 0 1-4-4v-5" />
          <circle cx="8" cy="6" r=".8" fill="currentColor" />
          <circle cx="16" cy="18" r=".8" fill="currentColor" />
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
          <path d="M7 6.5h.01" />
          <path d="M7 17.5h.01" />
          <path d="M11 6.5h6" />
          <path d="M11 17.5h6" />
          <path d="M12 10v4" />
        </>
      )}

      {icon === "web" && (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a16 16 0 0 1 0 20" />
          <path d="M12 2a16 16 0 0 0 0 20" />
        </>
      )}

      {icon === "mern" && (
        <>
          <rect x="8" y="8" width="8" height="8" rx="2" />
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="17" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="17" width="5" height="5" rx="1" />
          <rect x="17" y="17" width="5" height="5" rx="1" />
          <path d="m7 7 2 2" />
          <path d="m17 7-2 2" />
          <path d="m7 17 2-2" />
          <path d="m17 17-2-2" />
        </>
      )}
    </svg>
  );
}

export default function Categories() {
  return (
    <section
      id="internships"
      aria-labelledby="internships-heading"
      className="relative isolate w-full scroll-mt-24 overflow-hidden border-y border-slate-100 bg-slate-50 px-5 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      >
        <div className="absolute left-1/2 top-0 h-[380px] w-[720px] -translate-x-1/2 rounded-full bg-blue-500/[0.045] blur-[110px]" />

        <div className="absolute -left-48 top-1/3 size-96 rounded-full bg-blue-400/[0.04] blur-[110px]" />

        <div className="absolute -right-48 bottom-0 size-96 rounded-full bg-cyan-400/[0.04] blur-[110px]" />
      </div>

      <div className="mx-auto flex w-full max-w-7xl flex-col items-center">
        <header className="mx-auto flex w-full max-w-3xl flex-col items-center text-center">
          <div className="inline-flex max-w-full items-center justify-center gap-2.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-2">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-blue-600"
            />

            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-700 sm:text-xs">
              Internship Tracks
            </span>
          </div>

          <h2
            id="internships-heading"
            className="mx-auto mt-6 max-w-3xl text-balance text-[clamp(2rem,5vw,3.5rem)] font-black leading-[1.12] tracking-[-0.045em] text-slate-950"
          >
            Choose your{" "}
            <span className="text-blue-600">
              technology path
            </span>
          </h2>

          <p className="mx-auto mt-5 max-w-2xl text-pretty text-sm leading-relaxed text-slate-600 sm:text-base sm:leading-7 lg:text-lg">
            Explore six specialized software development
            internship tracks from CyberNet Careers, an
            initiative of CyberNet Technology (CNT), designed
            to develop practical technology skills and
            professional project experience.
          </p>

          <div
            aria-hidden="true"
            className="mt-7 h-1 w-14 rounded-full bg-blue-600"
          />
        </header>

        <ul
          aria-label="CyberNet Careers technology internship tracks"
          className="mx-auto mt-10 grid w-full max-w-6xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6 lg:mt-14 lg:grid-cols-3"
        >
          {categories.map((category, index) => (
            <li
              key={category.id}
              className="flex min-w-0"
            >
              <article className="group relative flex h-full w-full flex-col items-center overflow-hidden rounded-2xl border border-slate-200 bg-white px-6 pb-7 pt-8 text-center shadow-sm transition-[border-color,box-shadow] duration-300 hover:border-blue-200 hover:shadow-xl hover:shadow-blue-600/[0.07] motion-safe:transition-all motion-safe:hover:-translate-y-1 motion-reduce:transition-none sm:px-7">
                <span
                  aria-hidden="true"
                  className="absolute right-4 top-4 text-xs font-bold tabular-nums tracking-widest text-slate-400"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>

                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-0 h-32 w-48 -translate-x-1/2 rounded-full bg-blue-500/[0.035] blur-3xl"
                />

                <div className="relative flex size-[68px] shrink-0 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700 transition-colors duration-300 group-hover:border-blue-600 group-hover:bg-blue-600 group-hover:text-white motion-reduce:transition-none">
                  <CategorySymbol icon={category.id} />
                </div>

                <h3 className="relative mt-6 flex min-h-[56px] items-center justify-center text-balance text-lg font-extrabold leading-snug tracking-tight text-slate-950 sm:text-xl">
                  {category.title}
                </h3>

                <p className="relative mx-auto mt-3 max-w-sm flex-1 text-sm leading-7 text-slate-600">
                  {category.description}
                </p>

                <div
                  aria-hidden="true"
                  className="my-6 h-px w-full bg-slate-100"
                />

                <ul
                  aria-label={`${category.title} technologies`}
                  className="flex w-full flex-wrap items-center justify-center gap-2"
                >
                  {category.tags.map((tag) => (
                    <li
                      key={tag}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold leading-5 text-slate-600 transition-colors duration-200 group-hover:border-blue-100 group-hover:bg-blue-50 group-hover:text-blue-700 motion-reduce:transition-none"
                    >
                      {tag}
                    </li>
                  ))}
                </ul>

                <div className="mt-6 flex items-center justify-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-blue-600"
                  />

                  <span className="text-xs font-semibold text-slate-500">
                    Assessment required
                  </span>
                </div>

                <div
                  aria-hidden="true"
                  className="mt-5 h-1 w-10 rounded-full bg-blue-100 transition-colors duration-300 group-hover:bg-blue-600 motion-reduce:transition-none"
                />
              </article>
            </li>
          ))}
        </ul>

        <div className="mx-auto mt-10 flex w-full max-w-3xl flex-col items-center justify-center text-center sm:mt-12">
          <p className="max-w-2xl text-sm leading-7 text-slate-600">
            Internship plan selection is available to eligible
            students after Main Admin approval and successful
            completion of the entrance assessment, subject to
            assigned-domain availability.
          </p>

          <Link
            href="/internships"
            className="group mt-6 inline-flex min-h-12 items-center justify-center gap-3 rounded-xl border border-blue-200 bg-white px-7 py-3 text-sm font-bold !text-blue-700 shadow-sm outline-none transition-colors duration-200 hover:border-blue-700 hover:bg-blue-700 hover:!text-white focus-visible:ring-4 focus-visible:ring-blue-500/20 focus-visible:ring-offset-2 motion-reduce:transition-none sm:text-base"
          >
            View Internship Details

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
              className="shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
            >
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
          </Link>
        </div>
      </div>
    </section>
  );
}
