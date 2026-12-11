import { describe, expect, it } from "vitest";
import { safeInternalPath } from "@/lib/security/redirect";

describe("safeInternalPath", () => {
  it("accepte un chemin interne connu", () => {
    expect(safeInternalPath("/offres/developpeur")).toBe("/offres/developpeur");
    expect(safeInternalPath("/settings/donnees")).toBe("/settings/donnees");
    expect(safeInternalPath("/boutique/panier?ok=1")).toBe("/boutique/panier?ok=1");
  });

  it("refuse une redirection externe", () => {
    expect(safeInternalPath("https://evil.example")).toBeNull();
    expect(safeInternalPath("//evil.example")).toBeNull();
    expect(safeInternalPath("/\\evil.example")).toBeNull();
    expect(safeInternalPath("/%2f%2fevil.example")).toBeNull();
    expect(safeInternalPath("/reset-password")).toBe("/reset-password");
    expect(safeInternalPath("/inconnu")).toBeNull();
  });
});
