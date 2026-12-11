import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/jobs/queue", () => ({
  getRedisConnection: () => null,
}));

describe("clientIpFrom", () => {
  const previousTrust = process.env.TRUST_PROXY;
  const previousIps = process.env.TRUSTED_PROXY_IPS;

  afterEach(() => {
    process.env.TRUST_PROXY = previousTrust;
    process.env.TRUSTED_PROXY_IPS = previousIps;
  });

  it("ignore X-Forwarded-For tant que le proxy n'est pas de confiance", async () => {
    delete process.env.TRUST_PROXY;
    const { clientIpFrom } = await import("@/lib/security/rate-limit");
    const headers = new Headers({ "x-forwarded-for": "1.2.3.4" });
    expect(clientIpFrom(headers)).toBe("direct");
  });

  it("prend le dernier saut qui n'est pas un proxy de confiance", async () => {
    process.env.TRUST_PROXY = "1";
    process.env.TRUSTED_PROXY_IPS = "127.0.0.1";
    const { clientIpFrom } = await import("@/lib/security/rate-limit");
    const headers = new Headers({ "x-forwarded-for": "203.0.113.8, 127.0.0.1" });
    expect(clientIpFrom(headers)).toBe("203.0.113.8");
  });
});

describe("consumeRateLimit (mémoire)", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("autorise jusqu'à la limite puis refuse", async () => {
    const { consumeRateLimit } = await import("@/lib/security/rate-limit");
    const key = `test:${Date.now()}`;
    for (let i = 0; i < 3; i += 1) {
      await expect(
        consumeRateLimit({ key, limit: 3, windowMs: 60_000 }),
      ).resolves.toEqual({ ok: true });
    }
    const blocked = await consumeRateLimit({ key, limit: 3, windowMs: 60_000 });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });
});
