type CategoryIcon = "java" | "python" | "frontend" | "backend" | "web" | "mern";

type InternshipCategory = Readonly<{
  id: CategoryIcon;
  title: string;
  description: string;
  tags: readonly string[];
}>;

const categories: readonly InternshipCategory[] = [
  {
    id: "java",
    title: "Java Full Stack Development",
    description: "Build and connect full-stack applications using Java, Spring Boot, REST APIs, relational databases, and modern frontend tools through guided practical work.",
    tags: ["Java", "Spring Boot", "React", "MySQL"],
  },
  {
    id: "python",
    title: "Python Full Stack Development",
    description: "Develop practical web applications with Python, Django, REST APIs, database integrations, and responsive interfaces through guided, team-based development exercises and projects.",
    tags: ["Python", "Django", "React", "MySQL"],
  },
  {
    id: "frontend",
    title: "Frontend Development",
    description: "Create responsive, accessible interfaces and interactive experiences using modern browser technologies, reusable components, user-focused design practices, and inclusive usability testing.",
    tags: ["HTML", "CSS", "JavaScript", "React"],
  },
  {
    id: "backend",
    title: "Backend Development",
    description: "Build dependable server-side systems with APIs, authentication, database operations, application integrations, and clear service architecture while practicing secure data handling and maintainable code.",
    tags: ["Node.js", "Express.js", "MongoDB", "REST APIs"],
  },
  {
    id: "web",
    title: "Web Development",
    description: "Design and develop responsive websites and web applications while practicing semantic markup, modern styling, browser behavior, maintainable code, and accessibility and performance fundamentals.",
    tags: ["HTML", "CSS", "JavaScript", "Responsive Design"],
  },
  {
    id: "mern",
    title: "MERN Stack Development",
    description: "Develop full-stack JavaScript applications by connecting MongoDB, Express, React, and Node.js across practical interface and API workflows, delivering complete user-to-database features.",
    tags: ["MongoDB", "Express.js", "React", "Node.js"],
  },
];

