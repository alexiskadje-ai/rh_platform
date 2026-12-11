import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { confirmPaidPayment } from "@/lib/payments/confirm";
import { writePaymentAudit } from "@/lib/payments/audit";
import {
  NotchpayRequestError,
  getStatus,
  interpretNotchpayStatus,
  notchpayFailureReason,
} from "@/lib/payments/notchpay";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * Notch Pay signs the raw body with HMAC-SHA256 and sends the hex digest in
 * `x-notch-signature`. Compared as hex bytes, the way the raw-body example does.
 * https://developer.notchpay.co/get-started/webhooks
 */
export function verifyNotchpaySignature(rawBody: string, signature: string | null) {
  const secret = process.env.NOTCHPAY_WEBHOOK_SECRET?.trim();
  const actual = signature?.trim().toLowerCase() ?? "";
  if (!secret || !/^[0-9a-f]+$/.test(actual)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  const actualBuffer = Buffer.from(actual, "hex");
  if (expectedBuffer.length !== actualBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, actualBuffer);
}

export function notchpayEventId(payload: unknown, rawBody: string) {
  const id = asRecord(payload)?.id;
  if (typeof id === "string" && id.trim()) return id.trim();
  return createHash("sha256").update(rawBody).digest("hex");
}

export function notchpayEventReference(payload: unknown) {
  const data = asRecord(asRecord(payload)?.data);
  const reference = data?.reference;
  return typeof reference === "string" && reference.trim() ? reference.trim() : null;
}

export async function processNotchpayWebhook(rawBody: string, signature: string | null) {
  if (!verifyNotchpaySignature(rawBody, signature)) {
    return { httpStatus: 401 as const };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    console.error("[notchpay webhook] payload illisible");
    return { httpStatus: 200 as const, effect: "ignored" as const };
  }

  const gatewayReference = notchpayEventReference(payload);
  if (!gatewayReference) {
    console.error("[notchpay webhook] référence absente");
    return { httpStatus: 200 as const, effect: "ignored" as const };
  }

  const { db } = await import("@/lib/db");
  const payment = await db.payment.findUnique({ where: { gatewayReference } });
  if (!payment) {
    console.error("[notchpay webhook] référence inconnue", { gatewayReference });
    return { httpStatus: 200 as const, effect: "unknown_reference" as const };
  }

  let remote;
  try {
    remote = await getStatus(gatewayReference);
  } catch (error) {
    const httpStatus = error instanceof NotchpayRequestError ? error.httpStatus : undefined;
    console.error("[notchpay webhook] lecture impossible", { httpStatus });
    return { httpStatus: 500 as const };
  }

  const amountMatches = remote.amount === payment.amount;
  const currency = payment.currency || "XAF";
  const confirmed =
    remote.reference === payment.gatewayReference &&
    amountMatches &&
    remote.currency === currency;
  if (!confirmed) {
    if (!amountMatches) {
      console.error("[notchpay webhook] montant différent", { reference: gatewayReference });
    } else {
      console.error("[notchpay webhook] confirmation refusée", { reference: gatewayReference });
    }
    return { httpStatus: 200 as const, effect: "mismatch" as const };
  }

  const outcome = interpretNotchpayStatus(remote.status);
  if (outcome === "pending") {
    return { httpStatus: 200 as const, effect: "pending" as const };
  }

  const eventId = notchpayEventId(payload, rawBody);
  const fresh = await claimWebhookEvent(db, eventId, payment.id);
  if (!fresh) {
    return { httpStatus: 200 as const, effect: "duplicate" as const };
  }

  if (outcome === "expired" || outcome === "failed") {
    const status = outcome === "expired" ? "expired" : "failed";
    await db.payment.updateMany({
      where: { id: payment.id, status: { in: ["pending", "processing"] } },
      data: {
        status,
        failureReason: notchpayFailureReason(remote.status),
      },
    });
    await writePaymentAudit(db, {
      paymentId: payment.id,
      reference: payment.reference,
      status,
      amount: payment.amount,
      currency,
      source: "notchpay-webhook",
    });
    return { httpStatus: 200 as const, effect: outcome };
  }

  try {
    await confirmPaidPayment(payment.id, { feeAmount: remote.feeAmount });
  } catch (error) {
    await db.paymentEvent.delete({ where: { eventId } }).catch(() => undefined);
    throw error;
  }
  return { httpStatus: 200 as const, effect: "paid" as const };
}

async function claimWebhookEvent(
  database: {
    paymentEvent: {
      create: (args: { data: { eventId: string; paymentId: string } }) => Promise<unknown>;
    };
  },
  eventId: string,
  paymentId: string,
) {
  if (typeof database.paymentEvent?.create !== "function") return true;
  try {
    await database.paymentEvent.create({ data: { eventId, paymentId } });
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return false;
    }
    throw error;
  }
}
