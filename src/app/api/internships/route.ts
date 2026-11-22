import { NextResponse } from "next/server";
import mongoose from "mongoose";
import Internship from "@/models/Internship";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type MongoCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

type InternshipRecord = Record<string, unknown> & {
  _id?: unknown;
  title?: unknown;
  name?: unknown;
  description?: unknown;
  domain?: unknown;
  assessmentDomain?: unknown;
  assessmentRequired?: unknown;
  applicationRequired?: unknown;
  planCode?: unknown;
  duration?: unknown;
  durationMonths?: unknown;
  sortOrder?: unknown;
  price?: unknown;
  priceInPaise?: unknown;
  currency?: unknown;
  stipend?: unknown;
  mode?: unknown;
  location?: unknown;
  skills?: unknown;
  technologies?: unknown;
  requirements?: unknown;
  responsibilities?: unknown;
  eligibility?: unknown;
  maxStudents?: unknown;
  enrolledStudents?: unknown;
  status?: unknown;
  isPublic?: unknown;
  isSelectable?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
};

const globalForMongoose = globalThis as typeof globalThis & {
  __internshipMongoCache?: MongoCache;
};

const mongoCache: MongoCache =
  globalForMongoose.__internshipMongoCache ??
  (globalForMongoose.__internshipMongoCache = {
    conn: null,
    promise: null,
  });

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;
const MAX_SEARCH_LENGTH = 100;
const MAX_DOMAIN_LENGTH = 120;
const MAX_MODE_LENGTH = 60;

const PLAN_CONFIG = {
  1: { code: "ONE_MONTH", duration: "1 Month", price: 499, priceInPaise: 49900, durationDays: 30 },
  3: { code: "THREE_MONTHS", duration: "3 Months", price: 999, priceInPaise: 99900, durationDays: 90 },
  6: { code: "SIX_MONTHS", duration: "6 Months", price: 1699, priceInPaise: 169900, durationDays: 180 },
} as const;

async function connectDatabase(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("MONGODB_URI is not configured.");
  }

  if (mongoose.connection.readyState === 1) {
    mongoCache.conn = mongoose;
    return mongoose;
  }

  if (mongoCache.promise) {
    return mongoCache.promise;
  }

  mongoCache.promise = mongoose
    .connect(uri, {
      dbName: process.env.MONGODB_DB_NAME || process.env.MONGODB_DATABASE || undefined,
      maxPoolSize: 10,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 15000,
      family: 4,
    })
    .then((connection) => {
      mongoCache.conn = connection;
      return connection;
    })
    .catch((error) => {
      mongoCache.promise = null;
      mongoCache.conn = null;
      throw error;
    });

  return mongoCache.promise;
}

function json(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      Expires: "0",
      Vary: "Accept-Encoding",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function cleanString(value: unknown, maxLength = 500): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toNonNegativeInteger(value: unknown): number {
  const parsed = toFiniteNumber(value);
  return parsed !== null && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function toPositiveInteger(value: string | null, fallback: number, max: number): number {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function normalizeArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((item) => {
          if (typeof item === "string") return cleanString(item, 100);
          if (typeof item === "number" || typeof item === "boolean") return String(item);
          return "";
        })
        .filter(Boolean),
    ),
  ).slice(0, 50);
}

function normalizeDurationMonths(document: InternshipRecord): number {
  const direct = toFiniteNumber(document.durationMonths);
  if (direct !== null && Number.isInteger(direct) && direct > 0 && direct <= 120) {
    return direct;
  }

  const duration = cleanString(document.duration, 80).toLowerCase();
  const match = duration.match(/\b(\d{1,3})\s*(?:month|months|mo)\b/);
  if (match) return Number(match[1]);

  const plan = normalizePlanCode(document.planCode, 0);
  if (plan === "ONE_MONTH") return 1;
  if (plan === "THREE_MONTHS") return 3;
  if (plan === "SIX_MONTHS") return 6;

  return 0;
}

