
import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/home/Navbar";
import Hero from "@/components/home/Hero";
import Benefits from "@/components/home/Benefits";
import Categories from "@/components/home/Categories";
import HowItWorks from "@/components/home/HowItWorks";
import Footer from "@/components/home/Footer";
import StructuredData from "@/components/seo/StructuredData";
import { COMPANY, FOUNDER, SITE } from "@/config/seo";
import { createPageMetadata } from "@/lib/seo";

const title =
  "CyberNet Careers | CNT Software & Technology Internships";

const description =
  `${SITE.name}, the internship platform of ${COMPANY.name} (CNT), founded by ${FOUNDER.name}, offers structured software development internships, skill assessments, practical projects and career development opportunities for students.`;

export const metadata: Metadata = createPageMetadata({
  path: "/",
  title,
  description,
});

export default function HomePage() {
  return (
    <>
      <StructuredData
        path="/"
        title={title}
        description={description}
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
          <div
            id="home"
            className="relative w-full scroll-mt-24"
          >
            <Hero />
          </div>

          <Benefits />

          <Categories />

          <HowItWorks />

          <section
            aria-labelledby="career-cta-heading"
            className="relative isolate overflow-hidden border-t border-slate-200 bg-slate-50 px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(37,99,235,0.08),transparent_65%)]"
            />

            <div className="mx-auto flex w-full max-w-4xl flex-col items-center text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold uppercase tracking-widest text-blue-700">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full bg-blue-600"
                />
                Your next step
              </span>

              <h2
                id="career-cta-heading"
                className="mt-6 max-w-3xl text-balance text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl lg:text-5xl"
              >
                Ready to start your{" "}
                <span className="text-blue-600">
                  technology career?
                </span>
              </h2>

              <p className="mt-5 max-w-2xl text-pretty text-base leading-relaxed text-slate-600 sm:text-lg">
                Explore structured internship programs, develop
                practical technology skills and begin your learning
                journey with CyberNet Careers.
              </p>

              <div className="mt-8 flex w-full max-w-xl flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:items-center">
                <Link
                  href="/apply"
                  className="inline-flex min-h-12 items-center justify-center gap-3 rounded-xl bg-blue-600 px-7 py-3.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/15 transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"
                >
                  Apply Now
                  <span aria-hidden="true">→</span>
                </Link>

                <Link
                  href="/internships"
                  className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-white px-7 py-3.5 text-sm font-semibold text-slate-900 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"
                >
                  Explore Internships
                </Link>
              </div>

              <p className="mt-6 max-w-xl text-sm leading-relaxed text-slate-500">
                Admission is subject to application verification,
                Main Admin approval and the applicable assessment
                and program eligibility requirements.
              </p>

              <nav
                aria-label="Additional career resources"
                className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-4 border-t border-slate-200 pt-6 text-sm font-medium"
              >
                <Link
                  href="/login"
                  className="text-slate-600 transition-colors hover:text-blue-700"
                >
                  Student Login
                </Link>

                <Link
                  href="/about"
                  className="text-slate-600 transition-colors hover:text-blue-700"
                >
                  About CNT
                </Link>

                <Link
                  href="/founder"
                  className="text-slate-600 transition-colors hover:text-blue-700"
                >
                  Our Founder
                </Link>

                <Link
                  href="/contact"
                  className="text-slate-600 transition-colors hover:text-blue-700"
                >
                  Contact Us
                </Link>
              </nav>
            </div>
          </section>
        </main>

        <Footer />
      </div>
    </>
  );
}
