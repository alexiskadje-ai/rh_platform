import { describe, expect, it } from "vitest";
import { safeAuditMetadata } from "@/lib/security/audit-log";

describe("safeAuditMetadata", () => {
  it("retire les secrets et les moyens de paiement", () => {
    expect(
      safeAuditMetadata({
        status: "paid",
        amount: 5000,
        password: "secret",
        phone: "+237600000000",
        token: "abc",
        reference: "MOMO-1",
      }),
    ).toEqual({ status: "paid", amount: 5000, reference: "MOMO-1" });
  });
});