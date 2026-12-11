import { PaymentGateway } from "@prisma/client";
import { db } from "@/lib/db";
import { writePaymentAudit } from "@/lib/payments/audit";
import { confirmPaidPayment } from "@/lib/payments/confirm";
import {
  NotchpayRequestError,
  getStatus,
  interpretNotchpayStatus,
  notchpayFailureReason,
} from "@/lib/payments/notchpay";

/** Open Notch Pay payments older than this are checked, then expired if still unpaid. */
export const NOTCHPAY_RECONCILE_AFTER_MS = 15 * 60 * 1000;

export async function reconcileStaleNotchpayPayments(now = new Date()) {
  const cutoff = new Date(now.getTime() - NOTCHPAY_RECONCILE_AFTER_MS);
  const rows = await db.payment.findMany({
    where: {
      gateway: PaymentGateway.NOTCHPAY,
      status: { in: ["pending", "processing"] },
      createdAt: { lt: cutoff },
    },
    orderBy: { createdAt: "asc" },
    take: 40,
  });

  let checked = 0;
  for (const payment of rows) {
    checked += 1;
    const currency = payment.currency || "XAF";
    if (!payment.gatewayReference) {
      await expireOpen(payment.id, payment.reference, payment.amount, currency, "Référence Notch Pay absente.");
      continue;
    }

    let remote;
    try {
      remote = await getStatus(payment.gatewayReference);
    } catch (error) {
      const httpStatus = error instanceof NotchpayRequestError ? error.httpStatus : undefined;
      console.error("[notchpay reconcile] lecture impossible", {
        reference: payment.reference,
        httpStatus,
      });
      continue;
    }

    const matches =
      remote.reference === payment.gatewayReference &&
      remote.amount === payment.amount &&
      remote.currency === currency;
    if (!matches) {
      console.error("[notchpay reconcile] confirmation refusée", { reference: payment.reference });
      continue;
    }

    const outcome = interpretNotchpayStatus(remote.status);
    if (outcome === "success") {
      await confirmPaidPayment(payment.id, { feeAmount: remote.feeAmount });
      continue;
    }
    if (outcome === "failed" || outcome === "expired") {
      await expireOpen(
        payment.id,
        payment.reference,
        payment.amount,
        currency,
        notchpayFailureReason(remote.status),
        outcome === "expired" ? "expired" : "failed",
      );
      continue;
    }
    await expireOpen(
      payment.id,
      payment.reference,
      payment.amount,
      currency,
      "Délai dépassé sans confirmation Notch Pay.",
    );
  }

  return { checked };
}

async function expireOpen(
  paymentId: string,
  reference: string,
  amount: number,
  currency: string,
  reason: string,
  status: "expired" | "failed" = "expired",
) {
  const claimed = await db.payment.updateMany({
    where: { id: paymentId, status: { in: ["pending", "processing"] } },
    data: { status, failureReason: reason.slice(0, 240) },
  });
  if (claimed.count !== 1) return;
  const row = await db.payment.findUnique({
    where: { id: paymentId },
    select: { orderId: true },
  });
  if (row?.orderId) {
    await db.order.updateMany({
      where: { id: row.orderId, status: { in: ["pending", "processing"] } },
      data: { status },
    });
  }
  await writePaymentAudit(db, {
    paymentId,
    reference,
    status,
    amount,
    currency,
    source: "notchpay-reconcile",
  });
}
