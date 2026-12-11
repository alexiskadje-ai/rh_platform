"use client";

import { useActionState } from "react";
import { deleteOwnAccount, type PrivacyState } from "@/server/actions/privacy";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PrivacyPanel({ canDelete }: { canDelete: boolean }) {
  const [state, action, pending] = useActionState(deleteOwnAccount, {} as PrivacyState);
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Télécharger mes données</CardTitle>
          <CardDescription>
            Fichier JSON de votre profil, de vos candidatures, formations et commandes. Il ne
            contient ni mot de passe, ni numéro de paiement.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <a
            href="/api/account/export"
            className="inline-flex h-10 items-center rounded-full bg-primary px-4 text-sm text-primary-foreground"
          >
            Exporter mes données
          </a>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Supprimer mon compte</CardTitle>
          <CardDescription>
            Votre profil, vos messages et vos coordonnées sont effacés. Les factures déjà émises
            restent sans numéro de téléphone. Un compte administrateur ne se supprime pas ici.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canDelete ? (
            <form action={action} className="max-w-md space-y-3">
              <div className="space-y-2">
                <Label htmlFor="password">Mot de passe</Label>
                <Input id="password" name="password" type="password" autoComplete="current-password" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm">Saisissez SUPPRIMER</Label>
                <Input id="confirm" name="confirm" autoComplete="off" required />
              </div>
              {state.message ? <p className="text-sm text-destructive">{state.message}</p> : null}
              <Button type="submit" variant="destructive" disabled={pending}>
                Supprimer définitivement
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">
              Demandez à un autre administrateur de retirer ce compte.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
