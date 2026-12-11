"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Prisma, RecruiterType, Role, TokenType, UserStatus } from "@prisma/client";
import { signIn, signOut } from "@/lib/auth";
import { db } from "@/lib/db";
import { FIRST_LOGIN_PATH, RECRUITER_ONBOARDING_PACK_PATH } from "@/lib/config/recruiter-packs";
import { ROLE_HOME } from "@/lib/constants";
import {
  generateToken,
  hashPassword,
  sha256,
  verifyPassword,
} from "@/lib/crypto";
import {
  sendPasswordResetEmail,
  sendRecruiterSignupNotice,
  sendVerificationEmail,
} from "@/lib/notify";
import { notify } from "@/lib/notifications";
import { consumeToken, issueToken, peekToken } from "@/lib/tokens";
import { verifyTotp } from "@/lib/two-factor";
import {
  loginSchema,
  registerCandidateSchema,
  requestPasswordResetSchema,
  resetPasswordSchema,
  setInitialPasswordSchema,
  twoFactorSchema,
  verifySmsSchema,
} from "@/lib/validations/auth";
import { parseRegisterRecruiterForm } from "@/lib/validations/recruiter-signup";
import {
  findRecruiterSignupConflict,
  RECRUITER_SIGNUP_CONFLICT_MESSAGE,
  type RecruiterSignupLookup,
} from "@/lib/recruiter-signup";
import { GUEST_CV_DUPLICATE_MESSAGE } from "@/lib/validations/free-cv";
import { LIMITS, rateLimitMessage } from "@/lib/security/limits";
import { clientIpFromHeaders, consumePair, countRateLimit } from "@/lib/security/rate-limit";
import { turnstileFailed, TURNSTILE_REQUIRED_MESSAGE } from "@/lib/security/turnstile";
import { recordAudit } from "@/lib/security/audit-log";
import { safeInternalPath } from "@/lib/security/redirect";
import { fieldErrorsFromZod, normalizeIdentifier, splitContactName } from "@/lib/users";

export type ActionState = {
  ok?: boolean;
  message?: string;
  captchaRequired?: boolean;
  errors?: Record<string, string[] | undefined>;
  debug?: {
    emailUrl?: string;
  };
};

const TWO_FACTOR_COOKIE = "rh_2fa_pending";
const TRUSTED_DEVICE_COOKIE = "rh_trusted_device";
const TWO_FACTOR_SETUP_COOKIE = "rh_2fa_setup";

function booleanFromForm(value: FormDataEntryValue | null) {
  return value === "on" || value === "true";
}

function postLoginPath(user: {
  role: Role;
  status: UserStatus;
  isVerified: boolean;
  mustChangePassword: boolean;
}) {
  if (user.mustChangePassword && user.status === UserStatus.ACTIVE) return FIRST_LOGIN_PATH;
  if (user.role === Role.CANDIDATE && !user.isVerified) return "/verify";
  if (user.role === Role.RECRUITER && user.status === UserStatus.PENDING) {
    return RECRUITER_ONBOARDING_PACK_PATH;
  }
  return ROLE_HOME[user.role];
}

function safeRedirectPath(value: FormDataEntryValue | null) {
  return safeInternalPath(value);
}

async function limitAuth(scope: string, identifier: string) {
  const ip = await clientIpFromHeaders();
  const idKey = sha256(identifier.trim().toLowerCase()).slice(0, 16);
  return consumePair(LIMITS.auth, [`${scope}:ip:${ip}`, `${scope}:id:${idKey}`]);
}

async function setDevVerificationHints(emailToken: string) {
  if (process.env.NODE_ENV === "production") return;
  const jar = await cookies();
  jar.set("rh_debug_email", emailToken, { path: "/", maxAge: 60 * 60 });
}

async function createSession(userId: string, redirectTo?: string) {
  const ticket = await issueToken(userId, TokenType.LOGIN);
  await signIn("credentials", {
    ticket,
    redirectTo: redirectTo ?? "/login",
  });
}

async function setTrustedDevice(userId: string) {
  const raw = generateToken();
  await db.trustedDevice.create({
    data: {
      userId,
      tokenHash: sha256(raw),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });
  const jar = await cookies();
  jar.set(TRUSTED_DEVICE_COOKIE, raw, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });
}

async function hasTrustedDevice(userId: string) {
  const jar = await cookies();
  const raw = jar.get(TRUSTED_DEVICE_COOKIE)?.value;
  if (!raw) return false;
  const device = await db.trustedDevice.findUnique({
    where: { tokenHash: sha256(raw) },
  });
  return Boolean(device && device.userId === userId && device.expiresAt > new Date());
}

