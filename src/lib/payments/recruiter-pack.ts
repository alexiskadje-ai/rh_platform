import { Prisma, Role, SubscriptionStatus, type Payment, type PaymentProvider } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  BILLING_CYCLE_LABELS,
  RECRUITER_ONBOARDING_CONFIRM_PATH,
  RECRUITER_ONBOARDING_PACK_PATH,
  RECRUITER_PACK_LABELS,
  recruiterPackPath,
  commitmentEndsAt,
} from "@/lib/config/recruiter-packs";
import { db } from "@/lib/db";
import { notify } from "@/lib/notifications";
import { pushErpInvoice } from "@/lib/erp/invoice";
import { renderInvoicePdf } from "@/lib/payments/invoice";
import { parseRecruiterPackReference } from "@/lib/recruiter-pack-reference";
import { saveBuffer } from "@/lib/storage";
import { writePaymentAudit } from "@/lib/payments/audit";
import { recordAudit } from "@/lib/security/audit-log";
import { formatFcfa } from "@/lib/shop";

function isUniqueConstraint(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Appelé quand le webhook marque le paiement comme réussi.
 * priceAtSignup reprend le montant déjà encaissé, pas un nouveau calcul de grille.
 * Aucune souscription n'est créée si ce paiement n'est pas passé à "paid".
 */
export async function activateRecruiterPackPayment(
  paymentId: string,
  options?: { feeAmount?: number | null },
) {
  const payment = await db.payment.findUnique({ where: { id: paymentId } });
  if (!payment) return null;
  const pack = parseRecruiterPackReference(payment.reference);
  if (!pack) return null;

  const paidAt = payment.paidAt ?? new Date();
  const lateLocal = payment.status === "failed" || payment.status === "expired";
  let created = false;
  try {
    created = await db.$transaction(async (tx) => {
      const claimed = await tx.payment.updateMany({
        where: {
          id: payment.id,
          status: { in: ["pending", "processing", "failed", "expired"] },
        },
        data: {
          status: "paid",
          paidAt,
          failureReason: null,
          ...(options && "feeAmount" in options ? { feeAmount: options.feeAmount } : {}),
        },
      });
      if (claimed.count !== 1) return false;
      await tx.recruiterSubscription.create({
        data: {
          companyId: pack.companyId,
          tier: pack.tier,
          billingCycle: pack.cycle,
          priceAtSignup: payment.amount,
          status: SubscriptionStatus.PENDING_REVIEW,
          commitmentEndsAt: commitmentEndsAt(paidAt, pack.cycle),
          paymentId: payment.id,
        },
      });
      await writePaymentAudit(tx, {
        paymentId: payment.id,
        reference: payment.reference,
        status: "paid",
        amount: payment.amount,
        currency: payment.currency || "XAF",
        source: "notchpay-verify",
      });
      return true;
    });
  } catch (error) {
    if (!isUniqueConstraint(error)) throw error;
  }

  if (created && lateLocal) {
    console.warn("[notchpay] paiement confirmé après échec local", { reference: payment.reference });
  }

  if (created) {
    await recordAudit({
      action: "payment.status",
      entity: "Payment",
      entityId: payment.id,
      metadata: {
        reference: payment.reference,
        status: "paid",
        amount: payment.amount,
        currency: payment.currency || "XAF",
        provider: payment.provider,
      },
    });
    await recordAudit({
      action: "subscription.change",
      entity: "RecruiterSubscription",
      entityId: pack.companyId,
      metadata: { status: "PENDING_REVIEW", tier: pack.tier, cycle: pack.cycle },
    });
    const owner = await db.user.findFirst({
      where: { companyId: pack.companyId, role: Role.RECRUITER },
      include: { company: true },
    });
    if (owner?.company) {
      await notify(owner.id, "RECRUITER_PACK_SUBMITTED", {
        firstName: owner.firstName,
        companyName: owner.company.name,
        packLabel: RECRUITER_PACK_LABELS[pack.tier],
        cycleLabel: BILLING_CYCLE_LABELS[pack.cycle],
        amountLabel: formatFcfa(payment.amount),
      });
    }
  }

  revalidatePath(RECRUITER_ONBOARDING_PACK_PATH);
  revalidatePath(recruiterPackPath(pack.tier));
  revalidatePath(RECRUITER_ONBOARDING_CONFIRM_PATH);
  return db.payment.findUnique({ where: { id: payment.id } });
}

export async function issueRecruiterPackInvoice(input: {
  payment: Pick<Payment, "id" | "reference" | "amount" | "phone" | "provider" | "paidAt" | "invoiceUrl">;
  buyerName: string;
  buyerEmail: string;
  packLabel: string;
  cycleLabel: string;
}) {
  if (input.payment.invoiceUrl) {
    return { invoiceUrl: input.payment.invoiceUrl, invoiceNumber: invoiceNumber(input.payment.reference) };
  }
  const issuedAt = input.payment.paidAt ?? new Date();
  const number = invoiceNumber(input.payment.reference, issuedAt);
  const pdf = await renderInvoicePdf({
    number,
    issuedAt,
    buyerName: input.buyerName,
    buyerEmail: input.buyerEmail,
    buyerPhone: input.payment.phone,
    reference: input.payment.reference,
    provider: input.payment.provider as PaymentProvider,
    items: [
      {
        title: `${input.packLabel} — ${input.cycleLabel}`,
        type: "Pack recruteur",
        quantity: 1,
        unitPrice: input.payment.amount,
      },
    ],
    total: input.payment.amount,
  });
  const invoiceUrl = await saveBuffer(
    "invoices",
    `${number}.pdf`,
    Buffer.from(pdf),
    "application/pdf",
  );
  await db.payment.update({
    where: { id: input.payment.id },
    data: { invoiceUrl },
  });
  const pack = parseRecruiterPackReference(input.payment.reference);
  await pushErpInvoice({
    number,
    platformPaymentRef: input.payment.reference,
    platformCompanyId: pack?.companyId ?? null,
    buyerName: input.buyerName,
    buyerEmail: input.buyerEmail,
    buyerPhone: input.payment.phone,
    provider: input.payment.provider,
    total: input.payment.amount,
    issuedAt,
    lines: [
      {
        title: `${input.packLabel} — ${input.cycleLabel}`,
        quantity: 1,
        unitPrice: input.payment.amount,
      },
    ],
  });
  return { invoiceUrl, invoiceNumber: number };
}

function invoiceNumber(reference: string, date = new Date()) {
  return `FAC-${date.getFullYear()}-${reference.slice(-8).toUpperCase()}`;
}
