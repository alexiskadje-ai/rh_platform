const ALLOWED_PREFIXES = [
  "/login",
  "/register",
  "/reset-password",
  "/verify",
  "/offres",
  "/formations",
  "/boutique",
  "/faq",
  "/contact",
  "/a-propos",
  "/services",
  "/candidat",
  "/inscription",
  "/candidate",
  "/company",
  "/employee",
  "/admin",
  "/learn",
  "/pending-approval",
  "/premiere-connexion",
  "/cgu",
  "/settings",
];

/** Internal path only. Rejects protocol-relative and off-site return URLs. */
export function safeInternalPath(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) return null;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) return null;
  if (trimmed.includes("://") || trimmed.includes("@")) return null;
  if (/%2f/i.test(trimmed) || /[\s\u0000]/.test(trimmed)) return null;

  const path = trimmed.split("?")[0]?.split("#")[0] ?? "";
  if (path === "/") return trimmed;
  const allowed = ALLOWED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
  return allowed ? trimmed : null;
}