async function setPendingTwoFactor(userId: string) {
  const exp = Date.now() + 5 * 60 * 1000;
  const payload = `${userId}.${exp}`;
  const jar = await cookies();
  jar.set(TWO_FACTOR_COOKIE, `${payload}.${sha256(payload)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 5 * 60,
  });
}

async function readPendingTwoFactor() {
  const jar = await cookies();
  const raw = jar.get(TWO_FACTOR_COOKIE)?.value;
  if (!raw) return null;
  const [userId, exp, signature] = raw.split(".");
  if (!userId || !exp || !signature) return null;
  if (sha256(`${userId}.${exp}`) !== signature) return null;
  if (Number(exp) < Date.now()) return null;
  return userId;
}

export async function registerCandidate(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (await turnstileFailed(formData)) {
    return { message: TURNSTILE_REQUIRED_MESSAGE };
  }
  const parsed = registerCandidateSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    acceptTerms: booleanFromForm(formData.get("acceptTerms")),
  });

  if (!parsed.success) {
    return { errors: fieldErrorsFromZod(parsed.error) };
  }

  const limited = await limitAuth("register", String(parsed.data.email));
  if (!limited.ok) return { message: rateLimitMessage(limited.retryAfterSec) };

  const data = parsed.data;
  const email = data.email.toLowerCase();
  const existing = await db.user.findFirst({
    where: { OR: [{ email }, { phone: data.phone }] },
  });
  if (existing) {
    return { message: "Un compte existe déjà avec cet e-mail ou ce téléphone." };
  }

  const orphanByEmail = await db.candidate.findFirst({
    where: { email, userId: null },
  });
  const orphanByPhone = await db.candidate.findFirst({
    where: { phone: data.phone, userId: null },
  });
  if (orphanByEmail && orphanByPhone && orphanByEmail.id !== orphanByPhone.id) {
    return { message: GUEST_CV_DUPLICATE_MESSAGE };
  }

  const profile = {
    email,
    phone: data.phone,
    firstName: data.firstName,
    lastName: data.lastName,
  };

  let user;
  try {
    if (orphanByEmail) {
      user = await db.user.create({
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          email,
          phone: data.phone,
          passwordHash: await hashPassword(data.password),
          role: Role.CANDIDATE,
          status: UserStatus.PENDING,
          termsAcceptedAt: new Date(),
        },
      });
      await db.candidate.update({
        where: { id: orphanByEmail.id },
        data: {
          userId: user.id,
          firstName: data.firstName,
          lastName: data.lastName,
        },
      });
    } else {
      user = await db.user.create({
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          email,
          phone: data.phone,
          passwordHash: await hashPassword(data.password),
          role: Role.CANDIDATE,
          status: UserStatus.PENDING,
          termsAcceptedAt: new Date(),
          candidate: { create: profile },
        },
      });
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { message: GUEST_CV_DUPLICATE_MESSAGE };
    }
    throw error;
  }

  await notify(user.id, "ACCOUNT_CREATED", { firstName: user.firstName });

  const emailToken = await issueToken(user.id, TokenType.EMAIL);
  await sendVerificationEmail(user.email, emailToken);
  await setDevVerificationHints(emailToken);

  await createSession(user.id, "/verify");
  return { ok: true };
}

export async function registerCompany(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (await turnstileFailed(formData)) {
    return { message: TURNSTILE_REQUIRED_MESSAGE };
  }
  const parsed = parseRegisterRecruiterForm(formData);

  if (!parsed.success) {
    return { errors: fieldErrorsFromZod(parsed.error) };
  }

  const limited = await limitAuth("register", parsed.data.email);
  if (!limited.ok) return { message: rateLimitMessage(limited.retryAfterSec) };

  const data = parsed.data;
  const lookup: RecruiterSignupLookup = {
    user: { findFirst: (args) => db.user.findFirst(args) },
    company: { findFirst: (args) => db.company.findFirst(args) },
  };
  const conflict = await findRecruiterSignupConflict(lookup, {
    email: data.email,
    phone: data.phone,
    rccm: data.recruiterType === "COMPANY" ? data.rccm : undefined,
    niu: data.recruiterType === "COMPANY" ? data.niu : undefined,
  });
  if (conflict) {
    return { message: RECRUITER_SIGNUP_CONFLICT_MESSAGE };
  }

  const { firstName, lastName } = splitContactName(data.fullName);
  const company =
    data.recruiterType === "HEADHUNTER"
      ? {
          name: data.fullName,
          type: RecruiterType.HEADHUNTER,
        }
      : {
          name: data.companyName,
          type: RecruiterType.COMPANY,
          legalForm: data.legalForm,
          rccm: data.rccm,
          niu: data.niu,
          taxpayerNumber: data.taxpayerNumber,
          employeeCountRange: data.employeeCountRange,
          annualRevenueRange: data.annualRevenueRange,
        };

  let user;
  try {
    user = await db.user.create({
      data: {
        firstName,
        lastName,
        civility: data.civility,
        email: data.email.toLowerCase(),
        phone: data.phone,
        passwordHash: await hashPassword(generateToken()),
        mustChangePassword: true,
        role: Role.RECRUITER,
        status: UserStatus.PENDING,
        termsAcceptedAt: new Date(),
        company: { create: company },
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { message: RECRUITER_SIGNUP_CONFLICT_MESSAGE };
    }
    throw error;
  }

  await sendRecruiterSignupNotice(user.email, data.phone, user.firstName);

  await createSession(user.id, RECRUITER_ONBOARDING_PACK_PATH);
  return { ok: true };
}

export async function login(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = loginSchema.safeParse({
    identifier: formData.get("identifier"),
    password: formData.get("password"),
    rememberDevice: booleanFromForm(formData.get("rememberDevice")),
  });

  if (!parsed.success) {
    return { errors: fieldErrorsFromZod(parsed.error) };
  }

  const limited = await limitAuth("login", parsed.data.identifier);
  if (!limited.ok) return { message: rateLimitMessage(limited.retryAfterSec) };

  const ip = await clientIpFromHeaders();
  const idKey = sha256(parsed.data.identifier.trim().toLowerCase()).slice(0, 16);
  const [failsIp, failsId] = await Promise.all([
    countRateLimit(`login:fail:ip:${ip}`, LIMITS.auth.windowMs),
    countRateLimit(`login:fail:id:${idKey}`, LIMITS.auth.windowMs),
  ]);
  if (Math.max(failsIp, failsId) >= LIMITS.loginCaptchaAfter && (await turnstileFailed(formData))) {
    return { captchaRequired: true, message: TURNSTILE_REQUIRED_MESSAGE };
  }

  const identifier = normalizeIdentifier(parsed.data.identifier);
  const user = await db.user.findFirst({
    where: identifier.email
      ? { email: identifier.email }
      : { phone: identifier.phone },
  });

  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    await consumePair(
      { limit: 1000, windowMs: LIMITS.auth.windowMs },
      [`login:fail:ip:${ip}`, `login:fail:id:${idKey}`],
    );
    await recordAudit({
      action: "login.failure",
      entity: "User",
      entityId: user?.id ?? null,
      userId: user?.id ?? null,
      metadata: { accountRef: idKey },
    });
    const again = Math.max(failsIp, failsId) + 1 >= LIMITS.loginCaptchaAfter;
    return {
      captchaRequired: again,
      message: "Identifiants incorrects.",
    };
  }

  if (user.status === UserStatus.SUSPENDED) {
    await recordAudit({
      action: "login.suspended",
      entity: "User",
      entityId: user.id,
      userId: user.id,
    });
    return { message: "Ce compte a été suspendu." };
  }

  const trusted = await hasTrustedDevice(user.id);
  if (user.twoFactorSecret && !trusted) {
    await setPendingTwoFactor(user.id);
    if (parsed.data.rememberDevice) {
      const jar = await cookies();
      jar.set("rh_2fa_remember", "1", {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 5 * 60,
      });
    }
    redirect("/login/2fa");
  }

  if (parsed.data.rememberDevice && user.twoFactorSecret) {
    await setTrustedDevice(user.id);
  }

  const callback = safeRedirectPath(formData.get("callbackUrl"));
  const destination =
    user.mustChangePassword && user.status === UserStatus.ACTIVE
      ? FIRST_LOGIN_PATH
      : (callback ?? postLoginPath(user));

  await recordAudit({
    action: "login.success",
    entity: "User",
    entityId: user.id,
    userId: user.id,
    metadata: { role: user.role },
  });
  await createSession(user.id, destination);
  return { ok: true };
}

export async function verifyTwoFactor(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = twoFactorSchema.safeParse({
    code: String(formData.get("code") ?? "").replace(/\D/g, ""),
    rememberDevice: booleanFromForm(formData.get("rememberDevice")),
  });
  if (!parsed.success) {
    return { errors: fieldErrorsFromZod(parsed.error) };
  }

  const userId = await readPendingTwoFactor();
  if (!userId) {
    return { message: "Session de vérification expirée. Reconnectez-vous." };
  }

  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user?.twoFactorSecret || !verifyTotp(user.twoFactorSecret, parsed.data.code)) {
    await recordAudit({
      action: "login.failure",
      entity: "User",
      entityId: userId,
      userId,
      metadata: { step: "2fa" },
    });
    return { message: "Code de vérification invalide." };
  }

  const jar = await cookies();
  jar.delete(TWO_FACTOR_COOKIE);
  const remember = parsed.data.rememberDevice || jar.get("rh_2fa_remember")?.value === "1";
  jar.delete("rh_2fa_remember");
  if (remember) {
    await setTrustedDevice(user.id);
  }

  await recordAudit({
    action: "login.success",
    entity: "User",
    entityId: user.id,
    userId: user.id,
    metadata: { role: user.role, step: "2fa" },
  });
  await createSession(user.id, postLoginPath(user));
  return { ok: true };
}

export async function resumeApprovedRecruiter() {
  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user || session.user.role !== Role.RECRUITER) {
    redirect("/login");
  }
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    include: { company: true },
  });
  if (!user || user.status !== UserStatus.ACTIVE || user.company?.status !== "ACTIVE") {
    return;
  }
  await createSession(user.id, postLoginPath(user));
}

export async function setInitialPassword(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user) redirect("/login");

  const parsed = setInitialPasswordSchema.safeParse({
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { errors: fieldErrorsFromZod(parsed.error) };

  const user = await db.user.findUnique({ where: { id: session.user.id } });
  if (!user?.mustChangePassword) {
    redirect(postLoginPath({
      role: user?.role ?? session.user.role,
      status: user?.status ?? session.user.status,
      isVerified: user?.isVerified ?? session.user.isVerified,
      mustChangePassword: false,
    }));
  }

  await db.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await hashPassword(parsed.data.password),
      mustChangePassword: false,
      sessionVersion: { increment: 1 },
    },
  });
  await db.trustedDevice.deleteMany({ where: { userId: user.id } });

  await createSession(user.id, postLoginPath({ ...user, mustChangePassword: false }));
  return { ok: true };
}

export async function confirmEmail(token: string) {
  const pendingUserId = await peekToken(token, TokenType.EMAIL);
  if (!pendingUserId) {
    return { ok: false as const, message: "Lien de vérification invalide ou expiré." };
  }

  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (session?.user && session.user.id !== pendingUserId) {
    return {
      ok: false as const,
      message: "Ce lien ne correspond pas au compte connecté. Déconnectez-vous pour l'utiliser.",
    };
  }

  const userId = await consumeToken(token, TokenType.EMAIL);
  if (!userId) {
    return { ok: false as const, message: "Lien de vérification invalide ou expiré." };
  }

  await db.user.update({
    where: { id: userId },
    data: { emailVerifiedAt: new Date() },
  });

  const activated = await maybeActivateCandidate(userId);
  if (activated?.role === Role.CANDIDATE && activated.status === UserStatus.ACTIVE) {
    await createSession(userId, ROLE_HOME.CANDIDATE);
  }
  return { ok: true as const };
}

export async function releaseVerifiedCandidate() {
  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user || session.user.isVerified) return;
  const activated = await maybeActivateCandidate(session.user.id);
  if (activated?.role === Role.CANDIDATE && activated.status === UserStatus.ACTIVE) {
    await createSession(activated.id, ROLE_HOME.CANDIDATE);
  }
}

export async function confirmEmailCode(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = verifySmsSchema.safeParse({ code: String(formData.get("code") ?? "").replace(/\D/g, "") });
  if (!parsed.success) return { errors: fieldErrorsFromZod(parsed.error) };
  const result = await confirmEmail(parsed.data.code);
  if (!result.ok) return { message: result.message };
  return { ok: true, message: "E-mail confirmé." };
}

export async function resendVerification(
  _prev: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user?.id) {
    return { message: "Connectez-vous pour renvoyer le code." };
  }
  const limited = await limitAuth("resend", session.user.id);
  if (!limited.ok) return { message: rateLimitMessage(limited.retryAfterSec) };
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, emailVerifiedAt: true, role: true },
  });
  if (!user) return { message: "Compte introuvable." };
  if (user.role === Role.RECRUITER) {
    return { ok: true, message: "Votre demande est déjà enregistrée. Aucun code n'est demandé." };
  }
  if (user.emailVerifiedAt) return { ok: true, message: "Votre e-mail est déjà confirmé." };
  const emailToken = await issueToken(session.user.id, TokenType.EMAIL);
  await sendVerificationEmail(user.email, emailToken);
  if (process.env.NODE_ENV !== "production") {
    const jar = await cookies();
    jar.set("rh_debug_email", emailToken, { path: "/", maxAge: 60 * 60 });
  }
  return { ok: true, message: "Un nouveau code a été envoyé à votre e-mail." };
}

async function maybeActivateCandidate(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) return null;
  if (user.role === Role.CANDIDATE && user.emailVerifiedAt) {
    return db.user.update({
      where: { id: userId },
      data: { isVerified: true, status: UserStatus.ACTIVE },
    });
  }
  if (user.role === Role.RECRUITER && user.emailVerifiedAt) {
    return db.user.update({
      where: { id: userId },
      data: { isVerified: true },
    });
  }
  return user;
}

export async function logout() {
  const jar = await cookies();
  jar.delete(TWO_FACTOR_COOKIE);
  await signOut({ redirectTo: "/" });
}

export async function startTwoFactorSetup(): Promise<ActionState & { qr?: string; secret?: string }> {
  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }
  const { generateTotpSecret, totpQrDataUrl } = await import("@/lib/two-factor");
  const secret = generateTotpSecret();
  const qr = await totpQrDataUrl(session.user.email ?? session.user.id, secret);
  const jar = await cookies();
  jar.set(TWO_FACTOR_SETUP_COOKIE, `${session.user.id}.${secret}.${sha256(`${session.user.id}.${secret}`)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 10 * 60,
  });
  return { ok: true, qr, secret };
}

