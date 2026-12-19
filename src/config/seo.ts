export const COMPANY = {
  name: "CyberNet Technology",
  alternateNames: ["CNT", "CyberNet Technology Systems"],
  url: "https://cybernetsystems.tech",
  id: "https://cybernetsystems.tech/#organization",
  description: "Technology products, software development and practical technology learning initiatives.",
  email: "cybernet.tech.india@gmail.com",
  foundingDate: null,
  social: {
    linkedin: "https://www.linkedin.com/in/cybernet-solutions/",
    instagram: "https://www.instagram.com/cybernettechnology/",
  },
} as const;

export const FOUNDER = {
  name: "Ashish Bansod",
  id: "https://aashishbansod.dev/#person",
  url: "https://aashishbansod.dev",
  jobTitle: "Founder and CEO",
  profession: "Software Development Engineer",
  birthDate: "2004-12-09",
  publishBirthDate: false,
  publishAge: true,
  country: "India",
  careerStartDate: null,
  description: "Founder of CyberNet Technology and software development engineer focused on modern software products, AI-powered tools and enterprise technology solutions.",
  expertise: ["Software development", "Full-stack development", "Artificial intelligence", "Machine learning", "SaaS", "Enterprise software", "Cloud technologies", "API development", "Product engineering"],
  social: {
    linkedin: "https://www.linkedin.com/in/aashishbansod/",
    instagram: "https://www.instagram.com/aashishbansod_/",
    github: "https://github.com/aashishbansod",
  },
  relatedProjects: [{ name: "AlgoCore", url: "https://www.youtube.com/@algocoreofficial" }],
} as const;

export const SITE = {
  name: "CyberNet Careers",
  alternateName: "CNT Careers",
  url: "https://www.cncareers.me",
  id: "https://www.cncareers.me/#website",
  title: "CyberNet Careers | CNT Internships & Career Development",
  description: "CyberNet Careers is the internship platform of CyberNet Technology (CNT), founded by Ashish Bansod. Explore structured technology internships, assessments, practical projects and career development opportunities.",
  language: "en-IN",
  locale: "en_IN",
  socialImage: { path: "/og-image.png", width: 1200, height: 630, alt: "CyberNet Careers — Technology internships and career development" },
  favicon: "/favicon.ico",
  publisherId: COMPANY.id,
} as const;

export const SEO_KEYWORDS = [
  "CyberNet Careers", "CyberNet Technology", "CyberNet Technology Systems", "CNT Internships", "Ashish Bansod", "CyberNet Technology Founder", "Ashish Bansod Software Engineer", "Student Internships", "Software Development Internships", "Full Stack Internships", "Technology Career Development",
] as const;

export const INTERNSHIP_PUBLIC_INFO = {
  assessment: { questions: 90, durationMinutes: 90, passingMarks: 36, totalMarks: 90 },
  selectionWindowHours: 72,
  currency: "INR",
  plans: [
    { months: 1, amount: 499 },
    { months: 3, amount: 999 },
    { months: 6, amount: 1699 },
  ],
  stages: ["Application and email verification", "Main Admin approval", "Entrance assessment", "Assigned-domain plan selection", "Verified payment", "Student Operations approval", "Dashboard activation"],
  pricingNotice: "Displayed plan prices are informational. Final eligibility and pricing are validated by the server.",
} as const;

export type FinancialYearRecord = Readonly<{
  year: number;
  currency: "INR";
  verifiedNetWorth: number | null;
  verifiedAnnualIncome: number | null;
  annualIncomeTarget: number | null;
  verifiedAsOf: string | null;
}>;

export const FINANCIAL_PROFILE: Readonly<{
  publicVisibility: boolean;
  records: readonly FinancialYearRecord[];
}> = {
  publicVisibility: false,
  records: [],
};

export const SEO_CONFIG = {
  site: SITE,
  company: COMPANY,
  founder: FOUNDER,
  keywords: SEO_KEYWORDS,
  internship: INTERNSHIP_PUBLIC_INFO,
  privateRoutePrefixes: ["/admin", "/student-admin", "/student", "/api"],
} as const;

export default SEO_CONFIG;
