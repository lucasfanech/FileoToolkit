# Fileo Toolkit

Une seule app, Android et web, pour les manipulations de fichiers du quotidien : convertir, compresser, fusionner, découper, signer, scanner, générer un QR code. Traitement **sur l'appareil** dès que possible ; sinon sur nos serveurs, avec **suppression sous 1 h**.

## Dépôt

| Dossier | Contenu | État |
|---|---|---|
| `packages/catalog` | Catalogue d'outils partagé (site, app, API) | outils serveur |
| `backend/api` | API sur Cloudflare Workers (Hono) : comptes, quotas, tâches, R2, Images, RevenueCat, AdMob | base posée, testée |
| `backend/runner` | Service du VPS : conversions lourdes en conteneurs jetables | base posée, moteurs testés |
| `infra/cloudflare` | Création des ressources Cloudflare | script |
| `app/` | App Android Flutter ([détails](app/README.md)) | complète, 15 langues |
| `web/` | Site Astro (outils dans le navigateur, SEO 15 langues) | complet, tests Playwright |

## Documentation

- [Architecture backend](docs/ARCHITECTURE.md)
- [Référence de l'API pour le front](docs/API.md)
- [Déploiement](docs/DEPLOIEMENT.md)

## Commandes

```sh
npm install
npm test          # tous les tests
npm run typecheck
npm run dev:api   # API en local
npm run build:web # site statique dans web/dist
npm run i18n:check
node scripts/sync-app-assets.mjs  # catalogue + langues vers l'app
```
