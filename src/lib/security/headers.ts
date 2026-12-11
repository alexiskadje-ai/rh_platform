/**
 * Browser policy for every Next response.
 * Server-side calls (Notch Pay, Stripe, email) are not limited by this header.
 */
export function securityHeaders(production = process.env.NODE_ENV === "production") {
  const script = [
    "'self'",
    "'unsafe-inline'",
    production ? "" : "'unsafe-eval'",
    "https://challenges.cloudflare.com",
    "https://www.google.com",
    "https://www.gstatic.com",
    "https://js.stripe.com",
  ]
    .filter(Boolean)
    .join(" ");

  const csp = [
    "default-src 'self'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://www.google.com https://www.gstatic.com https://challenges.cloudflare.com https://*.stripe.com",
    "font-src 'self' data:",
    "connect-src 'self' https://challenges.cloudflare.com https://www.google.com https://www.gstatic.com https://api.stripe.com https://r.stripe.com https://m.stripe.network https://api.notchpay.co https://pay.notchpay.co https://*.r2.cloudflarestorage.com",
    "media-src 'self' blob: https://*.r2.cloudflarestorage.com",
    "frame-src https://challenges.cloudflare.com https://www.google.com https://www.gstatic.com https://js.stripe.com https://hooks.stripe.com https://pay.notchpay.co",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    production ? "upgrade-insecure-requests" : "",
  ]
    .filter(Boolean)
    .join("; ");

  const headers = [
    { key: "Content-Security-Policy", value: csp },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(self), usb=(), interest-cohort=()",
    },
  ];
  if (production) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    });
  }
  return headers;
}
