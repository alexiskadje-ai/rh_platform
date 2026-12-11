import { PaymentProvider } from "@prisma/client";
import { db } from "@/lib/db";
import { saveBuffer } from "@/lib/storage";
import { notify } from "@/lib/notifications";
import { formatFcfa } from "@/lib/shop";
import { grantPaidOrderEntitlements } from "@/lib/entitlements";
import { renderInvoicePdf } from "@/lib/payments/invoice";
import { pushErpInvoice } from "@/lib/erp/invoice";
import { writePaymentAudit } from "@/lib/payments/audit";
import { recordAudit } from "@/lib/security/audit-log";
import { activateRecruiterPackPayment } from "@/lib/payments/recruiter-pack";
import { parseRecruiterPackReference } from "@/lib/recruiter-pack-reference";

export const PAYMENT_STATUS = {
  pending: "pending",
  paid: "paid",
  failed: "failed",
  refunded: "refunded",
} as const;

function invoiceNumber(reference: string, date = new Date()) {
  return `FAC-${date.getFullYear()}-${reference.slice(-8).toUpperCase()}`;
}

export async function confirmPaidPayment(
  paymentId: string,
  options?: { feeAmount?: number | null },
) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    include: {
      order: {
        include: {
          user: true,
          items: { include: { product: true } },
        },
      },
    },
  });
  if (!payment) return null;
  if (parseRecruiterPackReference(payment.reference)) {
    return activateRecruiterPackPayment(payment.id, options);
  }
  if (!payment.order) return null;
  if (payment.status === PAYMENT_STATUS.paid) {
    return payment;
  }

  const lateLocal = payment.status === "failed" || payment.status === "expired";

  const { order } = payment;
  const issuedAt = payment.paidAt ?? new Date();
  const number = invoiceNumber(payment.reference, issuedAt);
  const pdf = await renderInvoicePdf({
    number,
    issuedAt,
    buyerName: `${order.user.firstName} ${order.user.lastName}`,
    buyerEmail: order.user.email,
    buyerPhone: payment.phone ?? order.user.phone,
    reference: payment.reference,
    provider: payment.provider,
    items: order.items.map((item) => ({
      title: item.product.title,
      type: item.product.type,
      quantity: item.quantity,
      unitPrice: item.product.price,
    })),
    total: order.total,
  });
  const invoiceUrl = await saveBuffer(
    "invoices",
    `${number}.pdf`,
    Buffer.from(pdf),
    "application/pdf",
  );

  const updated = await db.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
      where: {
        id: payment.id,
        status: { in: ["pending", "processing", "failed", "expired"] },
      },
      data: {
        status: PAYMENT_STATUS.paid,
        invoiceUrl,
        paidAt: issuedAt,
        failureReason: null,
      },
    });
    if (claimed.count !== 1) return null;
    await tx.order.updateMany({
      where: { id: order.id, status: { not: PAYMENT_STATUS.paid } },
      data: { status: PAYMENT_STATUS.paid },
    });
    await grantPaidOrderEntitlements(
      { userId: order.userId, items: order.items },
      tx,
    );
    await writePaymentAudit(tx, {
      paymentId: payment.id,
      reference: payment.reference,
      status: PAYMENT_STATUS.paid,
      amount: payment.amount,
      currency: payment.currency || "XAF",
      source: "notchpay-verify",
    });
    return tx.payment.findUnique({ where: { id: payment.id } });
  });
  if (!updated) return payment;
  await recordAudit({
    action: "payment.status",
    entity: "Payment",
    entityId: payment.id,
    userId: order.userId,
    metadata: {
      reference: payment.reference,
      status: PAYMENT_STATUS.paid,
      amount: payment.amount,
      currency: payment.currency || "XAF",
      provider: payment.provider,
    },
  });

  if (lateLocal) {
    console.warn("[notchpay] paiement confirmé après échec local", { reference: payment.reference });
  }

  await notify(order.userId, "PAYMENT_CONFIRMED", {
    firstName: order.user.firstName,
    amountLabel: formatFcfa(order.total),
    reference: payment.reference,
    invoiceNumber: number,
  });

  await pushErpInvoice({
    number,
    platformPaymentRef: payment.reference,
    platformCompanyId: order.user.companyId,
    buyerName: `${order.user.firstName} ${order.user.lastName}`.trim(),
    buyerEmail: order.user.email,
    buyerPhone: payment.phone ?? order.user.phone,
    provider: payment.provider,
    total: order.total,
    issuedAt,
    lines: order.items.map((item) => ({
      title: item.product.title,
      quantity: item.quantity,
      unitPrice: item.product.price,
    })),
  });

  return updated;
}

export async function markPaymentFailed(paymentId: string, reason?: string) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    include: { order: true },
  });
  if (!payment || payment.status === PAYMENT_STATUS.paid) return payment;

  const failureReason = reason?.slice(0, 240) || "Paiement refusé par l'opérateur.";
  const audit = () =>
    recordAudit({
      action: "payment.status",
      entity: "Payment",
      entityId: payment.id,
      userId: payment.order?.userId ?? null,
      metadata: {
        reference: payment.reference,
        status: PAYMENT_STATUS.failed,
        amount: payment.amount,
        currency: payment.currency || "XAF",
        provider: payment.provider,
      },
    });

  if (!payment.order) {
    const updated = await db.payment.update({
      where: { id: payment.id },
      data: {
        status: PAYMENT_STATUS.failed,
        failureReason,
      },
    });
    await audit();
    return updated;
  }

  const [updated] = await db.$transaction([
    db.payment.update({
      where: { id: payment.id },
      data: {
        status: PAYMENT_STATUS.failed,
        failureReason,
      },
    }),
    db.order.update({
      where: { id: payment.order.id },
      data: { status: PAYMENT_STATUS.failed },
    }),
  ]);
  await audit();
  return updated;
}

export function newPaymentReference(provider: PaymentProvider) {
  const prefix =
    provider === PaymentProvider.MTN_MOMO
      ? "MOMO"
      : provider === PaymentProvider.ORANGE_MONEY
        ? "OM"
        : provider === PaymentProvider.CARD
          ? "CARD"
          : "VIR";
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}
