const OWN_ORIGINS = new Set([
  "https://pes-rh.com",
  "https://www.pes-rh.com",
  "https://erp.pes-rh.com",
]);

function originOf(value: string | undefined) {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** Exact origins. No wildcard, including when credentials are allowed. */
export function isAllowedOrigin(origin: string, env: NodeJS.ProcessEnv = process.env) {
  if (OWN_ORIGINS.has(origin)) return true;
  if (env.NODE_ENV !== "production") {
    if (origin === "http://localhost:3000" || origin === "http://127.0.0.1:3000") return true;
    if (origin === "http://localhost:3001" || origin === "http://127.0.0.1:3001") return true;
  }
  const erp = originOf(env.NEXT_PUBLIC_ERP_URL) ?? originOf(env.ERP_SSO_AUDIENCE);
  return erp === origin;
}

export function corsHeaderPairs(origin: string): [string, string][] {
  return [
    ["Access-Control-Allow-Origin", origin],
    ["Vary", "Origin"],
    ["Access-Control-Allow-Credentials", "true"],
    ["Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS"],
    ["Access-Control-Allow-Headers", "Content-Type, Authorization"],
    ["Access-Control-Max-Age", "600"],
  ];
}

export function applyCorsHeaders<T extends Response>(response: T, origin: string) {
  for (const [key, value] of corsHeaderPairs(origin)) {
    response.headers.set(key, value);
  }
  return response;
}