export async function confirmTwoFactorSetup(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = twoFactorSchema.pick({ code: true }).safeParse({
    code: String(formData.get("code") ?? "").replace(/\D/g, ""),
  });
  if (!parsed.success) {
    return { errors: fieldErrorsFromZod(parsed.error) };
  }

  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const jar = await cookies();
  const raw = jar.get(TWO_FACTOR_SETUP_COOKIE)?.value;
  if (!raw) {
    return { message: "La configuration 2FA a expiré. Recommencez." };
  }
  const [userId, secret, signature] = raw.split(".");
  if (userId !== session.user.id || sha256(`${userId}.${secret}`) !== signature) {
    return { message: "Configuration 2FA invalide." };
  }
  if (!verifyTotp(secret, parsed.data.code)) {
    return { message: "Code invalide. Vérifiez l'application d'authentification." };
  }

  await db.user.update({
    where: { id: session.user.id },
    data: { twoFactorSecret: secret },
  });
  jar.delete(TWO_FACTOR_SETUP_COOKIE);
  return { ok: true, message: "L'authentification à deux facteurs est activée." };
}

export async function disableTwoFactor(): Promise<ActionState> {
  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }
  await db.user.update({
    where: { id: session.user.id },
    data: { twoFactorSecret: null },
  });
  return { ok: true, message: "Le 2FA a été désactivé." };
}

