import { Role, SubscriptionStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { isStoredFileRef } from "@/lib/security/file-ref";

type Viewer = { id: string; role: Role } | null;

/** True when this account may read the stored object. Product covers stay public. */
export async function canReadStoredFile(user: Viewer, fileUrl: string) {
  if (!isStoredFileRef(fileUrl)) return false;

  const cover = await db.product.findFirst({
    where: { imageUrl: fileUrl },
    select: { id: true },
  });
  if (cover) return true;
  if (!user) return false;
  if (user.role === Role.ADMIN) return true;

  const account = await db.user.findUnique({
    where: { id: user.id },
    select: { companyId: true },
  });
  const companyId = account?.companyId ?? null;
  const recruiter =
    user.role === Role.RECRUITER && companyId
      ? await db.recruiterSubscription.findUnique({
          where: { companyId },
          select: { status: true },
        })
      : null;
  const activeRecruiter = recruiter?.status === SubscriptionStatus.ACTIVE;

  const candidate = await db.candidate.findFirst({
    where: { OR: [{ cvUrl: fileUrl }, { photoUrl: fileUrl }] },
    select: { id: true, userId: true, cvUrl: true },
  });
  if (candidate?.userId === user.id) return true;
  if (candidate && companyId) {
    const applied = await db.application.findFirst({
      where: { candidateId: candidate.id, jobOffer: { companyId } },
      select: { id: true },
    });
    if (applied) return true;
    if (activeRecruiter && candidate.cvUrl === fileUrl) return true;
  }

  const certification = await db.certification.findFirst({
    where: { fileUrl },
    select: { candidate: { select: { userId: true, id: true } } },
  });
  if (certification?.candidate.userId === user.id) return true;
  if (certification && companyId) {
    const applied = await db.application.findFirst({
      where: { candidateId: certification.candidate.id, jobOffer: { companyId } },
      select: { id: true },
    });
    if (applied) return true;
  }

  const application = await db.application.findFirst({
    where: { OR: [{ cvUrl: fileUrl }, { coverLetterUrl: fileUrl }] },
    select: {
      candidate: { select: { userId: true } },
      jobOffer: { select: { companyId: true } },
    },
  });
  if (application?.candidate.userId === user.id) return true;
  if (application && companyId && application.jobOffer.companyId === companyId) return true;

  const document = await db.document.findFirst({
    where: { fileUrl },
    select: { employee: { select: { userId: true, companyId: true } } },
  });
  if (document?.employee.userId === user.id) return true;
  if (document && companyId && document.employee.companyId === companyId) return true;

  const leave = await db.leaveRequest.findFirst({
    where: { justificationUrl: fileUrl },
    select: { employee: { select: { userId: true, companyId: true } } },
  });
  if (leave?.employee.userId === user.id) return true;
  if (leave && companyId && leave.employee.companyId === companyId) return true;

  const absence = await db.absence.findFirst({
    where: { justificationUrl: fileUrl },
    select: { employee: { select: { userId: true, companyId: true } } },
  });
  if (absence?.employee.userId === user.id) return true;
  if (absence && companyId && absence.employee.companyId === companyId) return true;

  const certificate = await db.enrollment.findFirst({
    where: { certificateUrl: fileUrl, userId: user.id },
    select: { id: true },
  });
  if (certificate) return true;

  const course = await db.course.findFirst({
    where: {
      OR: [
        { documents: { has: fileUrl } },
        { videos: { has: fileUrl } },
        { modules: { string_contains: fileUrl } },
      ],
    },
    select: { id: true },
  });
  if (course) {
    const enrolled = await db.enrollment.findUnique({
      where: { courseId_userId: { courseId: course.id, userId: user.id } },
      select: { id: true },
    });
    if (enrolled) return true;
  }

  const purchase = await db.orderItem.findFirst({
    where: {
      product: { fileUrl },
      order: { userId: user.id, status: "paid" },
    },
    select: { id: true },
  });
  if (purchase) return true;

  const payment = await db.payment.findFirst({
    where: { OR: [{ invoiceUrl: fileUrl }, { receiptUrl: fileUrl }] },
    select: {
      order: { select: { userId: true } },
      recruiterSubscription: { select: { companyId: true } },
    },
  });
  if (payment?.order?.userId === user.id) return true;
  if (
    payment?.recruiterSubscription?.companyId &&
    companyId &&
    payment.recruiterSubscription.companyId === companyId
  ) {
    return true;
  }

  const career = await db.careerDocument.findFirst({
    where: { fileUrl, userId: user.id },
    select: { id: true },
  });
  return Boolean(career);
}
