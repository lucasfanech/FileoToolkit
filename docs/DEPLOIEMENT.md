# Déploiement

## 1. Cloudflare (une fois)

```sh
npm install
npx wrangler login
./infra/cloudflare/setup.sh
```

Le script crée D1 (UE), le bucket R2 en juridiction UE avec ses règles de cycle de vie et son CORS, le namespace KV, la file `fileo-jobs` avec son consommateur HTTP pull. Reporter ensuite dans `backend/api/wrangler.jsonc` :

- `database_id` (D1) et `id` (KV) ;
- `R2_ACCOUNT_ID`, `GOOGLE_CLIENT_IDS` (clients OAuth web et Android), `ALLOWED_ORIGINS`, `ADMOB_AD_UNIT_IDS`.

Poser les secrets listés à la fin du script, puis :

```sh
cd backend/api
npm run db:migrate:remote
npm run catalog:push
npm run deploy
```

Associer le Worker au domaine `api.<domaine>` dans le tableau de bord (Workers > Domains).

Workers AI (tous les outils IA sur texte ou son) : rien à créer, la liaison `"ai": { "binding": "AI" }` de `wrangler.jsonc` suffit, ni secret ni variable. Offre gratuite : 10 000 neurones par jour, protégés par `aiGlobalDailyCap` dans `LIMITS` (25 appels par jour) ; à relever si le compte passe en Workers Paid. Le catalogue (`npm run catalog:push`) doit être repoussé après chaque changement de `packages/catalog/tools.json`.

## 2. RevenueCat

- Projet avec l'app Android (Google Play) et Stripe pour le web.
- Droit (entitlement) `premium` ; produits mensuel, annuel et `fileo_premium_lifetime` (achat unique).
- Intégrations > Webhooks : URL `https://api.<domaine>/v1/webhooks/revenuecat`, en-tête d'autorisation = secret `REVENUECAT_WEBHOOK_AUTH`.

## 3. AdMob

- Unité « Récompensée », vérification côté serveur activée, URL de rappel `https://api.<domaine>/v1/rewards/admob/ssv`.
- Web : bloc Google Ad Manager « récompensé » hors page ; son chemin (`/<code réseau>/<bloc>`) va dans `PUBLIC_GAM_REWARDED_UNIT` (ou la valeur par défaut de `web/src/lib/config.ts`). Vide : pas de vidéo sur le web.
- Renseigner l'identifiant d'unité dans `ADMOB_AD_UNIT_IDS`.

## 4. VPS

Ubuntu LTS avec Docker. Lancer `docker compose` depuis `backend/runner` dans une copie complète du dépôt (le contexte de build remonte à la racine, pas de lien symbolique) :

```sh
cp .env.example .env      # remplir : URL de l'API, RUNNER_TOKEN, identifiants de la file, jeton Queues, jeton du tunnel
sudo mkdir -p /srv/fileo/work
docker compose --profile build build engines
docker compose build runner
docker compose up -d runner cloudflared
npm run smoke             # facultatif : essai réel des moteurs
```

Pare-feu : tout refuser en entrée (`ufw default deny incoming`), l'administration passe par le tunnel.

## Développement local

```sh
cd backend/api
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev               # http://localhost:8787
npm test                  # tests dans le runtime Workers (Miniflare), Workers AI simulé
```
