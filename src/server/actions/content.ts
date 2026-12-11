"use server";

import { FaqStatus, Role, TestimonialStatus } from "@prisma/client";
import { revalidatePath, revalidateTag } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { recaptchaFailed, RECAPTCHA_REQUIRED_MESSAGE } from "@/lib/recaptcha";
import { LIMITS, rateLimitMessage } from "@/lib/security/limits";
import { clientIpFromHeaders, consumePair } from "@/lib/security/rate-limit";
import { sha256 } from "@/lib/crypto";
import { turnstileFailed, TURNSTILE_REQUIRED_MESSAGE } from "@/lib/security/turnstile";
import { sendEmail } from "@/lib/notify";
import { supportEmail } from "@/lib/mail";
import { fieldErrorsFromZod } from "@/lib/users";
import {
  answerFaqSchema,
  askFaqSchema,
  newsletterSchema,
  submitTestimonialSchema,
} from "@/lib/validations/content";
import { contactSchema } from "@/lib/validations/platform";

export type ContentActionState = {
  ok?: boolean;
  message?: string;
  errors?: Record<string, string[] | undefined>;
};

function honeypotBlocked(formData: FormData) {
  return Boolean(String(formData.get("website") ?? "").trim());
}

export async function askFaqQuestion(
  _prev: ContentActionState,
  formData: FormData,
): Promise<ContentActionState> {
  if (await recaptchaFailed(formData)) {
    return { message: RECAPTCHA_REQUIRED_MESSAGE };
  }
  if (honeypotBlocked(formData)) return { message: "Soumission invalide." };

  const parsed = askFaqSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    question: formData.get("question"),
  });
  if (!parsed.success) return { errors: fieldErrorsFromZod(parsed.error) };

  await db.faqItem.create({
    data: {
      name: parsed.data.name,
      email: parsed.data.email.toLowerCase(),
      question: parsed.data.question,
      status: FaqStatus.PENDING,
    },
  });

  revalidatePath("/admin/faq");
  return {
    ok: true,
    message: "Question envoyée. Nous la publierons dès qu'une réponse sera prête.",
  };
}

export async function submitTestimonial(
  _prev: ContentActionState,
  formData: FormData,
): Promise<ContentActionState> {
  if (await recaptchaFailed(formData)) {
    return { message: RECAPTCHA_REQUIRED_MESSAGE };
  }
  if (honeypotBlocked(formData)) return { message: "Soumission invalide." };

  const parsed = submitTestimonialSchema.safeParse({
    name: formData.get("name"),
    role: formData.get("role") || undefined,
    email: formData.get("email"),
    quote: formData.get("quote"),
    rating: formData.get("rating"),
  });
  if (!parsed.success) return { errors: fieldErrorsFromZod(parsed.error) };

  await db.testimonial.create({
    data: {
      name: parsed.data.name,
      role: parsed.data.role ?? "",
      email: parsed.data.email.toLowerCase(),
      quote: parsed.data.quote,
      rating: parsed.data.rating,
      status: TestimonialStatus.PENDING,
    },
  });

  const admins = await db.user.findMany({
    where: { role: Role.ADMIN, status: "ACTIVE" },
    select: { id: true },
  });
  if (admins.length > 0) {
    await db.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        channel: "in-app",
        message: `Nouvel avis à relire — ${parsed.data.name}`,
      })),
    });
  }

  const inbox = supportEmail();
  if (inbox) {
    await sendEmail({
      to: inbox,
      subject: `Avis accueil — ${parsed.data.name}`,
      replyTo: parsed.data.email,
      text: `Nom : ${parsed.data.name}\nFonction : ${parsed.data.role || "—"}\nE-mail : ${parsed.data.email}\nNote : ${parsed.data.rating}/5\n\n${parsed.data.quote}`,
    });
  }

  revalidatePath("/admin/messages");
  return {
    ok: true,
    message: "Merci. Votre avis sera publié après relecture par l'équipe PES-RH.",
  };
}

export async function publishTestimonial(id: string) {
  await requireRole([Role.ADMIN]);
  await db.testimonial.update({
    where: { id },
    data: { status: TestimonialStatus.PUBLISHED, publishedAt: new Date() },
  });
  revalidateTag("testimonials", "max");
  revalidatePath("/");
  revalidatePath("/admin/messages");
}

export async function rejectTestimonial(id: string) {
  await requireRole([Role.ADMIN]);
  await db.testimonial.update({
    where: { id },
    data: { status: TestimonialStatus.REJECTED },
  });
  revalidatePath("/admin/messages");
}

