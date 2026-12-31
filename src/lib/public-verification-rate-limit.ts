import "server-only";

import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { connectStudentDB } from "@/lib/student-db";

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 30;
const COLLECTION_NAME = "public_verification_rate_limits";

let ttlIndex: Promise<string> | null = null;

export type PublicVerificationRateLimit =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSeconds: number };

function addressKey(request: NextRequest): string {
  const raw = request.headers.get("x-real-ip") ??
    request.headers.get("x-vercel-forwarded-for") ??
    "unknown";
  const address = raw.trim().slice(0, 128) || "unknown";
  return createHash("sha256").update(`public-verification-v1:${address}`).digest("hex");
}

export async function consumePublicVerificationRequest(
  request: NextRequest,
  now = Date.now(),
): Promise<PublicVerificationRateLimit> {
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new Error("Invalid public verification clock.");
  }

  const connection = await connectStudentDB();
  if (connection.readyState !== 1 || !connection.db) {
    throw new Error("Public verification rate limit store is unavailable.");
  }

  const collection = connection.db.collection(COLLECTION_NAME);
  ttlIndex ??= Promise.all([
    collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "public_verification_rate_limits_ttl" }),
    collection.createIndex({ key: 1, windowStart: 1 }, { unique: true, name: "public_verification_rate_limits_key_window" }),
  ]).then(() => "ready");
  await ttlIndex;

  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const key = addressKey(request);
  const result = await collection.findOneAndUpdate(
    { key, windowStart },
    {
      $inc: { count: 1 },
      $setOnInsert: { key, windowStart, expiresAt: new Date(windowStart + WINDOW_MS * 3) },
    },
    { upsert: true, returnDocument: "after", projection: { count: 1 } },
  );
  const row = result && "value" in result ? result.value as { count?: unknown } | null : result as { count?: unknown } | null;
  const count = Number(row?.count);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error("Public verification rate limit response is invalid.");
  }

  if (count > MAX_REQUESTS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((windowStart + WINDOW_MS - now) / 1000)),
    };
  }

  return { allowed: true, remaining: MAX_REQUESTS_PER_WINDOW - count };
}
