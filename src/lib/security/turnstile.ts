import { clientIpFromHeaders } from "@/lib/security/rate-limit";

export const TURNSTILE_REQUIRED_MESSAGE =
  "Confirmez que vous n'êtes pas un robot avant d'envoyer.";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function turnstileFailed(formData: FormData) {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return process.env.NODE_ENV === "production";

  const token = String(formData.get("cf-turnstile-response") ?? "").trim();
  if (!token || token.length > 2048) return true;

  const ip = await clientIpFromHeaders();
  const body: { secret: string; response: string; remoteip?: string } = {
    secret,
    response: token,
  };
  if (ip !== "direct" && ip !== "unknown") body.remoteip = ip;

  const response = await fetch(SITEVERIFY, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) return true;
  const payload = (await response.json()) as { success?: boolean };
  return payload.success !== true;
}
