
"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

type NavItem = {
  label: string;
  href: string;
  section?: string;
};

const navItems: readonly NavItem[] = [
  { label: "Home", href: "/", section: "home" },
  { label: "Benefits", href: "/#benefits", section: "benefits" },
  { label: "Internships", href: "/#internships", section: "internships" },
  { label: "How It Works", href: "/#process", section: "process" },
  { label: "Certificate", href: "/certificate" },
  { label: "About", href: "/about" },
  { label: "Founder", href: "/founder" },
  { label: "Contact", href: "/contact" },
];

const NAV_HEIGHT = 72;

const focusClass =
  "outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-4";

const applyClass =
  `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold !text-white shadow-md shadow-blue-600/15 transition-colors hover:bg-blue-800 ${focusClass}`;

export default function Navbar() {
  const pathname = usePathname();

  return (
    <Navigation
      key={pathname}
      pathname={pathname}
    />
  );
}

function Navigation({ pathname }: { pathname: string }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState("home");

  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let frame = 0;

    const updateNavigation = () => {
      frame = 0;

      const scrollY = window.scrollY;

      setIsScrolled(scrollY > 12);

      if (pathname !== "/") {
        return;
      }

      if (scrollY < 100) {
        setActiveSection("home");
        return;
      }

      const headerHeight =
        headerRef.current?.getBoundingClientRect().height ??
        NAV_HEIGHT;

      const offset = headerHeight + 48;

      let currentSection = "home";

      for (const item of navItems) {
        if (!item.section) {
          continue;
        }

        const element = document.getElementById(item.section);

        if (!element) {
          continue;
        }

        if (element.getBoundingClientRect().top <= offset) {
          currentSection = item.section;
        }
      }

      setActiveSection(currentSection);
    };

    const scheduleUpdate = () => {
      if (frame !== 0) {
        return;
      }

      frame = window.requestAnimationFrame(updateNavigation);
    };

    scheduleUpdate();

    window.addEventListener("scroll", scheduleUpdate, {
      passive: true,
    });

    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("hashchange", scheduleUpdate);
    window.addEventListener("pageshow", scheduleUpdate);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("hashchange", scheduleUpdate);
      window.removeEventListener("pageshow", scheduleUpdate);
    };
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !headerRef.current?.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };

    const desktopQuery = window.matchMedia("(min-width: 1280px)");

    const handleDesktopChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setMenuOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    document.addEventListener(
      "pointerdown",
      handlePointerDown
    );

    desktopQuery.addEventListener(
      "change",
      handleDesktopChange
    );

    return () => {
      window.removeEventListener("keydown", handleKeyDown);

      document.removeEventListener(
        "pointerdown",
        handlePointerDown
      );

      desktopQuery.removeEventListener(
        "change",
        handleDesktopChange
      );
    };
  }, [menuOpen]);

  const isItemActive = (item: NavItem): boolean => {
    if (item.section) {
      return (
        pathname === "/" &&
        activeSection === item.section
      );
    }

    return (
      pathname === item.href ||
      pathname.startsWith(`${item.href}/`)
    );
  };

  const getAriaCurrent = (
    item: NavItem
  ): "page" | "location" | undefined => {
    if (!isItemActive(item)) {
      return undefined;
    }

    return item.section && item.section !== "home"
      ? "location"
      : "page";
  };

  const handleNavigation = (
    event: React.MouseEvent<HTMLAnchorElement>,
    item: NavItem
  ) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    setMenuOpen(false);

    if (pathname !== "/" || !item.section) {
      return;
    }

    const target = document.getElementById(item.section);

    if (!target && item.section !== "home") {
      return;
    }

    event.preventDefault();

    setActiveSection(item.section);

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const targetTop =
      item.section === "home"
        ? 0
        : Math.max(
            0,
            (target?.getBoundingClientRect().top ?? 0) +
              window.scrollY -
              NAV_HEIGHT -
              16
          );

    const destination =
      item.section === "home"
        ? "/"
        : `/#${item.section}`;

    const currentLocation =
      window.location.pathname +
      window.location.search +
      window.location.hash;

    if (currentLocation !== destination) {
      window.history.pushState(null, "", destination);
    }

    window.scrollTo({
      top: targetTop,
      behavior: reducedMotion ? "instant" : "smooth",
    });
  };

  const closeMenu = () => {
    setMenuOpen(false);
  };

  return (
    <header
      ref={headerRef}
      className={[
        "sticky top-3 z-[80] mx-auto w-[calc(100%-1.25rem)] max-w-[1440px]",
        "overflow-visible rounded-2xl border bg-white/85 backdrop-blur-2xl",
        "transition-[background-color,box-shadow,border-color] duration-500 motion-reduce:transition-none",
        isScrolled
          ? "border-blue-100/90 shadow-xl shadow-slate-950/[0.08]"
          : "border-white/90 shadow-lg shadow-blue-950/[0.045]",
      ].join(" ")}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-500/70 to-transparent"
      />

      <div className="mx-auto grid h-[72px] w-full grid-cols-[1fr_auto] items-center gap-4 px-4 sm:px-6 lg:px-8 xl:grid-cols-[1fr_auto_1fr] xl:gap-5">
        <Link
          href="/"
          aria-label="CyberNet Careers — CyberNet Technology Systems home"
          onClick={(event) =>
            handleNavigation(event, navItems[0])
          }
          className={`group inline-flex w-fit min-w-0 items-center gap-3 rounded-xl ${focusClass}`}
        >
          <span className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-colors group-hover:border-blue-300 sm:size-12">
            <Image
              src="/logos/CompanyLogo.png"
              alt="CyberNet Technology Systems CNT logo"
              width={48}
              height={48}
              sizes="48px"
              priority
              className="size-full object-contain p-1.5"
            />
          </span>

          <span className="flex min-w-0 flex-col">
            <span className="text-base font-extrabold leading-tight tracking-tight text-slate-950 sm:text-lg">
              CyberNet
            </span>

            <span className="mt-1 whitespace-nowrap text-[9px] font-bold uppercase tracking-[0.24em] text-slate-500 sm:text-[10px]">
              Careers · CNT
            </span>
          </span>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="hidden items-center justify-center xl:flex"
        >
          <ul className="flex items-center justify-center gap-0.5">
            {navItems.map((item) => {
              const active = isItemActive(item);

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={getAriaCurrent(item)}
                    onClick={(event) =>
                      handleNavigation(event, item)
                    }
                    className={[
                      "group relative inline-flex min-h-11 items-center justify-center",
                      "whitespace-nowrap rounded-xl px-3 py-2.5",
                      "text-[13px] font-semibold",
                      "transition-colors duration-200",
                      focusClass,
                      active
                        ? "bg-blue-50 !text-blue-700"
                        : "!text-slate-700 hover:bg-slate-50 hover:!text-blue-700",
                    ].join(" ")}
                  >
                    {item.label}

                    <span
                      aria-hidden="true"
                      className={[
                        "absolute bottom-1.5 left-1/2 h-0.5",
                        "-translate-x-1/2 rounded-full bg-blue-600",
                        "transition-[width,opacity] duration-200",
                        active
                          ? "w-5 opacity-100"
                          : "w-0 opacity-0 group-hover:w-4 group-hover:opacity-100",
                      ].join(" ")}
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="hidden items-center justify-end gap-3 xl:flex">
          <Link
            href="/login"
            aria-current={
              pathname === "/login" ? "page" : undefined
            }
            className={[
              "inline-flex min-h-11 items-center justify-center",
              "rounded-xl px-4 py-3 text-sm font-bold",
              "transition-colors",
              focusClass,
              pathname === "/login"
                ? "bg-blue-50 !text-blue-700"
                : "!text-slate-700 hover:bg-slate-50 hover:!text-blue-700",
            ].join(" ")}
          >
            Login
          </Link>

          <Link
            href="/apply"
            aria-label="Apply for a CyberNet Careers internship"
            aria-current={
              pathname === "/apply" ? "page" : undefined
            }
            className={applyClass}
          >
            Apply Now
            <span aria-hidden="true">→</span>
          </Link>
        </div>

        <div className="flex items-center justify-end gap-2 sm:gap-3 xl:hidden">
          <Link
            href="/apply"
            onClick={closeMenu}
            className={`hidden sm:inline-flex ${applyClass}`}
          >
            Apply Now
            <span aria-hidden="true">→</span>
          </Link>

          <button
            ref={menuButtonRef}
            type="button"
            aria-label={
              menuOpen
                ? "Close navigation menu"
                : "Open navigation menu"
            }
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation"
            onClick={() =>
              setMenuOpen((current) => !current)
            }
            className={[
              "relative flex size-11 shrink-0 items-center justify-center",
              "rounded-xl border transition-colors",
              focusClass,
              menuOpen
                ? "border-blue-200 bg-blue-50 text-blue-700"
                : "border-slate-200 bg-white text-slate-900 hover:bg-slate-50",
            ].join(" ")}
          >
            {menuOpen ? (
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6L18 18M18 6L6 18" />
              </svg>
            ) : (
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 6H20M4 12H20M4 18H20" />
              </svg>
            )}
          </button>
        </div>
      </div>

      <div
        id="mobile-navigation"
        hidden={!menuOpen}
        className="absolute inset-x-0 top-[calc(100%+0.5rem)] max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-blue-100 bg-white/95 shadow-2xl shadow-slate-950/10 backdrop-blur-2xl xl:hidden"
      >
        <div className="mx-auto w-full max-w-xl px-5 pb-7 pt-5 sm:px-6">
          <div className="mb-4 border-b border-slate-100 pb-4 text-center">
            <p className="text-sm font-bold text-slate-950">
              Explore CyberNet Careers
            </p>

            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Internship & Student Portal
            </p>
          </div>

          <nav aria-label="Mobile primary navigation">
            <ul className="grid gap-1.5">
              {navItems.map((item) => {
                const active = isItemActive(item);

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={getAriaCurrent(item)}
                      onClick={(event) =>
                        handleNavigation(event, item)
                      }
                      className={[
                        "flex min-h-12 items-center justify-between",
                        "rounded-xl border px-4 py-3",
                        "text-sm font-semibold transition-colors",
                        focusClass,
                        active
                          ? "border-blue-100 bg-blue-50 !text-blue-700"
                          : "border-transparent !text-slate-700 hover:border-slate-200 hover:bg-slate-50",
                      ].join(" ")}
                    >
                      <span>{item.label}</span>

                      <span
                        aria-hidden="true"
                        className={
                          active
                            ? "text-blue-600"
                            : "text-slate-400"
                        }
                      >
                        →
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-200 pt-5">
            <Link
              href="/login"
              onClick={closeMenu}
              aria-current={
                pathname === "/login" ? "page" : undefined
              }
              className={[
                "inline-flex min-h-12 items-center justify-center",
                "rounded-xl border border-slate-300 bg-white",
                "px-4 py-3 text-center text-sm font-bold",
                "!text-slate-900 transition-colors",
                "hover:border-blue-300 hover:bg-blue-50",
                focusClass,
              ].join(" ")}
            >
              Student Login
            </Link>

            <Link
              href="/apply"
              onClick={closeMenu}
              aria-label="Apply for a CyberNet Careers internship"
              className={applyClass}
            >
              Apply Now
              <span aria-hidden="true">→</span>
            </Link>
          </div>

          <div className="mt-6 text-center">
            <p className="text-xs font-semibold text-slate-500">
              CyberNet Technology Systems
            </p>

            <p className="mt-1 text-[10px] font-medium uppercase tracking-widest text-slate-400">
              Careers · Technology · Innovation
            </p>
          </div>
        </div>
      </div>
    </header>
  );
}
