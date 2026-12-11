import { LIMITS } from "@/lib/security/limits";
import { clientIpFrom, consumePair } from "@/lib/security/rate-limit";

export function clientKeyFromRequest(request: Request) {
  return clientIpFrom(request.headers);
}

/** Minute cap and daily cap, per IP and per user when the session is known. */
export async function consumeChatQuota(ip: string, userId?: string | null) {
  const who = userId ? [ip, userId] : [ip];
  const minute = await consumePair(
    LIMITS.chatMinute,
    who.map((part) => `chat:min:${part}`),
  );
  if (!minute.ok) return { ok: false as const, retryAfter: minute.retryAfterSec };
  const day = await consumePair(
    LIMITS.chatDay,
    who.map((part) => `chat:day:${part}`),
  );
  if (!day.ok) return { ok: false as const, retryAfter: day.retryAfterSec };
  return { ok: true as const };
}
