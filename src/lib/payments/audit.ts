type AuditWriter = {
  paymentAudit?: {
    create?: (args: {
      data: {
        paymentId?: string;
        reference: string;
        status: string;
        amount: number;
        currency: string;
        source: string;
      };
    }) => Promise<unknown>;
  };
};

export async function writePaymentAudit(
  writer: AuditWriter,
  input: {
    paymentId?: string | null;
    reference: string;
    status: string;
    amount: number;
    currency: string;
    source: string;
  },
) {
  if (typeof writer.paymentAudit?.create !== "function") return;
  await writer.paymentAudit.create({
    data: {
      paymentId: input.paymentId ?? undefined,
      reference: input.reference,
      status: input.status,
      amount: input.amount,
      currency: input.currency,
      source: input.source,
    },
  });
}
