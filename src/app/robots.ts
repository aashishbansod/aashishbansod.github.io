import type { MetadataRoute } from "next";
import { SEO_CONFIG } from "@/config/seo";
import { canonicalUrl } from "@/lib/seo";

const RESTRICTED_PREFIXES = [
  ...SEO_CONFIG.privateRoutePrefixes,
  "/login",
  "/payment",
] as const;

export default function robots(): MetadataRoute.Robots {
  const disallow = Array.from(
    new Set(
      RESTRICTED_PREFIXES.flatMap((prefix) => [
        `${prefix}$`,
        `${prefix}?`,
        `${prefix}/`,
      ]),
    ),
  );

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow,
    },
    sitemap: canonicalUrl("/sitemap.xml"),
  };
}
