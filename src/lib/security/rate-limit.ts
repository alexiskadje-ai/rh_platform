import { randomBytes } from "node:crypto";
import { getRedisConnection } from "@/jobs/queue";
import { db } from "@/lib/db";

export type RateLimitResult =
  | { ok: true }
  | { ok: false; retryAfterSec: number };

type MemoryBucket = number[];

const memory = new Map<string, MemoryBucket>();

const SLIDING_CONSUME = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryMs = window
  if oldest[2] then
    retryMs = tonumber(oldest[2]) + window - now
  end
  if retryMs < 1000 then retryMs = 1000 end
  return {0, math.ceil(retryMs / 1000)}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, 0}
`;

function trustedProxyIps() {
  return new Set(
    (process.env.TRUSTED_PROXY_IPS ?? "127.0.0.1,::1")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

/**
 * Client IP from X-Forwarded-For only when TRUST_PROXY=1.
 * The rightmost hop that is not itself a trusted proxy is the client.
 * Otherwise every caller shares the key "direct" so a spoofed header is ignored.
 */
export function clientIpFrom(headerList: { get(name: string): string | null }) {
  if (process.env.TRUST_PROXY !== "1") return "direct";
  const raw = headerList.get("x-forwarded-for");
  if (!raw) return "unknown";
  const hops = raw.split(",").map((value) => value.trim()).filter(Boolean);
  const trusted = trustedProxyIps();
  for (let index = hops.length - 1; index >= 0; index -= 1) {
    const hop = hops[index];
    if (hop && !trusted.has(hop)) return hop;
  }
  return "unknown";
}

export async function clientIpFromHeaders(): Promise<string> {
  const { headers } = await import("next/headers");
  return clientIpFrom(await headers());
}

function memoryConsume(key: string, limit: number, windowMs: number, now: number): RateLimitResult {
  const fresh = (memory.get(key) ?? []).filter((hit) => hit > now - windowMs);
  if (fresh.length >= limit) {
    const oldest = fresh[0] ?? now;
    return {
      ok: false,
      retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }
  fresh.push(now);
  memory.set(key, fresh);
  if (memory.size > 10_000) {
    for (const [bucket, hits] of memory) {
      if (hits.every((hit) => hit <= now - windowMs)) memory.delete(bucket);
    }
  }
  return { ok: true };
}

function memoryCount(key: string, windowMs: number, now: number) {
  const fresh = (memory.get(key) ?? []).filter((hit) => hit > now - windowMs);
  memory.set(key, fresh);
  return fresh.length;
}

async function redisConsume(key: string, limit: number, windowMs: number, now: number) {
  const redis = getRedisConnection();
  if (!redis) return null;
  try {
    const raw = (await redis.eval(
      SLIDING_CONSUME,
      1,
      `rl:${key}`,
      String(now),
      String(windowMs),
      String(limit),
      `${now}:${randomBytes(8).toString("hex")}`,
    )) as [number, number];
    if (Number(raw[0]) === 1) return { ok: true as const };
    return { ok: false as const, retryAfterSec: Math.max(1, Number(raw[1]) || 1) };
  } catch {
    return null;
  }
}

async function redisCount(key: string, windowMs: number, now: number) {
  const redis = getRedisConnection();
  if (!redis) return null;
  try {
    await redis.zremrangebyscore(`rl:${key}`, "-inf", now - windowMs);
    return await redis.zcard(`rl:${key}`);
  } catch {
    return null;
  }
}

async function postgresConsume(key: string, limit: number, windowMs: number, now: number): Promise<RateLimitResult> {
  const cutoff = new Date(now - windowMs);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    await tx.rateLimitHit.deleteMany({ where: { bucket: key, hitAt: { lt: cutoff } } });
    const count = await tx.rateLimitHit.count({
      where: { bucket: key, hitAt: { gte: cutoff } },
    });
    if (count >= limit) {
      const oldest = await tx.rateLimitHit.findFirst({
        where: { bucket: key, hitAt: { gte: cutoff } },
        orderBy: { hitAt: "asc" },
        select: { hitAt: true },
      });
      const retryMs = oldest ? oldest.hitAt.getTime() + windowMs - now : windowMs;
      return { ok: false as const, retryAfterSec: Math.max(1, Math.ceil(retryMs / 1000)) };
    }
    await tx.rateLimitHit.create({ data: { bucket: key } });
    return { ok: true as const };
  });
}

async function postgresCount(key: string, windowMs: number, now: number) {
  return db.rateLimitHit.count({
    where: { bucket: key, hitAt: { gte: new Date(now - windowMs) } },
  });
}

function useMemoryStore() {
  return process.env.NODE_ENV === "test" && process.env.RATE_LIMIT_FORCE_SHARED !== "1";
}

export async function consumeRateLimit(input: {
  key: string;
  limit: number;
  windowMs: number;
}): Promise<RateLimitResult> {
  const now = Date.now();
  if (!useMemoryStore()) {
    const redis = await redisConsume(input.key, input.limit, input.windowMs, now);
    if (redis) return redis;
    if (process.env.NODE_ENV !== "test") {
      return postgresConsume(input.key, input.limit, input.windowMs, now);
    }
  }
  return memoryConsume(input.key, input.limit, input.windowMs, now);
}

export async function countRateLimit(key: string, windowMs: number) {
  const now = Date.now();
  if (!useMemoryStore()) {
    const redis = await redisCount(key, windowMs, now);
    if (redis != null) return redis;
    if (process.env.NODE_ENV !== "test") return postgresCount(key, windowMs, now);
  }
  return memoryCount(key, windowMs, now);
}

export async function consumePair(
  spec: { limit: number; windowMs: number },
  keys: string[],
): Promise<RateLimitResult> {
  let blocked: RateLimitResult = { ok: true };
  for (const key of keys) {
    const result = await consumeRateLimit({ key, limit: spec.limit, windowMs: spec.windowMs });
    if (!result.ok) blocked = result;
  }
  return blocked;
}
