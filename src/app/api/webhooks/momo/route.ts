import { NextResponse } from "next/server";
import { z } from "zod";
import { applyMomoStatus } from "@/lib/payments/sync";

export const runtime = "nodejs";

const referenceSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{4,120}$/);

const momoBodySchema = z
  .object({
    referenceId: referenceSchema.optional(),
    externalId: referenceSchema.optional(),
    financialTransactionId: referenceSchema.optional(),
  })
  .strict();

function referenceFromRequest(request: Request, body: z.infer<typeof momoBodySchema>) {
  const headerRef = referenceSchema.safeParse(request.headers.get("x-reference-id") ?? "");
  if (headerRef.success) return headerRef.data;

  const url = new URL(request.url);
  const queryRef = referenceSchema.safeParse(
    url.searchParams.get("referenceId") ?? url.searchParams.get("externalId") ?? "",
  );
  if (queryRef.success) return queryRef.data;

  return body.referenceId ?? body.externalId ?? body.financialTransactionId ?? null;
}

export async function POST(request: Request) {
  let body: z.infer<typeof momoBodySchema> = {};
  try {
    const parsed = momoBodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ received: false }, { status: 400 });
    }
    body = parsed.data;
  } catch {
    body = {};
  }

  const referenceId = referenceFromRequest(request, body);
  if (!referenceId) {
    return NextResponse.json({ received: true, ignored: "missing_reference" }, { status: 202 });
  }

  try {
    const payment = await applyMomoStatus(referenceId);
    return NextResponse.json({
      received: true,
      status: payment?.status ?? "unknown",
    });
  } catch (error) {
    console.error("[momo webhook]", error);
    return NextResponse.json({ received: true, error: "sync_failed" }, { status: 202 });
  }
}

export async function GET(request: Request) {
  return POST(request);
}
