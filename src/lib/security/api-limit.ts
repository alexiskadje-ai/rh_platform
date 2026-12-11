import { NextResponse } from "next/server";
import { LIMITS } from "@/lib/security/limits";
import { clientIpFrom, consumeRateLimit } from "@/lib/security/rate-limit";

export async function rejectIfApiLimited(request: { headers: Headers }) {
  const result = await consumeRateLimit({
    key: `api:ip:${clientIpFrom(request.headers)}`,
    limit: LIMITS.api.limit,
    windowMs: LIMITS.api.windowMs,
  });
  if (result.ok) return null;
  return NextResponse.json(
    { error: "Trop de requêtes." },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSec) } },
  );
}
