import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/dal";
import { canReadStoredFile } from "@/lib/security/file-access";
import { isStoredFileRef } from "@/lib/security/file-ref";
import { FILE_CONTENT_TYPE, FILE_EXTENSION, sniffBytes } from "@/lib/security/uploads";
import { readUploadBuffer } from "@/lib/storage";

const refSchema = z.string().trim().min(1).max(400);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== "ref") {
    return NextResponse.json({ error: "Fichier introuvable." }, { status: 404 });
  }
  const parsed = refSchema.safeParse(url.searchParams.get("ref"));
  if (!parsed.success || !isStoredFileRef(parsed.data)) {
    return NextResponse.json({ error: "Fichier introuvable." }, { status: 404 });
  }

  const user = await getSessionUser();
  const allowed = await canReadStoredFile(
    user ? { id: user.id, role: user.role } : null,
    parsed.data,
  );
  if (!allowed) {
    return NextResponse.json(
      { error: user ? "Accès refusé." : "Connexion requise." },
      { status: user ? 403 : 401 },
    );
  }

  let bytes: Buffer;
  try {
    bytes = await readUploadBuffer(parsed.data);
  } catch {
    return NextResponse.json({ error: "Fichier introuvable." }, { status: 404 });
  }

  const kind = sniffBytes(bytes);
  if (!kind) {
    return NextResponse.json({ error: "Fichier refusé." }, { status: 415 });
  }

  const video = (kind === "mp4" || kind === "webm") && parsed.data.includes("/courses/videos/");
  const image = kind === "jpeg" || kind === "png" || kind === "webp";
  const disposition = image || video ? "inline" : "attachment";
  const filename = `fichier${FILE_EXTENSION[kind]}`;
  const headers = new Headers({
    "Content-Type": FILE_CONTENT_TYPE[kind],
    "Content-Disposition": `${disposition}; filename="${filename}"`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });
  if (image) headers.set("Content-Security-Policy", "default-src 'none'");

  return new NextResponse(new Uint8Array(bytes), { status: 200, headers });
}