export async function subscribeNewsletter(
  _prev: ContentActionState,
  formData: FormData,
): Promise<ContentActionState> {
  if (honeypotBlocked(formData)) return { message: "Soumission invalide." };

  const parsed = newsletterSchema.safeParse({
    email: formData.get("email"),
    alerts: formData.getAll("alerts"),
  });
  if (!parsed.success) return { errors: fieldErrorsFromZod(parsed.error) };

  const email = parsed.data.email.toLowerCase();
  await db.newsletterSubscriber.upsert({
    where: { email },
    update: { alerts: parsed.data.alerts },
    create: { email, alerts: parsed.data.alerts },
  });

  revalidatePath("/admin/faq");
  return { ok: true, message: "Merci. Vous êtes abonné(e) à la newsletter PES-RH." };
}

export async function publishFaqAnswer(
  _prev: ContentActionState,
  formData: FormData,
): Promise<ContentActionState> {
  await requireRole([Role.ADMIN]);
  const id = String(formData.get("id") ?? "");
  const parsed = answerFaqSchema.safeParse({ answer: formData.get("answer") });
  if (!id) return { message: "Question introuvable." };
  if (!parsed.success) return { errors: fieldErrorsFromZod(parsed.error) };

  await db.faqItem.update({
    where: { id },
    data: {
      answer: parsed.data.answer,
      status: FaqStatus.PUBLISHED,
      answeredAt: new Date(),
    },
  });

  revalidatePath("/faq");
  revalidatePath("/admin/faq");
  return { ok: true, message: "Réponse publiée." };
}

export async function rejectFaqQuestion(id: string) {
  await requireRole([Role.ADMIN]);
  await db.faqItem.update({
    where: { id },
    data: { status: FaqStatus.REJECTED },
  });
  revalidatePath("/admin/faq");
}

export async function loadPublishedFaqs() {
  try {
    return await db.faqItem.findMany({
      where: { status: FaqStatus.PUBLISHED, answer: { not: null } },
      orderBy: [{ answeredAt: "asc" }, { createdAt: "asc" }],
      select: { id: true, question: true, answer: true },
    });
  } catch {
    return [];
  }
}

export async function submitContactMessage(
  _prev: ContentActionState,
  formData: FormData,
): Promise<ContentActionState> {
  if (honeypotBlocked(formData)) return { message: "Soumission invalide." };
  if (await turnstileFailed(formData)) {
    return { message: TURNSTILE_REQUIRED_MESSAGE };
  }

  const parsed = contactSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    phone: formData.get("phone") || undefined,
    subject: formData.get("subject") || "contact",
    message: formData.get("message"),
  });
  if (!parsed.success) return { errors: fieldErrorsFromZod(parsed.error) };

  const ip = await clientIpFromHeaders();
  const idKey = sha256(parsed.data.email.toLowerCase()).slice(0, 16);
  const limited = await consumePair(LIMITS.message, [`contact:ip:${ip}`, `contact:id:${idKey}`]);
  if (!limited.ok) return { message: rateLimitMessage(limited.retryAfterSec) };

  await db.contactMessage.create({
    data: {
      name: parsed.data.name,
      email: parsed.data.email.toLowerCase(),
      phone: parsed.data.phone,
      subject: parsed.data.subject,
      message: parsed.data.message,
    },
  });

  const admins = await db.user.findMany({
    where: { role: Role.ADMIN, status: "ACTIVE" },
    select: { id: true },
  });
  if (admins.length > 0) {
    await db.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        channel: "in-app",
        message:
          parsed.data.subject === "recruteur_pro"
            ? `Demande Recruteur Pro — ${parsed.data.name} (${parsed.data.email})`
            : `Nouveau message contact — ${parsed.data.name} (${parsed.data.email})`,
      })),
    });
  }

  const inbox = supportEmail();
  if (inbox) {
    const title =
      parsed.data.subject === "recruteur_pro"
        ? `Demande Recruteur Pro — ${parsed.data.name}`
        : `Contact PES-RH — ${parsed.data.name}`;
    await sendEmail({
      to: inbox,
      subject: title,
      replyTo: parsed.data.email,
      text: `Nom : ${parsed.data.name}\nE-mail : ${parsed.data.email}\nTéléphone : ${parsed.data.phone ?? "—"}\n\n${parsed.data.message}`,
    });
  }

  revalidatePath("/admin");
  revalidatePath("/admin/messages");
  return {
    ok: true,
    message:
      parsed.data.subject === "recruteur_pro"
        ? "Demande envoyée. Un conseiller vous recontacte pour le devis Recruteur Pro."
        : "Message envoyé. Nous vous répondrons rapidement.",
  };
}
