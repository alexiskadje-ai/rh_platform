import { acceptUpload } from "@/lib/security/uploads";

export const CV_MAX_BYTES = 5 * 1024 * 1024;

/** Byte check only. The filename and the Content-Type header are ignored. */
export async function assertSafeCvUpload(bytes: Buffer) {
  const accepted = await acceptUpload(bytes, "document");
  return accepted.ok ? null : accepted.message;
}
