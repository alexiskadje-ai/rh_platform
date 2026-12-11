# Security audit — PES-RH

Baseline review of routes, Server Actions, input, uploads, secrets, and raw SQL. Rankings are Critical, High, Medium, or Low.

## API routes

| Route | Methods | Access | Notes |
| --- | --- | --- | --- |
| `/api/auth/[...nextauth]` | Auth.js | Public (login) | Credential ticket is a single-use hashed token. |
| `/api/verify-email` | GET | Public | Consumes an email token from the query string. |
| `/api/chat` | POST | Public | Zod body, per-IP quota. No session. |
| `/api/payments/[reference]/status` | GET | Authenticated owner | Same error text for missing and foreign payments. |
| `/api/erp/sso` | GET | Authenticated recruiter, ERP-linked company | Redirects with a signed token. |
| `/api/webhooks/notchpay` | POST | Public, HMAC | `x-notch-signature` over the raw body, then a live status read before marking paid. |
| `/api/webhooks/stripe` | POST | Public, Stripe signature | Official `constructEvent`. |
| `/api/webhooks/momo` | GET, POST | Public, no signature | **High.** Anyone who knows a reference can trigger a status sync. |

## Server Actions

Public (no session): `registerCandidate`, `registerCompany`, `login`, `verifyTwoFactor`, `confirmEmail`, `confirmEmailCode`, `resendVerification`, `requestPasswordReset`, `resetPassword`, `askFaqQuestion`, `submitTestimonial`, `subscribeNewsletter`, `submitContactMessage`, `submitFreeCv`.

Authenticated candidate: profile sections, CV/photo upload, `applyToJob`, enrollments and quizzes that call `requireLearner` / `requireCandidate`.

Authenticated recruiter: job offers, application status, interviews, CV download, pack payment, ERP hire send, company invites.

Authenticated employee: attendance, leave requests, own contact.

Admin: site content, shop catalog, user role and status, recruiter pack approval, manual payment confirm, course create/update/delete, FAQ and testimonial moderation, `setCompanyErpLinked`.

`checkoutCart` and payment starters require a signed-in buyer. `confirmManualPayment` requires an admin.

## Where input enters

Forms are parsed with Zod in auth, recruitment, content, shop, and chat. A few actions still take raw strings (`updateApplicationStatus` ids, site-content ids) after an auth check and an ownership query.

## Uploads

| Entry | Who | Guard |
| --- | --- | --- |
| `saveCvFile`, `applyToJob`, `parseCvFromUpload` | Candidate | `assertSafeCvUpload` (PDF, size) |
| `savePhoto` | Candidate | Image type check in the action |
| `presignPrivateFile` / `uploadLocalFile` (`files.ts` and `employees.ts`) | Role allow-list per folder | Cover images limited to JPEG/PNG/WebP and 2 MB. Other folders do not cap size or type. |
| Local disk fallback | `public/uploads` | **High** if production ever runs without R2: files are under the public web root. |

## Secrets

Used only on the server: `AUTH_SECRET`, Notch private key and webhook secret, Stripe secret and webhook secret, S3 keys, SMTP password, ERP SSO private key, `PLATFORM_INTEGRATION_SECRET`. `NEXT_PUBLIC_*` is limited to the ERP URL and the reCAPTCHA site key. `.env.example` has empty placeholders.

## Raw SQL

All uses are Prisma tagged templates (`Prisma.sql` or `` $queryRaw` ``), not string-built SQL.

| File | Use |
| --- | --- |
| `src/lib/candidate-search-query.ts` | `ILIKE` search; the pattern is a bound parameter. |
| `src/lib/company-dashboard.ts` | Daily counts. |
| `src/lib/chatbot/knowledge.ts` | Embedding write and similarity read. |
| `src/lib/ai/embeddings.ts` | Embedding writes. |
| `src/server/actions/ai-matching.ts` | Cosine search. Callers must keep this behind recruiter or candidate checks. |

## Findings

### Critical

None found that is an unauthenticated write of passwords or payments with a verified Notch or Stripe webhook.

### High

1. **MoMo webhook is unsigned.** `GET` and `POST /api/webhooks/momo` accept a reference and call `applyMomoStatus` with no shared secret.
2. **Sessions are not revoked on password change.** Auth.js JWTs stay valid until `maxAge`. Reset deletes the one-time login ticket only. Trusted-device cookies were left in place at audit time.
3. **Reset links lasted 60 minutes** (`PASSWORD_RESET_TTL_MS`). The target is 30 minutes or less.
4. **Login lockout was one combined key** (`login:ip:account`), not a separate account limit and a separate IP limit.
5. **Local uploads are public** when S3 is off. Production boot refuses to start without R2, which limits this to misconfigured hosts.
6. **Admin 2FA is optional.** `twoFactorSecret` is not required for `Role.ADMIN`, and `disableTwoFactor` has no step-up check.

### Medium

1. Registration says “un compte existe déjà” for a known email or phone (account enumeration).
2. A correct password on a suspended account returns “ce compte a été suspendu” (confirms the password).
3. Email OTP used `Math.random` (`generateOtp`).
4. Password rules were length, one uppercase, and one digit, with no block of common passwords.
5. JWT role and status are copied at login. A role change in admin does not refresh other browsers until the token expires.
6. Presigned uploads for documents and leave files do not restrict content type or size.
7. `sha256` for tokens is HMAC with `AUTH_SECRET` (acceptable) but a plain SHA-256 of a 32-byte token would not need the server secret. Not a leak by itself.

### Low

1. Dev-only `rh_debug_email` cookie is set outside production.
2. Chat is public and can spend the Mistral quota; it is rate limited.
3. Password reset already returns the same message whether or not the email exists.
4. Notch and Stripe webhook checks use raw body plus a constant-time compare or the Stripe SDK.

## Phase 2 — applied without a migration

- Password hashes stay **bcrypt cost 12** (the allowed alternative to argon2id). No new dependency.
- Common passwords are rejected.
- Email codes use `crypto.randomInt`.
- Password-reset tokens expire in **30 minutes**, stay hashed, and stay single-use.
- Login is limited per IP (30 / 15 min) and per account identifier (8 / 15 min).
- Session cookie lifetime is **12 hours**. Production cookies use `useSecureCookies` (HttpOnly and SameSite=Lax come from Auth.js).
- Password reset and the first-login password change delete trusted-device rows.

## Session revocation

`User.sessionVersion` is an integer, default `0`. Existing rows stay at `0`. Tokens that omit the claim count as version `0`, so sessions that were already open stay valid. A password change, the recruiter temporary password, or a role change increments the column. The JWT callback compares the claim with the database and returns no session when they differ, or when the account is suspended.

Admin TOTP is still optional. Forcing it now would lock every existing admin who has not enrolled. Follow-up: require enrollment at the next admin login, with recovery codes stored hashed.