function normalizePlanCode(value: unknown, durationMonths: number): string {
  const existing = cleanString(value, 50)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  const aliases: Record<string, string> = {
    "1": "ONE_MONTH",
    "1M": "ONE_MONTH",
    "1_MONTH": "ONE_MONTH",
    "ONE_MONTH": "ONE_MONTH",
    "3": "THREE_MONTHS",
    "3M": "THREE_MONTHS",
    "3_MONTH": "THREE_MONTHS",
    "3_MONTHS": "THREE_MONTHS",
    "THREE_MONTH": "THREE_MONTHS",
    "THREE_MONTHS": "THREE_MONTHS",
    "6": "SIX_MONTHS",
    "6M": "SIX_MONTHS",
    "6_MONTH": "SIX_MONTHS",
    "6_MONTHS": "SIX_MONTHS",
    "SIX_MONTH": "SIX_MONTHS",
    "SIX_MONTHS": "SIX_MONTHS",
  };

  if (existing && aliases[existing]) return aliases[existing];

  if (durationMonths === 1) return "ONE_MONTH";
  if (durationMonths === 3) return "THREE_MONTHS";
  if (durationMonths === 6) return "SIX_MONTHS";

  return existing;
}

function normalizeObjectId(value: unknown): string {
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  return value === null || value === undefined ? "" : String(value);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function validDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function toIso(value: unknown): string | null {
  const date = validDate(value);
  return date ? date.toISOString() : null;
}

function normalizeInternship(document: InternshipRecord): Record<string, unknown> {
  const id = normalizeObjectId(document._id);
  const title = cleanString(document.title, 180) || cleanString(document.name, 180) || "Internship";
  const name = cleanString(document.name, 180) || title;
  const domain =
    cleanString(document.domain, 150) ||
    cleanString(document.assessmentDomain, 150) ||
    title.replace(/\s+internship$/i, "").trim() ||
    name.replace(/\s+internship$/i, "").trim();

  const durationMonths = normalizeDurationMonths(document);
  const planCode = normalizePlanCode(document.planCode, durationMonths);
  const configuredPlan =
    durationMonths === 1
      ? PLAN_CONFIG[1]
      : durationMonths === 3
        ? PLAN_CONFIG[3]
        : durationMonths === 6
          ? PLAN_CONFIG[6]
          : null;

  const storedPrice = toFiniteNumber(document.price);
  const storedPaise = toFiniteNumber(document.priceInPaise);
  const price =
    configuredPlan?.price ??
    (storedPrice !== null && storedPrice >= 0
      ? storedPrice
      : storedPaise !== null && storedPaise >= 0
        ? storedPaise / 100
        : 0);

  const enrolledStudents = toNonNegativeInteger(document.enrolledStudents);
  const rawMaxStudents = toFiniteNumber(document.maxStudents);
  const maxStudents =
    rawMaxStudents === null || rawMaxStudents <= 0
      ? null
      : Math.floor(rawMaxStudents);
  const availableSeats =
    maxStudents === null ? null : Math.max(0, maxStudents - enrolledStudents);

  const status = cleanString(document.status, 40).toLowerCase() || "active";

  return {
    id,
    _id: id,
    title,
    name,
    description: cleanString(document.description, 5000),
    domain,
    assessmentDomain: cleanString(document.assessmentDomain, 150) || domain,
    assessmentRequired: document.assessmentRequired === true,
    applicationRequired: document.applicationRequired !== false,
    planCode,
    duration:
      cleanString(document.duration, 80) ||
      (durationMonths > 0
        ? `${durationMonths} Month${durationMonths === 1 ? "" : "s"}`
        : ""),
    durationMonths,
    durationDays: configuredPlan?.durationDays ?? null,
    sortOrder: toFiniteNumber(document.sortOrder) ?? 0,
    price,
    priceInPaise: configuredPlan?.priceInPaise ?? Math.round(price * 100),
    configuredPrice: configuredPlan?.price ?? price,
    currency: cleanString(document.currency, 8).toUpperCase() || "INR",
    stipend: cleanString(document.stipend, 180),
    mode: cleanString(document.mode, 80),
    location: cleanString(document.location, 180),
    skills: normalizeArray(document.skills),
    technologies: normalizeArray(document.technologies),
    requirements: normalizeArray(document.requirements),
    responsibilities: normalizeArray(document.responsibilities),
    eligibility: cleanString(document.eligibility, 2000),
    maxStudents,
    enrolledStudents,
    availableSeats,
    isPublic: document.isPublic !== false,
    isSelectable: document.isSelectable !== false,
    status,
    startDate: toIso(document.startDate),
    endDate: toIso(document.endDate),
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt),
  };
}

