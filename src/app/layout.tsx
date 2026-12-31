import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import ScrollMotion from "@/components/ui/ScrollMotion";

const SITE_URL = "https://www.cncareers.me";
const SITE_NAME = "CyberNet Careers";
const COMPANY_NAME = "CyberNet Technology";
const COMPANY_URL = "https://cybernetsystems.tech";
const FOUNDER_NAME = "Ashish Bansod";
const FOUNDER_URL = "https://aashishbansod.dev";
const CONTACT_EMAIL = "cybernet.tech.india@gmail.com";
const COMPANY_ID = `${COMPANY_URL}/#organization`;
const FOUNDER_ID = `${FOUNDER_URL}/#person`;
const WEBSITE_ID = `${SITE_URL}/#website`;
const SITE_TITLE = "CyberNet Careers | CNT Internships & Career Development";
const SITE_DESCRIPTION = "CyberNet Careers is the internship platform of CyberNet Technology (CNT), founded by Ashish Bansod. Explore structured technology internships, assessments, practical projects and career development opportunities.";
const SOCIAL_IMAGE = "/og-image.png";
const GOOGLE_VERIFICATION = process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim();

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: "%s | CyberNet Careers" },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  authors: [{ name: COMPANY_NAME, url: COMPANY_URL }],
  creator: COMPANY_NAME,
  publisher: COMPANY_NAME,
  category: "education",
  classification: "Internships and Career Development",
  referrer: "strict-origin-when-cross-origin",
  formatDetection: { telephone: false },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_IN",
    siteName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [{ url: SOCIAL_IMAGE, width: 1200, height: 630, alt: "CyberNet Careers — Technology internships and career development", type: "image/png" }],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [SOCIAL_IMAGE],
  },
  icons: { icon: [{ url: "/favicon.ico", type: "image/x-icon" }] },
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: "default" },
  verification: GOOGLE_VERIFICATION ? { google: GOOGLE_VERIFICATION } : undefined,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#020617" },
  ],
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": COMPANY_ID,
      name: COMPANY_NAME,
      alternateName: ["CNT", "CyberNet Technology Systems"],
      url: COMPANY_URL,
      email: CONTACT_EMAIL,
      founder: { "@id": FOUNDER_ID },
      sameAs: ["https://www.linkedin.com/in/cybernet-solutions/", "https://www.instagram.com/cybernettechnology/"],
      description: "Technology products, software development and practical technology learning initiatives.",
    },
    {
      "@type": "Person",
      "@id": FOUNDER_ID,
      name: FOUNDER_NAME,
      url: FOUNDER_URL,
      jobTitle: "Founder and CEO",
      worksFor: { "@id": COMPANY_ID },
      sameAs: [
        "https://www.linkedin.com/in/aashishbansod/",
        "https://www.instagram.com/aashishbansod_/",
        "https://github.com/aashishbansod",
      ],
      knowsAbout: ["Software development", "Full-stack development", "Artificial intelligence", "Machine learning", "Enterprise software", "Cloud technologies", "Product engineering"],
    },
    {
      "@type": "WebSite",
      "@id": WEBSITE_ID,
      name: SITE_NAME,
      alternateName: "CNT Careers",
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      inLanguage: "en-IN",
      publisher: { "@id": COMPANY_ID },
    },
  ],
};

function safeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-IN">
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(structuredData) }} />
        <ScrollMotion />
        {children}
      </body>
    </html>
  );
}
