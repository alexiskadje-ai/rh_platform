# Exploitation (SSL, sauvegardes, déploiement)

Hors du dépôt Git : certificats TLS et backups sont gérés sur l'hébergeur. Ce fichier décrit le minimum attendu.

## SSL / TLS

- Terminer TLS sur le reverse proxy (Caddy, Nginx, Traefik) ou la plateforme (Vercel / load balancer).
- Forcer HTTPS ; l'app envoie déjà `Strict-Transport-Security` via les en-têtes Next.
- Renouvellement Let's Encrypt automatique recommandé.

## Compte PostgreSQL de l'application

L'application ne doit pas se connecter avec un superutilisateur. Les migrations (`prisma migrate`) restent sur un rôle propriétaire. Le rôle d'exécution n'a que le droit de lire et d'écrire les tables.

```sql
CREATE ROLE rh_app LOGIN PASSWORD 'remplacer';
GRANT CONNECT ON DATABASE rh_platform TO rh_app;
GRANT USAGE ON SCHEMA public TO rh_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rh_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rh_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rh_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO rh_app;
```

`DATABASE_URL` de l'application utilise `rh_app`. Si l'hôte n'est pas la machine locale, ajouter `?sslmode=require` (TLS vers PostgreSQL). Un Postgres sur `localhost` peut rester sans TLS.

## Sauvegardes PostgreSQL

Exemple quotidien (cron sur le VPS), avec le rôle propriétaire :

```bash
pg_dump "$DATABASE_URL" -Fc -f "/backups/rh_platform-$(date +%F).dump"
find /backups -name 'rh_platform-*.dump' -mtime +14 -delete
```

En local (Docker) :

```powershell
powershell -File scripts/backup-db.ps1
```

Le fichier est écrit dans `backups/` (ignoré par Git).

Restauration (arrêt de l'application d'abord, base cible vide ou recréée) :

```bash
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" /backups/rh_platform-YYYY-MM-DD.dump
```

- Conserver au moins 14 jours, hors machine de prod si possible.
- Tester une restauration chaque trimestre.

## Déploiement Docker

```bash
# Infra locale (Postgres + Redis)
docker compose up -d

# App + infra (staging)
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Variables obligatoires : `AUTH_SECRET`, `DATABASE_URL`, `REDIS_URL`, clés paiement / e-mail selon l'environnement.

## Worker notifications

```bash
npm run jobs:notifications
```

Doit tourner en continu (systemd / second conteneur) dès que Redis est utilisé en prod.
