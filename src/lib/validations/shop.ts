import { z } from "zod";
import { isStoredFileRef } from "@/lib/security/file-ref";
import { plainText } from "@/lib/security/plain-text";
import { PRODUCT_TYPES } from "@/lib/constants";

export const productSchema = z.object({
  title: z.string().trim().min(1, "Nom obligatoire."),
  type: z.enum(PRODUCT_TYPES),
  price: z.coerce.number().int().min(1, "Prix obligatoire."),
  fileUrl: z
    .string()
    .trim()
    .min(1, "Fichier livrable obligatoire.")
    .refine(isStoredFileRef, "Fichier invalide."),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .default("")
    .refine(
      (value) => value === "" || isStoredFileRef(value),
      "Image invalide.",
    ),
  description: z.string().trim().max(2000).transform(plainText).default(""),
  excerpt: z.string().trim().max(1200).transform(plainText).default(""),
});

export const checkoutSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            productId: z.string().min(1),
            quantity: z.coerce.number().int().min(1).max(99),
          })
          .strict(),
      )
      .min(1, "Le panier est vide."),
  })
  .strict();
