import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || secret.length < 16 || !header || header.length > 4096) return false;
  return timingSafeEqual(
    createHash("sha256").update(header).digest(),
    createHash("sha256").update(`Bearer ${secret}`).digest()
  );
}

export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  const allowed = authorized(request);
  return NextResponse.json(
    allowed
      ? { success: true, code: "AUTOMATIC_EVALUATION_DISABLED", mode: "manual-review", processed: 0, requestId }
      : { success: false, code: "UNAUTHORIZED", requestId },
    {
      status: allowed ? 200 : 401,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Request-Id": requestId
      }
    }
  );
}
