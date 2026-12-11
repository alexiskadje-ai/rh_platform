import { db } from "@/lib/db";

const BLOCKED_KEY = /password|secret|token|hash|phone|cvv|pan|card|wallet|otp|code/i;

/** Keep an audit detail only when it cannot be a secret or a payment instrument. */
export function safeAuditMetadata(input?: Record<string, unknown>) {
  if (!input) return undefined;
  const metadata: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(input)) {
    if (BLOCKED_KEY.test(key)) continue;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed || trimmed.length > 160) continue;
      metadata[key] = trimmed;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      metadata[key] = value;
    } else if (typeof value === "boolean" || value === null) {
      metadata[key] = value;
    }
  }
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

export async function recordAudit(input: {
  action: string;
  entity: string;
  entityId?: string | null;
  userId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.activityLog.create({
      data: {
        action: input.action.slice(0, 80),
        entity: input.entity.slice(0, 80),
        entityId: input.entityId ?? null,
        userId: input.userId ?? null,
        metadata: safeAuditMetadata(input.metadata),
      },
    });
  } catch (error) {
    console.error("[audit] écriture impossible", error instanceof Error ? error.name : "Error");
  }
}
