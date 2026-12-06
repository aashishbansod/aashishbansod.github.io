import { COMPANY, FOUNDER, SITE, SEO_CONFIG, FINANCIAL_PROFILE, type FinancialYearRecord } from "../config/seo";

export function canonicalUrl(path = "/"): string {
  if (!path.startsWith("/") || path.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(path)) throw new Error("Invalid canonical path.");
  const url = new URL(path, SITE.url);
  if (url.origin !== SITE.url) throw new Error("Invalid canonical origin.");
  url.search = "";
  url.hash = "";
  return url.href;
}

export function isPrivateRoute(path: string): boolean {
  try {
    const pathname = decodeURIComponent(new URL(canonicalUrl(path)).pathname).toLowerCase();
    return SEO_CONFIG.privateRoutePrefixes.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
  } catch {
    return true;
  }
}

function dateParts(date: Date): number[] {
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid reference date.");
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date);
  return ["year", "month", "day"].map(key => Number(parts.find(part => part.type === key)?.value));
}

export function completedYears(start: string | null, now = new Date()): number | null {
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  const parsed = new Date(`${start}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== start) return null;
  const [year, month, day] = dateParts(now);
  const [sy, sm, sd] = start.split("-").map(Number);
  const years = year - sy - Number(month < sm || (month === sm && day < sd));
  return years >= 0 ? years : null;
}

export function getFounderAge(now = new Date()): number | null {
  return FOUNDER.publishAge ? completedYears(FOUNDER.birthDate, now) : null;
}

export function getFounderExperience(now = new Date()): number | null {
  return completedYears(FOUNDER.careerStartDate, now);
}

export function getCompanyAge(now = new Date()): number | null {
  return completedYears(COMPANY.foundingDate, now);
}

export function getPublicFinancialRecord(year = dateParts(new Date())[0], now = new Date()): FinancialYearRecord | null {
  if (!FINANCIAL_PROFILE.publicVisibility || !Number.isInteger(year) || year < 1900 || year > dateParts(now)[0]) return null;
  const matches = FINANCIAL_PROFILE.records.filter(record => record.year === year);
  if (matches.length !== 1) return null;
  const record = matches[0];
  if (record.currency !== "INR" || [record.verifiedNetWorth, record.verifiedAnnualIncome, record.annualIncomeTarget].some(value => value !== null && (!Number.isFinite(value) || value < 0))) return null;
  const verified = record.verifiedAsOf !== null && completedYears(record.verifiedAsOf, now) !== null;
  return { ...record, verifiedNetWorth: verified ? record.verifiedNetWorth : null, verifiedAnnualIncome: verified ? record.verifiedAnnualIncome : null, verifiedAsOf: verified ? record.verifiedAsOf : null };
}

export function safeJsonLd(data: unknown): string {
  const json = JSON.stringify(data);
  if (typeof json !== "string") throw new Error("Invalid structured data.");
  return json.replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function getOrganizationSchema() {
  return { "@type": "Organization", "@id": COMPANY.id, name: COMPANY.name, alternateName: [...COMPANY.alternateNames], url: COMPANY.url, description: COMPANY.description, email: COMPANY.email, founder: { "@id": FOUNDER.id }, sameAs: Object.values(COMPANY.social), ...(COMPANY.foundingDate ? { foundingDate: COMPANY.foundingDate } : {}) };
}

export function getPersonSchema() {
  return { "@type": "Person", "@id": FOUNDER.id, name: FOUNDER.name, url: FOUNDER.url, description: FOUNDER.description, jobTitle: FOUNDER.jobTitle, worksFor: { "@id": COMPANY.id }, sameAs: Object.values(FOUNDER.social), knowsAbout: [...FOUNDER.expertise], ...(FOUNDER.publishBirthDate ? { birthDate: FOUNDER.birthDate } : {}) };
}

export function getWebsiteSchema() {
  return { "@type": "WebSite", "@id": SITE.id, name: SITE.name, alternateName: SITE.alternateName, url: SITE.url, description: SITE.description, inLanguage: SITE.language, publisher: { "@id": COMPANY.id } };
}

export function getStructuredData() {
  return { "@context": "https://schema.org", "@graph": [getOrganizationSchema(), getPersonSchema(), getWebsiteSchema()] };
}

export type PageSeoInput = Readonly<{ path: string; title: string; description: string; noIndex?: boolean }>;

export function createPageMetadata(input: PageSeoInput) {
  const url = canonicalUrl(input.path);
  const title = input.title.trim();
  const description = input.description.trim();
  if (!title || !description) throw new Error("Missing page metadata.");
  const index = !input.noIndex && !isPrivateRoute(input.path);
  return {
    title: input.path === "/" ? { absolute: title } : title,
    description,
    ...(index ? { alternates: { canonical: url } } : {}),
    robots: { index, follow: index, googleBot: { index, follow: index } },
    openGraph: { type: "website" as const, url, title, description, siteName: SITE.name, locale: SITE.locale, images: [{ url: canonicalUrl(SITE.socialImage.path), width: SITE.socialImage.width, height: SITE.socialImage.height, alt: SITE.socialImage.alt }] },
    twitter: { card: "summary_large_image" as const, title, description, images: [canonicalUrl(SITE.socialImage.path)] },
  };
}
