/** All abuse limits. Change them here only. */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const LIMITS = {
  auth: { limit: 5, windowMs: 15 * MINUTE },
  payment: { limit: 5, windowMs: 10 * MINUTE },
  message: { limit: 20, windowMs: HOUR },
  upload: { limit: 10, windowMs: HOUR },
  chatMinute: { limit: 15, windowMs: MINUTE },
  chatDay: { limit: 100, windowMs: 24 * HOUR },
  api: { limit: 100, windowMs: MINUTE },
  loginCaptchaAfter: 3,
  maxPageSize: 50,
  maxJsonBodyBytes: 64 * 1024,
  maxWebhookBodyBytes: 256 * 1024,
  maxActionBodyBytes: 6 * 1024 * 1024,
} as const;

export function clampPageSize(value: unknown, fallback = LIMITS.maxPageSize) {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), LIMITS.maxPageSize);
}

export function rateLimitMessage(retryAfterSec: number) {
  return `Trop de tentatives. Réessayez dans ${retryAfterSec} seconde(s).`;
}
