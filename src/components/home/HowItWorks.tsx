
type ProcessIcon =
  | "application"
  | "approval"
  | "assessment"
  | "selection"
  | "payment"
  | "review"
  | "dashboard"
  | "login"
  | "training"
  | "completion"
  | "certificate";

type ProcessStep = Readonly<{
  id: ProcessIcon;
  title: string;
  description: string;
}>;

const steps = [
  {
    id: "application",
    title: "Apply and Verify Email",
    description:
      "Submit your application and confirm your registered email with the verification code.",
  },
  {
    id: "approval",
    title: "Main Admin Approval",
    description:
      "The Main Admin reviews your application. Approved applicants receive a temporary Applicant ID and credentials with the existing 72-hour validity.",
  },
  {
    id: "login",
    title: "Applicant Login",
    description:
      "Sign in with your temporary applicant credentials to continue to the selection assessment.",
  },
  {
    id: "assessment",
    title: "Complete the Assessment",
    description:
      "Sign in and complete the 90-question multiple-choice assessment within 90 minutes. Score at least 36 out of 90 marks to qualify.",
  },
  {
    id: "selection",
    title: "Select Your Internship Plan",
    description:
      "After your official passing result is declared, select an available internship plan in your assigned technology domain within 72 hours.",
  },
  {
    id: "payment",
    title: "Complete Secure Payment",
    description:
      "Complete your selected plan payment through Razorpay. The server verifies the captured payment before enrollment review begins.",
  },
  {
    id: "completion",
    title: "Student Admin Profile Review",
    description:
      "Student Admin reviews your profile after successful payment verification. Payment does not activate dashboard access or guarantee enrollment approval.",
  },
  {
    id: "dashboard",
    title: "Permanent Intern ID and Credentials",
    description:
      "After Student Admin approval, your permanent Intern ID and separate dashboard credentials are issued to your registered email.",
  },
  {
    id: "training",
    title: "Complete Internship Training",
    description:
      "Work through the activities and requirements for your selected 30-day, 90-day or 180-day internship plan.",
  },
  {
    id: "review",
    title: "Completion and Eligibility Review",
    description:
      "Required progress and completion evidence must be verified before certificate eligibility can be approved.",
  },
  {
    id: "certificate",
    title: "Authorized Certificate Issuance",
    description:
      "An eligible student receives a verifiable certificate only after the required Main Admin approval and issuance checks.",
  },
] as const satisfies readonly ProcessStep[];

function ProcessSymbol({ icon }: { icon: ProcessIcon }) {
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
      {icon === "application" && (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m3 7 9 6 9-6" />
          <path d="m16 16 2 2 4-4" />
        </>
      )}

      {icon === "approval" && (
        <>
          <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
          <path d="m8.5 12 2.5 2.5 4.5-5" />
        </>
      )}

      {icon === "assessment" && (
        <>
          <rect x="5" y="4" width="14" height="18" rx="2" />
          <rect x="9" y="2" width="6" height="4" rx="1" />
          <path d="m8 11 2 2 4-4" />
          <path d="M8 17h8" />
        </>
      )}

      {icon === "selection" && (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <path d="m14 17 2.5 2.5L22 14" />
        </>
      )}

      {icon === "payment" && (
        <>
          <rect x="2" y="5" width="20" height="14" rx="3" />
          <path d="M2 10h20" />
          <path d="M6 15h4" />
          <path d="m15 15 2 2 3-3" />
        </>
      )}

      {icon === "review" && (
        <>
          <circle cx="9" cy="7" r="4" />
          <path d="M2 21v-3a6 6 0 0 1 6-6h2a6 6 0 0 1 4 1.5" />
          <circle cx="18" cy="17" r="5" />
          <path d="m16 17 1.5 1.5L20 16" />
        </>
      )}

      {icon === "dashboard" && (
        <>
          <rect x="2" y="3" width="20" height="18" rx="3" />
          <path d="M2 8h20" />
          <path d="M8 8v13" />
          <path d="m12 15 2.5 2.5L19 12" />
        </>
      )}

      {icon === "login" && (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M10 8h7M10 12h7M10 16h4" />
          <circle cx="7" cy="9" r="1" />
          <circle cx="7" cy="15" r="1" />
        </>
      )}

      {icon === "training" && (
        <>
          <path d="m3 8 9-5 9 5-9 5-9-5Z" />
          <path d="M6 10v5c3.5 3 8.5 3 12 0v-5" />
          <path d="M21 8v6" />
        </>
      )}

      {icon === "certificate" && (
        <>
          <rect x="4" y="3" width="16" height="13" rx="2" />
          <path d="M8 7h8M8 10h5" />
          <circle cx="12" cy="17" r="3" />
          <path d="m10 19.3-1 2.7 3-1 3 1-1-2.7" />
        </>
      )}

      {icon === "completion" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="m7.5 12 3 3 6-6" />
        </>
      )}
    </svg>
  );
}