export async function requestPasswordReset(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (await turnstileFailed(formData)) {
    return { message: TURNSTILE_REQUIRED_MESSAGE };
  }
  const parsed = requestPasswordResetSchema.safeParse({
    email: formData.get("email"),
  });
  if (!parsed.success) {
    return { errors: fieldErrorsFromZod(parsed.error) };
  }

  const limited = await limitAuth("reset", parsed.data.email);
  if (!limited.ok) return { message: rateLimitMessage(limited.retryAfterSec) };

  const email = parsed.data.email.toLowerCase();
  const user = await db.user.findUnique({ where: { email } });
  if (user) {
    const token = await issueToken(user.id, TokenType.PASSWORD_RESET);
    await sendPasswordResetEmail(user.email, token);
  }

  return {
    ok: true,
    message:
      "Si un compte existe pour cette adresse, un lien de réinitialisation vient d'être envoyé.",
  };
}

export async function resetPassword(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = resetPasswordSchema.safeParse({
    token: formData.get("token"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) {
    return { errors: fieldErrorsFromZod(parsed.error) };
  }

  const userId = await consumeToken(parsed.data.token, TokenType.PASSWORD_RESET);
  if (!userId) {
    return { message: "Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau." };
  }

  await db.user.update({
    where: { id: userId },
    data: {
      passwordHash: await hashPassword(parsed.data.password),
      sessionVersion: { increment: 1 },
    },
  });
  await db.verificationToken.deleteMany({
    where: { userId, type: TokenType.LOGIN },
  });
  await db.trustedDevice.deleteMany({ where: { userId } });

  return { ok: true, message: "Mot de passe mis à jour. Vous pouvez vous connecter." };
}
