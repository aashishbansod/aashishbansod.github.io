
import Link from "next/link";
import Image from "next/image";
import { COMPANY, FOUNDER, SITE } from "@/config/seo";

type NavigationLink = Readonly<{
  label: string;
  href: string;
}>;

type SocialIcon =
  | "website"
  | "linkedin"
  | "instagram"
  | "github"
  | "portfolio";

type SocialLink = Readonly<{
  label: string;
  href: string;
  icon: SocialIcon;
}>;

const navigationLinks: readonly NavigationLink[] = [
  { label: "Home", href: "/" },
  { label: "Internships", href: "/#internships" },
  { label: "About CNT", href: "/about" },
  { label: "Our Founder", href: "/founder" },
  { label: "Contact", href: "/contact" },
];

const studentLinks: readonly NavigationLink[] = [
  { label: "Apply Now", href: "/apply" },
  { label: "Student Login", href: "/login" },
  { label: "Certificate Verification", href: "/certificate" },
];

const legalLinks: readonly NavigationLink[] = [
  { label: "Privacy Policy", href: "/privacy-policy" },
  { label: "Terms & Conditions", href: "/terms-and-conditions" },
];

const companyLinks: readonly SocialLink[] = [
  {
    label: "CyberNet official website",
    href: COMPANY.url,
    icon: "website",
  },
  {
    label: "CyberNet LinkedIn",
    href: COMPANY.social.linkedin,
    icon: "linkedin",
  },
  {
    label: "CyberNet Instagram",
    href: COMPANY.social.instagram,
    icon: "instagram",
  },
  {
    label: "CyberNet GitHub",
    href: "https://github.com/CyberNet-Tech",
    icon: "github",
  },
];

const founderLinks: readonly SocialLink[] = [
  {
    label: `${FOUNDER.name} portfolio`,
    href: FOUNDER.url,
    icon: "portfolio",
  },
  {
    label: `${FOUNDER.name} LinkedIn`,
    href: FOUNDER.social.linkedin,
    icon: "linkedin",
  },
  {
    label: `${FOUNDER.name} Instagram`,
    href: FOUNDER.social.instagram,
    icon: "instagram",
  },
  {
    label: `${FOUNDER.name} GitHub`,
    href: FOUNDER.social.github,
    icon: "github",
  },
];

const focusClass =
  "outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-4 focus-visible:ring-offset-slate-950";

const navigationClass =
  `inline-flex min-h-10 items-center justify-center rounded-md px-2 py-2 text-sm font-medium !text-slate-300 transition-colors hover:!text-white motion-reduce:transition-none ${focusClass}`;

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

