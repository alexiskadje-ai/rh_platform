"use server";

import { Role } from "@prisma/client";
import { requireUser } from "@/lib/dal";
import { UploadRejected } from "@/lib/security/uploads";
import { createPresignedUpload, saveUpload } from "@/lib/storage";
import { LIMITS, rateLimitMessage } from "@/lib/security/limits";
import { clientIpFromHeaders, consumePair } from "@/lib/security/rate-limit";

export type FileActionState = {
  ok?: boolean;
  message?: string;
  uploadUrl?: string;
  fileUrl?: string;
  mode?: "s3" | "local";
};

const FOLDER_ROLES: Record<string, Role[]> = {
  "employees/documents": [Role.RECRUITER, Role.EMPLOYEE],
  leaves: [Role.EMPLOYEE, Role.RECRUITER],
  absences: [Role.EMPLOYEE, Role.RECRUITER],
  "courses/videos": [Role.ADMIN],
  "courses/documents": [Role.ADMIN],
  "shop/products": [Role.ADMIN],
  "shop/covers": [Role.ADMIN],
};

const VIDEO_TYPES = new Set(["video/mp4", "video/webm"]);

function canUpload(role: Role, folder: string) {
  return FOLDER_ROLES[folder]?.includes(role) ?? false;
}

async function uploadLimited(userId: string) {
  const ip = await clientIpFromHeaders();
  const result = await consumePair(LIMITS.upload, [`upload:ip:${ip}`, `upload:user:${userId}`]);
  return result.ok ? null : rateLimitMessage(result.retryAfterSec);
}

export async function presignPrivateFile(
  _prev: FileActionState,
  formData: FormData,
): Promise<FileActionState> {
  const user = await requireUser();
  const blocked = await uploadLimited(user.id);
  if (blocked) return { message: blocked };
  const folder = String(formData.get("folder") ?? "");
  if (!canUpload(user.role, folder)) return { message: "Dossier invalide." };
  // Videos stay on a direct upload because they can exceed the server-action body limit.
  // Documents and images are checked by magic bytes in uploadLocalFile.
  if (folder !== "courses/videos") {
    return { message: "Déposez le fichier pour vérification." };
  }
  const contentType = String(formData.get("contentType") ?? "");
  if (!VIDEO_TYPES.has(contentType)) {
    return { message: "Vidéo MP4 ou WebM uniquement." };
  }
  const signed = await createPresignedUpload({ folder, filename: "video", contentType });
  return {
    ok: true,
    mode: signed.mode,
    uploadUrl: signed.uploadUrl,
    fileUrl: signed.fileUrl,
  };
}

export async function uploadLocalFile(formData: FormData): Promise<FileActionState> {
  const user = await requireUser();
  const blocked = await uploadLimited(user.id);
  if (blocked) return { message: blocked };
  const folder = String(formData.get("folder") ?? "");
  if (!canUpload(user.role, folder)) return { message: "Dossier invalide." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { message: "Fichier manquant." };
  try {
    const fileUrl = await saveUpload(folder, file);
    return { ok: true, fileUrl };
  } catch (error) {
    return { message: error instanceof UploadRejected ? error.message : "Fichier refusé." };
  }
}
