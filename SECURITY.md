# Sécurité PES-RH

## Secrets

Les secrets vivent uniquement dans l'environnement du serveur (`.env` local, variables du conteneur en production). Ils ne sont pas commités. `NEXT_PUBLIC_*` ne contient que des clés publiques (Turnstile, reCAPTCHA).

Rotation :

1. Générer la nouvelle valeur hors du dépôt.
2. La poser dans l'environnement de production, redémarrer l'application.
3. Révoquer l'ancienne valeur chez le fournisseur (Mistral, Notch Pay, Stripe, R2, SMTP).
4. Pour `AUTH_SECRET`, le changement déconnecte les sessions. Incrémenter n'est pas nécessaire : les jetons signés avec l'ancien secret deviennent invalides.
5. Après un mot de passe de base ou une clé R2, vérifier qu'aucune copie ne reste dans un ticket, un chat ou un historique shell.

## Journal

Les événements sensibles sont dans `ActivityLog` : `login.success`, `login.failure`, `login.suspended`, `role.change`, `admin.validation`, `subscription.change`, `payment.status`, `data.export`, `data.delete`. Le détail ne contient ni mot de passe, ni jeton, ni numéro de téléphone de paiement. Les paiements y figurent par référence, statut, montant, devise et fournisseur.

## Données personnelles

Chaque compte connecté peut exporter un JSON depuis **Mes données** (`/settings/donnees`) et supprimer son profil. La suppression efface le profil, les messages et les numéros de paiement, suspend le compte et conserve les factures déjà émises. Un administrateur ne supprime pas son propre compte depuis cet écran.

## Incident suspect

1. Conserver les preuves (heure, route, `ActivityLog`, journaux du processus) sans copier de secret dans un ticket.
2. Révoquer les sessions touchées : changement de mot de passe du compte, ou rotation de `AUTH_SECRET` si le secret d'application est en cause.
3. Couper la clé fournisseur concernée (paiement, stockage, Mistral) et en poser une nouvelle.
4. Si des données personnelles ont pu sortir, exporter la liste des comptes concernés depuis `ActivityLog` et prévenir ces personnes.
5. Restaurer la base depuis la dernière sauvegarde seulement si des lignes ont été modifiées ou détruites. Procédure : `docs/OPS.md`.

## Cloudflare (recommandé)

Le serveur n'offre pas d'accès root. Placer le domaine derrière le plan gratuit de Cloudflare ajoute un filtrage avant l'origine :

1. Créer une zone `pes-rh.com` et déléguer les serveurs de noms chez le registrar.
2. Enregistrement A de `pes-rh.com` et `www` vers l'adresse du serveur, proxy activé (nuage orange). Faire de même pour `erp.pes-rh.com` s'il pointe vers la même machine.
3. SSL/TLS : **Full (strict)**. Le certificat d'origine (Caddy / Let's Encrypt) reste en place.
4. Activer **Bot Fight Mode** et le jeu de règles géré gratuit du WAF.
5. Ne pas mettre la clé API Cloudflare dans le dépôt.

## Avant un déploiement

- [ ] `npm ci`, `npx tsc --noEmit` et `npm test` sont verts. `npm audit --audit-level=high` tourne dans la CI. Au 11 décembre 2026 il signale encore des alertes hautes dans Next.js 16.3.4, nodemailer (via next-auth), le CLI Prisma et Zod. Ne pas lancer `npm audit fix --force`.
- [ ] `.env` de production contient les secrets réels, pas les placeholders. `DATABASE_URL` utilise `rh_app` et `sslmode=require` si la base n'est pas locale.
- [ ] `TRUST_PROXY=1` est défini derrière Caddy ou Cloudflare, avec les IP de proxy dans `TRUSTED_PROXY_IPS`.
- [ ] R2, Notch Pay et Turnstile répondent avec les clés de production.
- [ ] Une sauvegarde PostgreSQL du jour existe et une restauration a déjà été essayée sur une copie.
- [ ] `SECURITY.md` et `docs/OPS.md` correspondent à l'hébergement réel.
