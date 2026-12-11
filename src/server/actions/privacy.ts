"use server";

import { randomBytes } from "node:crypto";
import { Prisma, UserStatus } from "@prisma/client";
import { signOut } from "@/lib/auth";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { requireUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/security/audit-log";

export type PrivacyState = { message?: string };

export async function loadPersonalData(userId: string) {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      phone: true,
      firstName: true,
      lastName: true,
      role: true,
      status: true,
      createdAt: true,
      candidate: {
        select: {
          headline: true,
          professionalTitle: true,
          bio: true,
          skills: true,
          city: true,
          region: true,
          availability: true,
          educations: { select: { degree: true, institution: true, year: true } },
          experiences: {
            select: { title: true, company: true, startDate: true, endDate: true },
          },
          certifications: { select: { name: true, issuer: true, year: true } },
          applications: {
            select: {
              status: true,
              createdAt: true,
              jobOffer: { select: { title: true } },
            },
          },
        },
      },
      employee: {
        select: {
          position: true,
          department: true,
          address: true,
          birthDate: true,
          emergencyName: true,
          emergencyPhone: true,
          hireDate: true,
        },
      },
      orders: {
        select: {
          total: true,
          status: true,
          createdAt: true,
          payment: {
            select: {
              reference: true,
              amount: true,
              currency: true,
              status: true,
              provider: true,
              createdAt: true,
            },
          },
        },
      },
      enrollments: {
        select: {
          progress: true,
          quizScore: true,
          enrolledAt: true,
          course: { select: { title: true } },
        },
      },
    },
  });
}

export async function deleteOwnAccount(
  _prev: PrivacyState,
  formData: FormData,
): Promise<PrivacyState> {
  const sessionUser = await requireUser();
  if (sessionUser.role === "ADMIN") {
    return { message: "Un administrateur ne peut pas supprimer son compte depuis cet écran." };
  }
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (confirm !== "SUPPRIMER") {
    return { message: "Saisissez SUPPRIMER pour confirmer." };
  }
  const user = await db.user.findUnique({
    where: { id: sessionUser.id },
    select: { id: true, passwordHash: true, candidate: { select: { id: true } } },
  });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return { message: "Mot de passe incorrect." };
  }

  const erasedEmail = `deleted.${user.id}@supprime.invalid`;
  const erasedPhone = `x${user.id}`;
  const passwordHash = await hashPassword(randomBytes(32).toString("hex"));

  await db.$transaction(async (tx) => {
    await tx.verificationToken.deleteMany({ where: { userId: user.id } });
    await tx.trustedDevice.deleteMany({ where: { userId: user.id } });
    await tx.notification.deleteMany({ where: { userId: user.id } });
    await tx.careerDocument.deleteMany({ where: { userId: user.id } });
    await tx.aiCallLog.deleteMany({ where: { userId: user.id } });
    await tx.message.updateMany({
      where: { senderId: user.id },
      data: { content: "[message supprimé]" },
    });
    await tx.payment.updateMany({
      where: { order: { userId: user.id } },
      data: { phone: null, customerWalletPhone: null },
    });
    if (user.candidate) {
      await tx.education.deleteMany({ where: { candidateId: user.candidate.id } });
      await tx.experience.deleteMany({ where: { candidateId: user.candidate.id } });
      await tx.certification.deleteMany({ where: { candidateId: user.candidate.id } });
      await tx.candidate.update({
        where: { id: user.candidate.id },
        data: {
          email: erasedEmail,
          phone: erasedPhone,
          firstName: "Supprimé",
          lastName: "Supprimé",
          photoUrl: null,
          headline: null,
          professionalTitle: null,
          bio: null,
          cvUrl: null,
          skills: [],
          yearsOfExperience: null,
          lastHiredAt: null,
          maritalStatus: null,
          age: null,
          gender: null,
          availability: null,
          availableFrom: null,
          city: null,
          region: null,
          desiredContractTypes: [],
          parsedCvRaw: Prisma.DbNull,
          embeddingInputHash: null,
        },
      });
      await tx.$executeRaw`UPDATE "Candidate" SET "cvEmbedding" = NULL WHERE id = ${user.candidate.id}`;
    }
    await tx.employee.updateMany({
      where: { userId: user.id },
      data: { address: null, birthDate: null, emergencyName: null, emergencyPhone: null },
    });
    await tx.user.update({
      where: { id: user.id },
      data: {
        email: erasedEmail,
        phone: null,
        firstName: "Compte",
        lastName: "supprimé",
        passwordHash,
        twoFactorSecret: null,
        status: UserStatus.SUSPENDED,
        mustChangePassword: false,
        sessionVersion: { increment: 1 },
      },
    });
  });

  await recordAudit({
    action: "data.delete",
    entity: "User",
    entityId: user.id,
    userId: user.id,
    metadata: { outcome: "anonymized" },
  });
  await signOut({ redirectTo: "/" });
  return { message: "Compte supprimé." };
}
