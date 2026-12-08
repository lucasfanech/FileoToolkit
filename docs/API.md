# API Fileo — référence pour le front

Base : `https://api.fileo.app` (provisoire). Réponses JSON. Erreurs : `{ "error": { "code", "message", "details?" } }`.
Authentification : `Authorization: Bearer <token>` sauf mention contraire.

## Comptes

| Méthode | Chemin | Corps | Réponse |
|---|---|---|---|
| POST | `/v1/auth/guest` (sans jeton) | `{ platform: "web" \| "android", turnstileToken? }` | `201 { token, user }` |
| POST | `/v1/auth/google` (sans jeton) | `{ idToken, guestToken? }` | `{ token, user }` |
| GET | `/v1/me` | | `{ id, kind, email, plan, ads, quotas }` |
| DELETE | `/v1/me` | | `204` |

`plan` : `guest`, `free`, `premium`, `lifetime`. `ads: true` = afficher la publicité. `quotas.rewardCredits` = crédits de pub disponibles.

## Catalogue

`GET /v1/catalog` (public, mis en cache 5 min) : outils, formats, options, `execution` (`local`, `server`, `local_or_server`), `access` (`account`, `ai`, `premium`).

## Tâches serveur

```
POST /v1/jobs            { tool, options?, input: { mime, size } }
  -> 201 { id, status: "awaiting_upload", upload: { method: "PUT", url, headers, expiresAt } }
PUT  <upload.url>        corps = le fichier, en-tête content-type = upload.headers["content-type"]
POST /v1/jobs/:id/start
  -> 202 { id, status: "queued" | "running" | "done" | "failed", queuePosition?, watchUrl?, download? }
GET  /v1/jobs/:id        même forme ; download = { url, mime, size, expiresAt } quand status = "done"
WS   <watchUrl>          messages { jobId, status, progress, queuePosition?, errorCode?, at }
DELETE /v1/jobs/:id      supprime les fichiers tout de suite -> 204
```

Codes d'erreur utiles à l'interface :

| Code | HTTP | Que montrer |
|---|---|---|
| `server_daily_limit` | 429 | Proposer une pub récompensée ou le Premium |
| `reward_required` | 403 | Fonction IA : pub récompensée ou Premium |
| `ai_daily_limit`, `ai_monthly_limit`, `fair_use_limit` | 429 | Limite atteinte, revenir demain |
| `premium_required` | 403 | Écran Premium |
| `file_too_large` | 413 | Taille maximale de l'offre |
| `file_type_mismatch` | 415 | Le fichier n'est pas du format annoncé |
| `images_budget_day`, `images_budget_month` | 503 | Fonction momentanément indisponible |
| `rate_limited` | 429 | Réessayer dans une minute |

Erreurs de tâche (`error` quand `status = "failed"`) : `unprocessable_file` (fichier en cause, quota consommé), `timeout`, `engine_error`, `engine_unavailable` (quota rendu).

## Récompenses (app Android)

Configurer la pub récompensée avec `ServerSideVerificationOptions.Builder().setUserId(<id Fileo>)`. Après la vidéo, AdMob prévient l'API ; rafraîchir `GET /v1/me` pour voir le crédit, puis relancer `start`.

## Abonnements

Appeler `Purchases.logIn(<id Fileo>)` après la connexion. Les droits arrivent par webhook ; `GET /v1/me` reflète l'offre en quelques secondes.
