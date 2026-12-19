import { COMPANY, FOUNDER, SITE } from "../../config/seo";
import { canonicalUrl, getStructuredData, isPrivateRoute, safeJsonLd } from "../../lib/seo";

export type StructuredDataProps = Readonly<{
  path?: string;
  title?: string;
  description?: string;
  kind?: "WebPage" | "AboutPage" | "ProfilePage" | "CollectionPage";
  includeEntities?: boolean;
  noIndex?: boolean;
}>;

const PUBLIC_PATHS = new Set(["/", "/about", "/founder", "/internships"]);

export default function StructuredData({
  path = "/",
  title,
  description,
  kind = "WebPage",
  includeEntities = false,
  noIndex = false,
}: StructuredDataProps) {
  if (noIndex || isPrivateRoute(path)) return null;

  let url: string;
  try {
    url = canonicalUrl(path);
  } catch {
    return null;
  }

  const pathname = new URL(url).pathname.replace(/\/+$/, "") || "/";
  if (!PUBLIC_PATHS.has(pathname)) return null;

  const name = title?.trim() || (pathname === "/" ? SITE.title : "");
  const summary = description?.trim() || (pathname === "/" ? SITE.description : "");
  if (!name || !summary || name.length > 300 || summary.length > 2000) return null;

  const pageType = pathname === "/founder" ? "ProfilePage" : pathname === "/about" ? "AboutPage" : pathname === "/internships" ? "CollectionPage" : "WebPage";
  if (kind !== "WebPage" && kind !== pageType) return null;

  const subject = { "@id": pathname === "/founder" ? FOUNDER.id : COMPANY.id };
  const page = {
    "@type": pageType,
    "@id": `${url}#webpage`,
    url,
    name,
    description: summary,
    inLanguage: SITE.language,
    isPartOf: { "@id": SITE.id },
    publisher: { "@id": COMPANY.id },
    about: subject,
    ...(pageType === "ProfilePage" ? { mainEntity: subject } : {}),
  };

  const data = {
    "@context": "https://schema.org",
    "@graph": [...(includeEntities ? getStructuredData()["@graph"] : []), page],
  };

  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(data) }} />;
}