export default function HowItWorks() {
  return (
    <section
      id="process"
      aria-labelledby="process-heading"
      data-scroll-reveal
      className="relative isolate w-full scroll-mt-24 overflow-hidden bg-white px-5 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      >
        <div className="absolute left-1/2 top-0 h-[380px] w-[720px] -translate-x-1/2 rounded-full bg-blue-500/[0.035] blur-[110px]" />

        <div className="absolute -left-48 top-1/3 size-96 rounded-full bg-blue-400/[0.035] blur-[110px]" />

        <div className="absolute -right-48 bottom-0 size-96 rounded-full bg-cyan-400/[0.035] blur-[110px]" />
      </div>

      <div className="mx-auto flex w-full max-w-7xl flex-col items-center">
        <header data-scroll-reveal className="mx-auto flex w-full max-w-3xl flex-col items-center text-center">
          <div className="inline-flex max-w-full items-center justify-center gap-2.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-2">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-blue-600"
            />

            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-700 sm:text-xs">
              How It Works
            </span>
          </div>

          <h2
            id="process-heading"
            className="mx-auto mt-6 max-w-3xl text-balance text-[clamp(2rem,5vw,3.5rem)] font-black leading-[1.12] tracking-[-0.045em] text-slate-950"
          >
            Your internship journey,{" "}
            <span className="text-blue-600">
              step by step
            </span>
          </h2>

          <p className="mx-auto mt-5 max-w-2xl text-pretty text-sm leading-relaxed text-slate-600 sm:text-base sm:leading-7 lg:text-lg">
            Follow the full 11-step path from application and
            assessment through verified payment, authorized
            enrollment, internship completion and certificate review.
          </p>

          <div
            aria-hidden="true"
            className="mt-7 h-1 w-14 rounded-full bg-blue-600"
          />
        </header>

        <ol
          aria-label="CyberNet Careers internship admission process"
          className="mx-auto mt-10 grid w-full max-w-6xl grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-4 sm:gap-6 lg:mt-14 lg:grid-cols-6"
        >
          {steps.map((step, index) => {
            const isFinalStep =
              index === steps.length - 1;

            return (
              <li
                key={step.id}
                data-scroll-reveal
                data-reveal-delay={String(index % 5)}
                className={[
                  "flex min-w-0 sm:col-span-2",
                  isFinalStep
                    ? "sm:col-start-2 lg:col-start-3"
                    : "",
                ].join(" ")}
              >
                <article
                  aria-labelledby={`process-step-${step.id}`}
                  className={[
                    "group relative flex h-full w-full flex-col items-center",
                    "overflow-hidden rounded-3xl border px-6 pb-8 pt-7",
                    "text-center shadow-sm sm:px-7",
                    "transition-[border-color,box-shadow,transform] duration-500",
                    "motion-safe:transition-all motion-safe:hover:-translate-y-1",
                    "motion-reduce:transition-none",
                    isFinalStep
                      ? "border-blue-200 bg-blue-50/50 hover:border-blue-300 hover:shadow-xl hover:shadow-blue-600/[0.08]"
                      : "border-slate-200 bg-white hover:border-blue-200 hover:shadow-xl hover:shadow-blue-600/[0.07]",
                  ].join(" ")}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-0 h-32 w-48 -translate-x-1/2 rounded-full bg-blue-500/[0.035] blur-3xl"
                  />

                  <span className="relative inline-flex items-center justify-center rounded-full border border-blue-100 bg-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-blue-700">
                    Step {String(index + 1).padStart(2, "0")}
                  </span>

                  <div
                    className={[
                      "relative mt-5 flex size-[68px] shrink-0 items-center justify-center rounded-2xl border",
                      "transition-colors duration-300 motion-reduce:transition-none",
                      isFinalStep
                        ? "border-blue-700 bg-blue-700 text-white shadow-lg shadow-blue-600/15 group-hover:bg-blue-800"
                        : "border-blue-100 bg-blue-50 text-blue-700 group-hover:border-blue-600 group-hover:bg-blue-600 group-hover:text-white",
                    ].join(" ")}
                  >
                    <ProcessSymbol icon={step.id} />
                  </div>

                  <h3
                    id={`process-step-${step.id}`}
                    className="relative mt-6 flex min-h-[56px] items-center justify-center text-balance text-lg font-extrabold leading-snug tracking-tight text-slate-950 sm:text-xl"
                  >
                    {step.title}
                  </h3>

                  <p className="relative mx-auto mt-3 max-w-sm flex-1 text-sm leading-7 text-slate-600">
                    {step.description}
                  </p>

                  <div
                    aria-hidden="true"
                    className={[
                      "mt-7 h-1 w-10 rounded-full",
                      "transition-colors duration-300 motion-reduce:transition-none",
                      isFinalStep
                        ? "bg-blue-600"
                        : "bg-blue-100 group-hover:bg-blue-600",
                    ].join(" ")}
                  />
                </article>
              </li>
            );
          })}
        </ol>

        <div className="mx-auto mt-10 flex w-full max-w-3xl flex-col items-center text-center sm:mt-12">
          <div className="flex size-10 items-center justify-center rounded-full border border-blue-100 bg-blue-50 text-blue-700">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
              <path d="m8.5 12 2.5 2.5 4.5-5" />
            </svg>
          </div>

          <p className="mt-4 max-w-2xl text-sm font-semibold leading-7 text-slate-600">
            Structured admission. Verified payment. Authorized
            dashboard access.
          </p>

          <p className="mt-2 max-w-2xl text-xs leading-6 text-slate-500 sm:text-sm">
            Eligibility, assessment results, selection deadlines,
            payment verification and dashboard permissions are
            validated by the student portal. Payment alone does
            not activate dashboard access.
          </p>
        </div>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto h-px w-full max-w-6xl bg-gradient-to-r from-transparent via-slate-200 to-transparent"
      />
    </section>
  );
}
