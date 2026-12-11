import { describe, expect, it } from "vitest";
import { isAllowedOrigin } from "@/lib/security/cors";
import { securityHeaders } from "@/lib/security/headers";
import { clientSafeMessage } from "@/lib/security/public-error";

describe("security headers and client errors", () => {
  it("fixe les en-têtes demandés et n'ouvre pas connect-src à tout le web", () => {
    const headers = Object.fromEntries(securityHeaders(true).map((item) => [item.key, item.value]));
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["Strict-Transport-Security"]).toContain("max-age=63072000");
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(headers["Content-Security-Policy"]).toContain("https://challenges.cloudflare.com");
    expect(headers["Content-Security-Policy"]).toContain("https://api.notchpay.co");
    expect(headers["Content-Security-Policy"]).not.toMatch(/connect-src[^;]*\shttps:[;\s]/);
    expect(headers["Content-Security-Policy"]).not.toContain("'unsafe-eval'");
  });

  it("n'autorise que pes-rh.com et l'ERP", () => {
    const env = { NODE_ENV: "production", NEXT_PUBLIC_ERP_URL: "https://erp.pes-rh.com" } as NodeJS.ProcessEnv;
    expect(isAllowedOrigin("https://pes-rh.com", env)).toBe(true);
    expect(isAllowedOrigin("https://www.pes-rh.com", env)).toBe(true);
    expect(isAllowedOrigin("https://erp.pes-rh.com", env)).toBe(true);
    expect(isAllowedOrigin("https://evil.example", env)).toBe(false);
    expect(isAllowedOrigin("*", env)).toBe(false);
  });

  it("masque une erreur SQL et conserve un message métier", () => {
    expect(
      clientSafeMessage(new Error("Invalid `prisma.user.findUnique()` invocation"), "Erreur."),
    ).toBe("Erreur.");
    expect(
      clientSafeMessage(
        new Error("Ce numéro n'est ni MTN MoMo (67) ni Orange Money (69)."),
        "Erreur.",
      ),
    ).toContain("MTN");
  });
});
