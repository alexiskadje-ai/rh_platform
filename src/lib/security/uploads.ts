import { scanUpload } from "@/lib/security/antivirus";
import { stripJpegMetadata, stripPngMetadata, stripWebpMetadata } from "@/lib/security/image-meta";

export const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 5 * 1024 * 1024;

const PDF_MAGIC = Buffer.from("%PDF");
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type FileKind = "pdf" | "docx" | "jpeg" | "png" | "webp" | "mp4" | "webm";

export const FILE_CONTENT_TYPE: Record<FileKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
};

export const FILE_EXTENSION: Record<FileKind, string> = {
  pdf: ".pdf",
  docx: ".docx",
  jpeg: ".jpg",
  png: ".png",
  webp: ".webp",
  mp4: ".mp4",
  webm: ".webm",
};

export class UploadRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRejected";
  }
}

export function sniffBytes(bytes: Buffer): FileKind | null {
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(PDF_MAGIC)) return "pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC)) return "png";
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") return "mp4";
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "webm";
  }
  if (isDocx(bytes)) return "docx";
  return null;
}

function isDocx(bytes: Buffer) {
  if (bytes.length < 4 || !bytes.subarray(0, 4).equals(ZIP_MAGIC)) return false;
  const text = bytes.toString("latin1");
  if (text.includes("vbaProject.bin") || text.includes("word/vbaData.xml")) return false;
  return text.includes("word/document.xml");
}

function pdfThreat(bytes: Buffer) {
  const head = bytes.subarray(0, Math.min(bytes.byteLength, 512 * 1024)).toString("latin1");
  return /\/JavaScript|\/JS[\s\/\[<]|\/Launch\b|\/EmbeddedFile\b/i.test(head);
}

export type AcceptedUpload = {
  ok: true;
  kind: FileKind;
  bytes: Buffer;
  contentType: string;
  extension: string;
};

export async function acceptUpload(
  bytes: Buffer,
  policy: "document" | "image" | "video",
): Promise<AcceptedUpload | { ok: false; message: string }> {
  const max =
    policy === "image" ? IMAGE_MAX_BYTES : policy === "video" ? VIDEO_MAX_BYTES : DOCUMENT_MAX_BYTES;
  if (bytes.byteLength === 0 || bytes.byteLength > max) {
    const limit = policy === "image" ? "2 Mo" : "5 Mo";
    return { ok: false, message: `Le fichier ne doit pas dépasser ${limit}.` };
  }
  const kind = sniffBytes(bytes);
  if (
    policy === "document" &&
    bytes.length >= 4 &&
    bytes.subarray(0, 4).equals(ZIP_MAGIC) &&
    /vbaProject\.bin|word\/vbaData\.xml/.test(bytes.toString("latin1"))
  ) {
    return { ok: false, message: "Les documents avec macros sont refusés." };
  }
  if (policy === "document" && kind !== "pdf" && kind !== "docx") {
    return { ok: false, message: "Seuls les fichiers PDF et DOCX sont acceptés." };
  }
  if (policy === "image" && kind !== "jpeg" && kind !== "png" && kind !== "webp") {
    return { ok: false, message: "Utilisez une image JPEG, PNG ou WebP." };
  }
  if (policy === "video" && kind !== "mp4" && kind !== "webm") {
    return { ok: false, message: "Vidéo MP4 ou WebM uniquement." };
  }
  if (!kind) return { ok: false, message: "Type de fichier refusé." };
  if (kind === "pdf" && pdfThreat(bytes)) {
    return { ok: false, message: "Le PDF contient du contenu à risque et a été refusé." };
  }
  if (policy === "document" && bytes.subarray(0, 4).equals(ZIP_MAGIC) && kind !== "docx") {
    return { ok: false, message: "Les documents avec macros sont refusés." };
  }
  let stored = bytes;
  if (kind === "jpeg" || kind === "png" || kind === "webp") {
    try {
      stored =
        kind === "jpeg"
          ? stripJpegMetadata(bytes)
          : kind === "png"
            ? stripPngMetadata(bytes)
            : stripWebpMetadata(bytes);
    } catch {
      return { ok: false, message: "Image illisible." };
    }
  }
  const rejected = await scanUpload({ bytes: stored, kind });
  if (rejected) return { ok: false, message: rejected };
  return {
    ok: true,
    kind,
    bytes: stored,
    contentType: FILE_CONTENT_TYPE[kind],
    extension: FILE_EXTENSION[kind],
  };
}

export function policyForFolder(folder: string): "document" | "image" | "video" {
  if (folder === "photos" || folder === "shop/covers") return "image";
  if (folder === "courses/videos") return "video";
  return "document";
}