function isCurrentlyAvailable(document: InternshipRecord, now: Date): boolean {
  const status = cleanString(document.status, 40).toLowerCase();
  if (!["active", "published", "open", "live"].includes(status)) return false;
  if (document.isPublic === false || document.isSelectable === false) return false;
  if (document.applicationRequired === false) return false;

  const endDate = validDate(document.endDate);
  if (endDate && endDate.getTime() < now.getTime()) return false;

  const maxStudents = toFiniteNumber(document.maxStudents);
  const enrolledStudents = toNonNegativeInteger(document.enrolledStudents);
  if (maxStudents !== null && maxStudents > 0 && enrolledStudents >= maxStudents) return false;

  return true;
}

function buildSearchFilter(search: string): Record<string, unknown> | null {
  if (!search) return null;
  const expression = { $regex: escapeRegex(search), $options: "i" };
  return {
    $or: [
      { title: expression },
      { name: expression },
      { description: expression },
      { domain: expression },
      { assessmentDomain: expression },
      { skills: expression },
      { technologies: expression },
      { requirements: expression },
      { responsibilities: expression },
      { eligibility: expression },
    ],
  };
}

export async function GET(request: Request) {
  const startedAt = Date.now();

  try {
    await connectDatabase();

    const url = new URL(request.url);
    const search = cleanString(
      url.searchParams.get("search") ?? url.searchParams.get("q") ?? "",
      MAX_SEARCH_LENGTH,
    );
    const domain = cleanString(url.searchParams.get("domain"), MAX_DOMAIN_LENGTH);
    const mode = cleanString(url.searchParams.get("mode"), MAX_MODE_LENGTH);
    const durationRaw =
      url.searchParams.get("durationMonths") ??
      url.searchParams.get("duration") ??
      "";

    const durationMonths = durationRaw === "" ? 0 : Number(durationRaw);
    if (
      durationRaw !== "" &&
      (!Number.isSafeInteger(durationMonths) || durationMonths < 1 || durationMonths > 120)
    ) {
      return json(
        {
          success: false,
          message: "Invalid duration filter.",
          code: "INVALID_DURATION",
        },
        400,
      );
    }

    const page = toPositiveInteger(url.searchParams.get("page"), DEFAULT_PAGE, 100000);
    const limit = toPositiveInteger(url.searchParams.get("limit"), DEFAULT_LIMIT, MAX_LIMIT);
    const skip = (page - 1) * limit;
    const now = new Date();

    const conditions: Record<string, unknown>[] = [
      { status: { $regex: "^(active|published|open|live)$", $options: "i" } },
      { isPublic: { $ne: false } },
      { isSelectable: { $ne: false } },
      { applicationRequired: { $ne: false } },
      {
        $or: [
          { endDate: { $exists: false } },
          { endDate: null },
          { endDate: { $gt: now } },
        ],
      },
    ];

    const searchFilter = buildSearchFilter(search);
    if (searchFilter) conditions.push(searchFilter);

    if (domain && domain.toLowerCase() !== "all") {
      const domainExpression = {
        $regex: `^${escapeRegex(domain)}$`,
        $options: "i",
      };
      conditions.push({
        $or: [
          { domain: domainExpression },
          { assessmentDomain: domainExpression },
          { title: domainExpression },
          { name: domainExpression },
        ],
      });
    }

    if (mode && mode.toLowerCase() !== "all") {
      conditions.push({
        mode: { $regex: `^${escapeRegex(mode)}$`, $options: "i" },
      });
    }

    if (durationMonths > 0) {
      const durationLabel = `${durationMonths}\\s*Months?`;
      conditions.push({
        $or: [
          { durationMonths },
          { duration: { $regex: `^${durationLabel}$`, $options: "i" } },
        ],
      });
    }

    const filter = { $and: conditions };
    const [documents, total] = await Promise.all([
      Internship.find(filter)
        .sort({ sortOrder: 1, createdAt: -1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      Internship.countDocuments(filter).exec(),
    ]);

    const records = documents as unknown as InternshipRecord[];
    const data = records
      .filter((document) => isCurrentlyAvailable(document, now))
      .map(normalizeInternship);

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const availableDurations = Array.from(
      new Set(
        data
          .map((item) => Number(item.durationMonths ?? 0))
          .filter((months) => Number.isInteger(months) && months > 0),
      ),
    ).sort((a, b) => a - b);

    const durationPlans = [
      { months: 1, plan: PLAN_CONFIG[1] },
      { months: 3, plan: PLAN_CONFIG[3] },
      { months: 6, plan: PLAN_CONFIG[6] },
    ].map(({ months, plan }) => ({
      durationMonths: months,
      planCode: plan.code,
      duration: plan.duration,
      durationDays: plan.durationDays,
      price: plan.price,
      priceInPaise: plan.priceInPaise,
      currency: "INR",
      available: availableDurations.includes(months),
    }));

    const domains = Array.from(
      new Map(
        data
          .map((item) => {
            const value = cleanString(item.domain, 150);
            return value ? [value.toLocaleLowerCase("en-IN"), value] as const : null;
          })
          .filter((entry): entry is readonly [string, string] => entry !== null),
      ).values(),
    ).sort((a, b) => a.localeCompare(b, "en-IN"));

    return json({
      success: true,
      message: data.length > 0 ? "Internships fetched successfully." : "No active internships found.",
      data,
      internships: data,
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1 && totalPages > 0,
        returned: data.length,
        availablePrograms: total,
        availableDomains: domains,
        availableDurations,
        durationPlans,
        filters: {
          search,
          domain,
          mode,
          durationMonths: durationMonths || null,
        },
      },
      performance: {
        durationMs: Date.now() - startedAt,
      },
    });
  } catch (error) {
    console.error("[GET /api/internships]", error);

    const message = error instanceof Error ? error.message : "";
    if (message.includes("MONGODB_URI")) {
      return json(
        {
          success: false,
          message: "Database configuration is missing.",
          code: "DATABASE_CONFIGURATION_ERROR",
        },
        500,
      );
    }

    return json(
      {
        success: false,
        message: "Unable to fetch internships right now.",
        code: "INTERNSHIPS_FETCH_FAILED",
      },
      500,
    );
  }
}

export async function HEAD() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "GET, HEAD, OPTIONS",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST() {
  return json(
    {
      success: false,
      message: "POST is not allowed on the public internships endpoint. Use the admin internship API.",
      code: "METHOD_NOT_ALLOWED",
    },
    405,
  );
}

export async function PUT() {
  return json(
    {
      success: false,
      message: "PUT is not allowed on the public internships endpoint.",
      code: "METHOD_NOT_ALLOWED",
    },
    405,
  );
}

export async function PATCH() {
  return json(
    {
      success: false,
      message: "PATCH is not allowed on the public internships endpoint.",
      code: "METHOD_NOT_ALLOWED",
    },
    405,
  );
}

export async function DELETE() {
  return json(
    {
      success: false,
      message: "DELETE is not allowed on the public internships endpoint.",
      code: "METHOD_NOT_ALLOWED",
    },
    405,
  );
}
