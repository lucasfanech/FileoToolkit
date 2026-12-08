#!/usr/bin/env bash
# Création des ressources Cloudflare de Fileo (à lancer une fois, connecté avec `npx wrangler login`).
# Chaque commande affiche un identifiant à reporter dans backend/api/wrangler.jsonc.
set -euo pipefail
cd "$(dirname "$0")/../../backend/api"

# Base D1 (comptes, quotas, tâches), restreinte à l'UE.
npx wrangler d1 create fileo --jurisdiction eu

# Bucket R2 dans la juridiction UE (RGPD).
npx wrangler r2 bucket create fileo-files --jurisdiction eu
# Filet de sécurité « zéro rétention » : tout objet est supprimé après 1 jour (le minimum de R2).
# La vraie suppression, sous 1 h, est faite par le Cron du Worker.
npx wrangler r2 bucket lifecycle add fileo-files purge-in in/ --expire-days 1 --jurisdiction eu --force
npx wrangler r2 bucket lifecycle add fileo-files purge-out out/ --expire-days 1 --jurisdiction eu --force
# CORS : le site envoie les fichiers directement dans R2 par URL signée.
npx wrangler r2 bucket cors set fileo-files --file ../../infra/cloudflare/r2-cors.json --jurisdiction eu --force

# KV (catalogue, drapeaux).
npx wrangler kv namespace create CONFIG

# File des tâches lourdes, lue par le VPS en HTTP pull.
npx wrangler queues create fileo-jobs
npx wrangler queues consumer http add fileo-jobs

echo
echo "Reste à faire : reporter les identifiants dans wrangler.jsonc, puis poser les secrets :"
echo "  npx wrangler secret put SESSION_SECRET            # openssl rand -base64 32"
echo "  npx wrangler secret put R2_ACCESS_KEY_ID          # jeton R2 « Object Read & Write » limité à fileo-files"
echo "  npx wrangler secret put R2_SECRET_ACCESS_KEY"
echo "  npx wrangler secret put RUNNER_TOKEN              # openssl rand -base64 32, même valeur sur le VPS"
echo "  npx wrangler secret put REVENUECAT_WEBHOOK_AUTH   # ex. « Bearer <valeur aléatoire> », même valeur dans RevenueCat"
echo "  npx wrangler secret put TURNSTILE_SECRET"
echo "Puis : npm run db:migrate:remote && npm run catalog:push && npm run deploy"
