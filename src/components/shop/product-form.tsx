"use client";

import { useActionState } from "react";
import { PRODUCT_TYPE_LABELS, PRODUCT_TYPES } from "@/lib/constants";
import {
  createProduct,
  updateProduct,
  type ShopActionState,
} from "@/server/actions/shop";
import { FileUrlField } from "@/components/employees/file-url-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { selectFieldClass } from "@/lib/ui";

export function ProductForm({
  productId,
  initial,
}: {
  productId?: string;
  initial?: {
    title: string;
    type: string;
    price: number;
    fileUrl: string;
    imageUrl?: string;
    imagePreview?: string | null;
    description?: string;
    excerpt?: string;
  };
}) {
  const action = productId ? updateProduct : createProduct;
  const [state, formAction] = useActionState(action, {} as ShopActionState);

  return (
    <form action={formAction} className="max-w-xl space-y-4">
      {productId ? <input type="hidden" name="productId" value={productId} /> : null}
      <div className="space-y-2">
        <Label htmlFor="title">Nom du produit</Label>
        <Input id="title" name="title" required defaultValue={initial?.title} />
        {state.errors?.title ? (
          <p className="text-xs text-destructive">{state.errors.title[0]}</p>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="type">Type</Label>
          <select
            id="type"
            name="type"
            required
            defaultValue={initial?.type ?? PRODUCT_TYPES[0]}
            className={selectFieldClass}
          >
            {PRODUCT_TYPES.map((type) => (
              <option key={type} value={type}>
                {PRODUCT_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
          {state.errors?.type ? (
            <p className="text-xs text-destructive">{state.errors.type[0]}</p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="price">Prix (FCFA)</Label>
          <Input
            id="price"
            name="price"
            type="number"
            min={1}
            required
            defaultValue={initial?.price}
          />
          {state.errors?.price ? (
            <p className="text-xs text-destructive">{state.errors.price[0]}</p>
          ) : null}
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="description">Description (affichée en boutique)</Label>
        <Textarea
          id="description"
          name="description"
          defaultValue={initial?.description}
          placeholder="Ce que contient le produit, à qui il s’adresse…"
        />
        {state.errors?.description ? (
          <p className="text-xs text-destructive">{state.errors.description[0]}</p>
        ) : null}
      </div>
      <div className="space-y-2">
        <Label htmlFor="excerpt">Aperçu avant paiement</Label>
        <Textarea
          id="excerpt"
          name="excerpt"
          defaultValue={initial?.excerpt}
          placeholder="Extrait public, filigrané. Le fichier livrable reste caché jusqu’au paiement."
        />
        {state.errors?.excerpt ? (
          <p className="text-xs text-destructive">{state.errors.excerpt[0]}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Visible avant paiement. Ne collez jamais le fichier livrable ici.
          </p>
        )}
      </div>
      <FileUrlField
        name="imageUrl"
        folder="shop/covers"
        label="Image de la carte"
        accept="image/jpeg,image/png,image/webp"
        defaultUrl={initial?.imageUrl}
      />
      {initial?.imagePreview ? (
        <img
          src={initial.imagePreview}
          alt=""
          className="h-24 w-32 rounded-xl object-cover"
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          JPEG, PNG ou WebP, 2 Mo maximum. Elle s’affiche sur la carte du catalogue.
        </p>
      )}
      {state.errors?.imageUrl ? (
        <p className="text-xs text-destructive">{state.errors.imageUrl[0]}</p>
      ) : null}
      <FileUrlField
        name="fileUrl"
        folder="shop/products"
        label="Fichier livrable"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        defaultUrl={initial?.fileUrl}
      />
      {state.errors?.fileUrl ? (
        <p className="text-xs text-destructive">{state.errors.fileUrl[0]}</p>
      ) : null}
      {state.message ? <p className="text-sm text-muted-foreground">{state.message}</p> : null}
      <SubmitButton>{productId ? "Enregistrer" : "Créer le produit"}</SubmitButton>
    </form>
  );
}