function SocialSymbol({ icon }: { icon: SocialIcon }) {
  return (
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
      {icon === "website" && (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a16 16 0 0 1 0 20" />
          <path d="M12 2a16 16 0 0 0 0 20" />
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

      {icon === "portfolio" && (
        <>
          <rect x="3" y="7" width="18" height="14" rx="2" />
          <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <path d="M3 12h18" />
          <path d="M10 12v2h4v-2" />
        </>
      )}
    </svg>
  );
}

function NavigationGroup({
  label,
  links,
}: {
  label: string;
  links: readonly NavigationLink[];
}) {
  return (
    <nav
      aria-label={label}
      className="w-full"
    >
      <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 sm:gap-x-6">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className={navigationClass}
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function SocialGroup({
  title,
  links,
}: {
  title: string;
  links: readonly SocialLink[];
}) {
  const validLinks = links.flatMap((link) => {
    const href = getSafeExternalUrl(link.href);

    return href
      ? [{ ...link, href }]
      : [];
  });

  if (validLinks.length === 0) {
    return null;
  }

  return (
    <nav
      aria-label={title}
      className="flex min-w-0 flex-col items-center justify-center text-center"
    >
      <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
        {title}
      </h3>

      <ul className="mt-4 flex flex-wrap items-center justify-center gap-3">
        {validLinks.map((link) => (
          <li key={link.label}>
            <a
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${link.label} (opens in a new tab)`}
              title={link.label}
              className={`flex size-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 !text-slate-300 transition-colors duration-200 hover:border-blue-500 hover:bg-blue-700 hover:!text-white motion-reduce:transition-none ${focusClass}`}
            >
              <SocialSymbol icon={link.icon} />
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default function Footer() {
  const year = new Intl.DateTimeFormat("en-IN", {
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date());

  const email = getSafeEmail(COMPANY.email);

  return (
    <footer
      aria-label={`${SITE.name} website information`}
      className="relative isolate w-full overflow-hidden border-t border-slate-800 bg-slate-950 !text-white"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      >
        <div className="absolute left-1/2 top-0 h-[300px] w-[640px] -translate-x-1/2 rounded-full bg-blue-600/[0.08] blur-[110px]" />

        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-500/60 to-transparent" />
      </div>

      <div className="mx-auto flex w-full max-w-6xl flex-col items-center px-5 pb-7 pt-12 text-center sm:px-8 sm:pt-14 lg:px-10 lg:pt-16">
        <section
          aria-label="CyberNet Careers company information"
          className="mx-auto flex w-full max-w-2xl flex-col items-center"
        >
          <Link
            href="/"
            aria-label={`${SITE.name} home`}
            className={`inline-flex max-w-full items-center justify-center gap-3 rounded-xl ${focusClass}`}
          >
            <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-700 bg-white p-2 shadow-lg shadow-black/20">
              <Image
                src="/logos/CompanyLogo.png"
                alt="CNT logo"
                width={48}
                height={48}
                sizes="48px"
                className="size-full object-contain"
              />
            </span>

            <span className="min-w-0 text-left">
              <span className="block text-xl font-extrabold leading-tight tracking-tight !text-white sm:text-2xl">
                {SITE.name}
              </span>

              <span className="mt-1 block text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400 sm:text-xs">
                Internship &amp; Student Portal
              </span>
            </span>
          </Link>

          <p className="mx-auto mt-5 max-w-xl text-pretty text-sm leading-7 text-slate-400 sm:text-base">
            An initiative of {COMPANY.name} (CNT),
            focused on structured technology internships,
            practical learning and professional development.
          </p>

          {email && (
            <address className="mt-4 max-w-full not-italic">
              <a
                href={`mailto:${email}`}
                className={`inline-flex max-w-full items-center justify-center gap-2 rounded-lg px-2 py-2 text-sm font-medium !text-slate-300 transition-colors hover:!text-blue-300 motion-reduce:transition-none ${focusClass}`}
              >
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="shrink-0 text-blue-400"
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
                  {email}
                </span>
              </a>
            </address>
          )}
        </section>

        <div className="mt-8 flex w-full max-w-4xl flex-col items-center gap-2 border-y border-slate-800 py-5 sm:mt-9 sm:py-6">
          <NavigationGroup
            label="Footer website navigation"
            links={navigationLinks}
          />

          <NavigationGroup
            label="Footer student services"
            links={studentLinks}
          />
        </div>

        <div className="mx-auto mt-8 grid w-full max-w-xl grid-cols-1 items-start justify-center gap-8 sm:grid-cols-2 sm:gap-10">
          <SocialGroup
            title="Company Profiles"
            links={companyLinks}
          />

          <SocialGroup
            title="Founder Profiles"
            links={founderLinks}
          />
        </div>

        <div className="mx-auto mt-8 flex w-full max-w-4xl flex-col items-center border-t border-slate-800 pt-5">
          <nav aria-label="Legal policies">
            <ul className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
              {legalLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className={`inline-flex min-h-10 items-center justify-center rounded-md px-2 text-xs font-medium !text-slate-400 transition-colors hover:!text-white motion-reduce:transition-none ${focusClass}`}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <p className="mt-3 text-center text-xs leading-6 text-slate-400 sm:text-sm">
            © {year} {SITE.name}. All rights reserved.
          </p>

          <p className="mt-1 text-center text-xs leading-6 text-slate-400">
            Developed by{" "}
            <Link
              href="/founder"
              className={`rounded-sm font-semibold !text-slate-200 transition-colors hover:!text-blue-300 motion-reduce:transition-none ${focusClass}`}
            >
              {FOUNDER.name}
            </Link>

            <span
              aria-hidden="true"
              className="mx-2 text-slate-600"
            >
              ·
            </span>

            <Link
              href="/about"
              className={`rounded-sm font-medium !text-slate-300 transition-colors hover:!text-blue-300 motion-reduce:transition-none ${focusClass}`}
            >
              {COMPANY.name}
            </Link>
          </p>
        </div>
      </div>
    </footer>
  );
}
