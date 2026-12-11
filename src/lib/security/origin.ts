import { NextResponse } from "next/server";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function hostName(value: string) {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * State-changing /api routes must come from the same host.
 * Webhooks and Auth.js are excluded: they use a signature or their own CSRF check.
 */
export function rejectCrossSiteMutation(request: {
  method: string;
  nextUrl: { pathname: string };
  headers: Headers;
}) {
  if (!MUTATING.has(request.method)) return null;
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/webhooks/") || pathname.startsWith("/api/auth")) return null;

  const host = request.headers.get("host")?.split(":")[0]?.toLowerCase();
  const source = request.headers.get("origin") ?? request.headers.get("referer");
  const sourceHost = source ? hostName(source) : null;
  if (!host || !sourceHost || sourceHost !== host) {
    return NextResponse.json({ error: "Origine refusée." }, { status: 403 });
  }
  return null;
}
