import { describe, expect, it } from "vitest";
import { stripJpegMetadata } from "@/lib/security/image-meta";
import { fileDownloadPath, isStoredFileRef } from "@/lib/security/file-ref";
import { acceptUpload, sniffBytes } from "@/lib/security/uploads";
import { buildObjectKey } from "@/lib/storage";

describe("upload bytes", () => {
  it("reconnaît un PDF par son en-tête et ignore le nom", async () => {
    const bytes = Buffer.from("%PDF-1.7\n1 0 obj\nendobj\n%%EOF");
    expect(sniffBytes(bytes)).toBe("pdf");
    const accepted = await acceptUpload(bytes, "document");
    expect(accepted.ok).toBe(true);
  });

  it("accepte un DOCX et refuse une macro", async () => {
    const docx = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("word/document.xml"),
    ]);
    expect(sniffBytes(docx)).toBe("docx");
    const macro = Buffer.concat([docx, Buffer.from("vbaProject.bin")]);
    const rejected = await acceptUpload(macro, "document");
    expect(rejected.ok).toBe(false);
  });

  it("refuse un exécutable présenté comme PDF", async () => {
    const bytes = Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.from("not a pdf")]);
    const rejected = await acceptUpload(bytes, "document");
    expect(rejected.ok).toBe(false);
  });

  it("retire l'EXIF d'un JPEG", () => {
    const exif = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x58, 0x49, 0x46, 0x00, 0x00]),
      Buffer.from([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]),
    ]);
    const clean = stripJpegMetadata(exif);
    expect(clean.includes(Buffer.from("EXIF"))).toBe(false);
    expect(clean.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true);
  });

  it("nomme le fichier au hasard, sans le nom d'origine", () => {
    const key = buildObjectKey("cv", ".pdf");
    expect(key.startsWith("cv/")).toBe(true);
    expect(key.endsWith(".pdf")).toBe(true);
    expect(key.includes("curriculum")).toBe(false);
  });

  it("n'accepte qu'une référence interne", () => {
    expect(isStoredFileRef("private://cv/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf")).toBe(true);
    expect(isStoredFileRef("https://evil.example/cv.pdf")).toBe(false);
    expect(isStoredFileRef("private://../etc/passwd")).toBe(false);
    expect(fileDownloadPath("private://cv/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf")).toContain(
      "/api/files?ref=",
    );
  });
});
