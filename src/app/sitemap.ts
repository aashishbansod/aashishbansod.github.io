import type { MetadataRoute } from "next";
import { canonicalUrl, isPrivateRoute } from "@/lib/seo";

const PUBLIC_ROUTES = [
  "/",
  "/about",
  "/founder",
  "/internships",
  "/apply",
  "/certificate",
  "/contact",
  "/privacy-policy",
  "/terms-and-conditions",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const urls = new Set<string>();

  for (const path of PUBLIC_ROUTES) {
    if (isPrivateRoute(path)) continue;
    urls.add(canonicalUrl(path));
  }

  return Array.from(urls, (url) => ({ url }));
}