function CategorySymbol({ icon }: { icon: CategoryIcon }) {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      {icon === "java" && <><path d="M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" /><path d="M17 11h2a3 3 0 0 1 0 6h-2" /><path d="M8 3c-2 2 2 3 0 5" /><path d="M12 2c-2 2 2 3 0 5" /><path d="M3 22h17" /></>}
      {icon === "python" && <><path d="M12 3H7a4 4 0 0 0-4 4v4h9" /><path d="M12 3a4 4 0 0 1 4 4v5H8a4 4 0 0 0-4 4v1" /><path d="M12 21h5a4 4 0 0 0 4-4v-4h-9" /><path d="M12 21a4 4 0 0 1-4-4v-5" /><circle cx="8" cy="6" r=".8" fill="currentColor" /><circle cx="16" cy="18" r=".8" fill="currentColor" /></>}
      {icon === "frontend" && <><rect x="2" y="3" width="20" height="18" rx="3" /><path d="M2 8h20" /><path d="m8 12-3 3 3 3" /><path d="m16 12 3 3-3 3" /><path d="m13 11-2 8" /></>}
      {icon === "backend" && <><rect x="3" y="3" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 6.5h.01M7 17.5h.01" strokeWidth="3" /><path d="M11 6.5h6M11 17.5h6M12 10v4" /></>}
      {icon === "web" && <><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a16 16 0 0 1 0 20M12 2a16 16 0 0 0 0 20" /></>}
      {icon === "mern" && <><rect x="8" y="8" width="8" height="8" rx="2" /><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="17" y="2" width="5" height="5" rx="1" /><rect x="2" y="17" width="5" height="5" rx="1" /><rect x="17" y="17" width="5" height="5" rx="1" /><path d="m7 7 2 2m8-2-2 2m-8 8 2-2m8 2-2-2" /></>}
    </svg>
  );
}

export default function Categories() {
  return (
    <section
      id="internships"
      aria-labelledby="internships-heading"
      data-scroll-reveal
      className="relative isolate w-full scroll-mt-32 overflow-hidden border-y border-slate-100 bg-slate-50 px-5 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="public-orb-drift absolute left-1/2 top-0 h-[380px] w-[720px] -translate-x-1/2 rounded-full bg-blue-500/[0.045] blur-[110px]" />
        <div className="absolute -left-48 top-1/3 size-96 rounded-full bg-blue-400/[0.04] blur-[110px]" />
        <div className="absolute -right-48 bottom-0 size-96 rounded-full bg-cyan-400/[0.04] blur-[110px]" />
      </div>

      <div className="mx-auto flex w-full max-w-7xl flex-col items-center">
        <header data-scroll-reveal className="mx-auto flex w-full max-w-3xl flex-col items-center text-center">
          <div className="inline-flex max-w-full items-center justify-center gap-2.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-2">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-blue-600" />
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-700 sm:text-xs">Internship Domains</span>
          </div>
          <h2 id="internships-heading" className="mx-auto mt-6 max-w-3xl text-balance text-[clamp(2rem,5vw,3.5rem)] font-black leading-[1.12] tracking-[-0.045em] text-slate-950">
            Explore Internship <span className="text-blue-600">Domains</span>
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-pretty text-sm leading-relaxed text-slate-600 sm:text-base sm:leading-7 lg:text-lg">
            Discover technology domains designed to help you build practical development skills through structured learning and real-world projects.
          </p>
          <div aria-hidden="true" className="mt-7 h-1 w-14 rounded-full bg-blue-600" />
        </header>

        <ul aria-label="CyberNet Careers technology domains" className="mx-auto mt-10 grid w-full max-w-6xl auto-rows-fr grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6 lg:mt-14 lg:grid-cols-3">
          {categories.map((category, index) => (
            <li key={category.id} data-scroll-reveal data-reveal-delay={String(index % 5)} className="flex min-w-0">
              <article className="group relative flex min-h-[330px] h-full w-full flex-col items-center overflow-hidden rounded-3xl border border-blue-100/80 bg-white/90 px-5 pb-5 pt-6 text-center shadow-[0_14px_45px_-34px_rgba(15,23,42,0.35)] transition-[border-color,box-shadow,transform] duration-500 hover:-translate-y-1 hover:border-blue-300 hover:shadow-xl hover:shadow-blue-600/[0.09] motion-reduce:transition-none sm:px-6">
                <span aria-hidden="true" className="absolute right-4 top-4 text-xs font-bold tabular-nums tracking-widest text-slate-400">{String(index + 1).padStart(2, "0")}</span>
                <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-32 w-48 -translate-x-1/2 rounded-full bg-blue-500/[0.04] blur-3xl" />
                <div className="relative flex size-[52px] shrink-0 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700 transition-colors duration-300 group-hover:border-blue-600 group-hover:bg-blue-600 group-hover:text-white motion-reduce:transition-none">
                  <CategorySymbol icon={category.id} />
                </div>
                <h3 className="relative mt-3 flex min-h-[48px] items-center justify-center text-balance text-lg font-extrabold leading-snug tracking-tight text-slate-950 sm:text-xl">{category.title}</h3>
                <p className="relative mx-auto mt-2 max-w-sm flex-1 text-[13px] leading-5 text-slate-600">{category.description}</p>
                <ul aria-label={`${category.title} technologies`} className="relative mt-3 flex w-full flex-wrap items-center justify-center gap-1.5">
                  {category.tags.map((tag) => <li key={tag} className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold leading-5 text-slate-600 transition-colors duration-200 group-hover:border-blue-100 group-hover:bg-blue-50 group-hover:text-blue-700 motion-reduce:transition-none">{tag}</li>)}
                </ul>
                <div className="relative mt-3 flex items-center justify-center gap-2">
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-blue-600" />
                  <span className="text-xs font-semibold text-slate-500">Assessment required</span>
                </div>
              </article>
            </li>
          ))}
        </ul>

      </div>
    </section>
  );
}
