"use server";

import { PDFParse } from "pdf-parse";
import { AiCallKind, ContractType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireCandidate } from "@/lib/dal";
import { db } from "@/lib/db";
import { logAiCall } from "@/lib/ai/logs";
import {
  getMistral,
  isMistralRateLimitError,
  MISTRAL_PARSE_MODEL,
  mistralContentToText,
  parseMistralJsonObject,
} from "@/lib/ai/mistral";
import { consumeAiQuota } from "@/lib/ai/rate-limit";
import { refreshCandidateEmbedding } from "@/lib/ai/embeddings";
import { readUploadBuffer, saveBuffer } from "@/lib/storage";
import { assertSafeCvUpload } from "@/lib/upload-guard";
import { LIMITS, rateLimitMessage } from "@/lib/security/limits";
import { clientIpFromHeaders, consumePair } from "@/lib/security/rate-limit";
import { parsedCvSchema, type ParsedCv } from "@/lib/validations/cv-parse";

export type ParseCvState = {
  ok?: boolean;
  message?: string;
  cvUrl?: string;
  data?: ParsedCv;
};

export async function parseCv(fileUrl: string): Promise<ParseCvState> {
  const { user } = await requireCandidate();
  const owned = await db.candidate.findUnique({
    where: { userId: user.id },
    select: { cvUrl: true },
  });
  if (!owned?.cvUrl || fileUrl !== owned.cvUrl) {
    return { message: "CV introuvable." };
  }

  const client = getMistral();
  if (!client) {
    return { message: "La clé MISTRAL_API_KEY n'est pas configurée." };
  }

  try {
    const buffer = await readUploadBuffer(fileUrl);
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    let extractedText = "";
    try {
      const extracted = await parser.getText();
      extractedText = extracted.text;
    } finally {
      await parser.destroy();
    }
    const text = extractedText.replace(/\s+/g, " ").trim().slice(0, 12000);
    if (text.length < 40) {
      return { message: "Impossible d'extraire un texte exploitable de ce PDF." };
    }

    const quota = await consumeAiQuota(user.id, "PARSE_CV");
    if (!quota.ok) return { message: quota.message };

    const completion = await client.chat.complete({
      model: MISTRAL_PARSE_MODEL,
      temperature: 0,
      responseFormat: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Tu extraits un profil candidat RH camerounais. Réponds uniquement avec un objet JSON contenant headline, bio, skills, city, region, availability (IMMEDIATE|NOTICE|DATE ou null), availableFrom (YYYY-MM-DD ou null), desiredContractTypes (CDI|CDD|STAGE|PRESTATION), experiences [{title, company, startDate, endDate}], educations [{degree, institution, year}]. Dates au format YYYY-MM-DD. Si une information manque, utilise null ou une liste vide. N'invente pas d'employeur ni de diplôme.",
        },
        { role: "user", content: text },
      ],
    });

    const raw = mistralContentToText(completion.choices[0]?.message?.content);
    if (!raw) {
      throw new Error("Réponse IA vide.");
    }
    const parsed = parsedCvSchema.safeParse(parseMistralJsonObject(raw));
    if (!parsed.success) {
      throw new Error("Schéma CV invalide.");
    }

    await logAiCall({ userId: user.id, kind: AiCallKind.PARSE_CV, ok: true });
    return { ok: true, data: parsed.data, cvUrl: fileUrl };
  } catch (error) {
    console.error("[ai] parsing CV", error);
    await logAiCall({
      userId: user.id,
      kind: AiCallKind.PARSE_CV,
      ok: false,
      message: "Parsing impossible.",
    });
    if (isMistralRateLimitError(error)) {
      return {
        message:
          "Le service IA est temporairement saturé. Réessayez dans quelques minutes, ou saisissez le profil manuellement.",
      };
    }
    return { message: "Le parsing IA a échoué. Vous pouvez saisir le profil manuellement." };
  }
}

export async function parseCvFromUpload(
  _prev: ParseCvState,
  formData: FormData,
): Promise<ParseCvState> {
  const { user, candidate } = await requireCandidate();
  const uploaded = formData.get("cv");
  if (uploaded instanceof File && uploaded.size > 0) {
    const ip = await clientIpFromHeaders();
    const limited = await consumePair(LIMITS.upload, [`upload:ip:${ip}`, `upload:user:${user.id}`]);
    if (!limited.ok) return { message: rateLimitMessage(limited.retryAfterSec) };
  }
  let fileUrl = candidate.cvUrl ?? undefined;
  if (uploaded instanceof File && uploaded.size > 0) {
    const bytes = Buffer.from(await uploaded.arrayBuffer());
    const unsafe = await assertSafeCvUpload(bytes);
    if (unsafe) return { message: unsafe };
    fileUrl = await saveBuffer("cv", uploaded.name, bytes, "application/pdf");
    await db.candidate.update({
      where: { id: candidate.id },
      data: { cvUrl: fileUrl },
    });
  }
  if (!fileUrl) {
    return { message: "Ajoutez un CV PDF ou DOCX." };
  }
  if (fileUrl.endsWith(".docx")) {
    return {
      cvUrl: fileUrl,
      message:
        "DOCX enregistré. La lecture automatique lit les PDF : saisissez le profil manuellement.",
    };
  }
  return parseCv(fileUrl);
}

export async function confirmParsedCv(
  _prev: ParseCvState,
  formData: FormData,
): Promise<ParseCvState> {
  const { user, candidate } = await requireCandidate();
  const payloadRaw = String(formData.get("payload") ?? "");
  let payload: unknown;
  try {
    payload = JSON.parse(payloadRaw);
  } catch {
    return { message: "Données invalides." };
  }
  const parsed = parsedCvSchema.safeParse(payload);
  if (!parsed.success) {
    return { message: "Vérifiez les champs extraits avant d'enregistrer." };
  }

  const data = parsed.data;
  const contracts = data.desiredContractTypes as ContractType[];

  try {
    await db.$transaction(async (tx) => {
    await tx.candidate.update({
      where: { id: candidate.id },
      data: {
        headline: data.headline,
        professionalTitle: data.headline,
        bio: data.bio,
        skills: data.skills,
        city: data.city,
        region: data.region,
        availability: data.availability,
        availableFrom:
          data.availability === "DATE" && data.availableFrom
            ? new Date(data.availableFrom)
            : null,
        desiredContractTypes: contracts,
        parsedCvRaw: data,
        cvUrl: candidate.cvUrl,
      },
    });
    await tx.experience.deleteMany({ where: { candidateId: candidate.id } });
    if (data.experiences.length) {
      await tx.experience.createMany({
        data: data.experiences.map((item) => ({
          candidateId: candidate.id,
          title: item.title,
          company: item.company,
          startDate: new Date(item.startDate),
          endDate: item.endDate ? new Date(item.endDate) : null,
        })),
      });
    }
    await tx.education.deleteMany({ where: { candidateId: candidate.id } });
    if (data.educations.length) {
      await tx.education.createMany({
        data: data.educations.map((item) => ({
          candidateId: candidate.id,
          degree: item.degree,
          institution: item.institution,
          year: item.year,
        })),
      });
    }
  });
  } catch {
    return { message: "Impossible d'enregistrer le profil. Vérifiez les dates et champs." };
  }

  await refreshCandidateEmbedding(candidate.id, user.id);
  revalidatePath("/candidate/profil");
  revalidatePath("/candidate/profil/import-cv");
  return { ok: true, message: "Profil enregistré après relecture." };
}
