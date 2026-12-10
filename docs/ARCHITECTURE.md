# Architecture backend — Fileo Toolkit

Ce document décrit le backend tel qu'il est posé dans ce dépôt. Il suit le cahier des charges : **local d'abord**, Cloudflare en offre gratuite pour orchestrer, un VPS Hostinger KVM 1 pour les traitements lourds, **zéro rétention** des fichiers.

## Vue d'ensemble

```mermaid
flowchart LR
  subgraph Clients
    A[App Android<br/>Flutter]
    W[Site web<br/>Astro + WASM]
  end
  subgraph Cloudflare["Cloudflare (offre gratuite, UE)"]
    API[Worker API<br/>Hono]
    D1[(D1<br/>comptes, quotas, tâches)]
    R2[(R2 UE<br/>in/ et out/)]
    KV[(KV<br/>catalogue)]
    Q[[Queues<br/>fileo-jobs]]
    DO[Durable Object<br/>progression WebSocket]
    IMG[Cloudflare Images<br/>segment=foreground]
    WAI[Workers AI<br/>Gemma 4, Whisper]
    CRON((Cron<br/>toutes les 15 min))
  end
  subgraph VPS["VPS Hostinger KVM 1 (UE)"]
    RUN[fileo-runner]
    ENG[Conteneur jetable<br/>LibreOffice, FFmpeg,<br/>Ghostscript, LibRaw]
  end
  RC[RevenueCat]
  ADM[AdMob SSV]

  A & W -- 1. créer la tâche --> API
  A & W -- 2. PUT URL signée --> R2
  A & W -- 3. démarrer --> API
  API --> D1
  API --> KV
  API -- outils VPS --> Q
  API -- outils Images --> IMG
  API -- résumé, traduction, transcription --> WAI
  IMG --> R2
  RUN -- HTTP pull --> Q
  RUN -- claim / complete --> API
  RUN -- URL signées --> R2
  RUN --> ENG
  API --> DO
  A & W -. WebSocket .-> DO
  RC -- webhook --> API
  ADM -- rappel signé --> API
  CRON --> API
```

Le Worker ne touche jamais au contenu d'un fichier lourd : en offre gratuite, il a 10 ms de CPU et 128 Mo de mémoire. Les fichiers vont **directement** du client vers R2 par URL signée, et du VPS vers R2 de la même façon.

## Composants

| Dossier | Rôle |
|---|---|
| `packages/catalog` | Catalogue d'outils partagé (site, app, API) : formats acceptés, options validées, où tourne l'outil, offre requise. Copie servie par KV pour couper un outil sans redéployer. |
| `backend/api` | Worker Cloudflare (Hono, TypeScript) : comptes, quotas, tâches, URL signées, Cloudflare Images, webhooks RevenueCat, récompenses AdMob, purge. |
| `backend/api/migrations` | Schéma D1. |
| `backend/runner` | Service du VPS : tire la file, lance un conteneur jetable par tâche, renvoie le résultat. |
| `infra/cloudflare` | Création des ressources (D1, R2 UE, règle de cycle de vie, CORS, KV, Queues). |

## Cycle de vie d'une tâche serveur

1. **`POST /v1/jobs`** `{ tool, options, input: { mime, size } }` : l'API vérifie l'outil (catalogue), les options, le type annoncé, la taille maximale de l'offre. Elle crée la tâche (`awaiting_upload`) et renvoie une URL `PUT` signée (15 min) vers `in/<id>/input.<ext>`.
2. Le client envoie le fichier **directement dans R2**.
3. **`POST /v1/jobs/:id/start`** : l'API lit la taille réelle et les 68 premiers octets (type réel du fichier, jamais l'extension), puis **réserve** le quota ou un crédit de pub.
   - Outil VPS (LibreOffice, FFmpeg, Ghostscript…) : statut `queued`, message `{ jobId }` dans la file.
   - Outil Cloudflare Images (suppression de fond) : réserve aussi le budget global Images, traite tout de suite en flux, écrit le résultat dans `out/`.
4. Le client suit la tâche par **WebSocket** (`watchUrl`, URL signée 1 h, Durable Object hibernable) ou par `GET /v1/jobs/:id`, qui donne aussi la position dans la file.
5. Le VPS : `pull` (1 message, visibilité 20 min) → `POST /internal/jobs/:id/claim` (l'API passe la tâche en `running` et renvoie **deux URL signées** : lecture de l'entrée, écriture du résultat) → conteneur jetable → `PUT` du résultat → `complete`. Le VPS n'a **aucune clé R2**.
6. À la fin : l'entrée est **effacée tout de suite** ; la sortie expire 45 min plus tard. `GET /v1/jobs/:id` renvoie une URL de téléchargement signée.
7. En cas d'échec dû au service (délai, panne), le quota ou le crédit est **rendu**. S'il est dû au fichier (corrompu, protégé), il ne l'est pas.

Une tâche bloquée plus de 6 h est abandonnée par le Cron, avec remboursement.

## Outils IA

| Outil | Où | Moteur |
|---|---|---|
| `ai.ocr` (texte d'une image) | Appareil, gratuit | ML Kit (Android : latin, chinois, japonais, devanagari selon la langue) ; tesseract.js dans le navigateur |
| `ai.summarize`, `ai.translate` | Texte extrait sur l'appareil, puis `POST /v1/ai/run` | Workers AI `@cf/google/gemma-4-26b-a4b-it` (traduction par morceaux de 3 500 caractères) |
| `ai.transcribe` | Son réencodé en MP3 mono 16 kHz sur l'appareil (FFmpegKit, ffmpeg.wasm), 10 min, puis `POST /v1/ai/run` | Workers AI `@cf/openai/whisper-large-v3-turbo` (texte + SRT) |

Pas de fichier dans R2 ni de tâche en D1 : le contenu arrive dans la requête et le résultat repart dans la réponse. Accès `ai` (Premium ou crédit de pub), même compteur que la suppression de fond, plus un plafond global `aiGlobalDailyCap` pour rester dans les 10 000 neurones gratuits par jour (un appel coûte de 200 à 500 neurones). Le modèle est prévenu que le document est une donnée, pas une consigne. Les modèles tournent sur le réseau Cloudflare, sans garantie de région UE : la FAQ des outils IA le dit sans parler de « serveurs UE ».

## Zéro rétention

| Mesure | Où |
|---|---|
| Entrée supprimée dès la fin du traitement | `completeJob`, `failJob` |
| Sortie supprimée 45 min après la fin (`FILE_TTL_MINUTES`) | Cron `*/15 * * * *` → suppression effective **sous 1 h** |
| Filet : tout objet de plus d'1 h sans tâche active est effacé | même Cron, parcours de `in/` et `out/` |
| Filet ultime : règle de cycle de vie R2 à 1 jour (minimum possible) | `infra/cloudflare/setup.sh` |
| Bouton « supprimer maintenant » | `DELETE /v1/jobs/:id` |
| Rien sur le disque du VPS après une tâche | `rm -rf` du dossier de travail dans `finally` |
| Aucun nom de fichier d'origine stocké ; clés R2 = `in/<id>/input.<ext>` | `createJob` |
| Journaux : identifiant de tâche, outil, durée, code d'erreur ; jamais de contenu | API et runner |
| Lignes de tâches effacées après 30 jours, comptes invités inactifs après 90 jours | Cron quotidien `30 2 * * *` |

Le cahier des charges prévoyait une purge horaire. Elle passe toutes les 15 min : avec un passage par heure, un fichier pouvait rester jusqu'à 2 h. Coût : 96 exécutions par jour, très loin des limites gratuites.

## Comptes et sessions

- **Invité** (`POST /v1/auth/guest`) : sans e-mail. Sur le web, un jeton Turnstile est exigé.
- **Google** (`POST /v1/auth/google`) : jeton d'identité vérifié (signature RS256, audience, émetteur). Un compte invité existant est rattaché, avec ses droits et crédits.
- Jeton de session HS256 de 30 jours. L'identifiant Fileo sert d'`app_user_id` RevenueCat et de `user_id` AdMob.
- **Suppression du compte** (`DELETE /v1/me`), exigée par Google Play : compte, droits, crédits, compteurs et fichiers encore présents.

## Offres et quotas

Valeurs par défaut dans `LIMITS` (`wrangler.jsonc`), modifiables sans toucher au code.

| | Invité | Gratuit (Google) | Premium | À vie |
|---|---|---|---|---|
| Traitements serveur / jour | 1 | 3 | 100 (usage raisonnable) | 100 |
| Fichier envoyé au serveur | 100 Mo | 100 Mo | 500 Mo | 500 Mo |
| Fonctions IA | 1 pub = 1 crédit | 1 pub = 1 crédit | 30 / jour | 100 / mois |
| Pubs récompensées comptées / jour | 3 | 3 | — | — |
| Publicité | oui | oui | non | non |

- Un **crédit** (pub récompensée vérifiée par AdMob) vaut un traitement serveur ou une fonction IA, et reste valable 24 h.
- **Budget Cloudflare Images** : plafond global de 4 500 transformations par mois et 150 par jour (sur les 5 000 gratuites). Au-delà, la fonction est indisponible plutôt que facturée.
- Les compteurs sont atomiques (une seule requête SQL `INSERT … ON CONFLICT DO UPDATE … WHERE count < limite`), sans course possible.
- Quotas par jour UTC, alignés sur la remise à zéro des quotas Cloudflare (1 h, heure de Paris).

## Monétisation

- **RevenueCat** : `POST /v1/webhooks/revenuecat`, protégé par l'en-tête `Authorization` configuré dans RevenueCat. Événements dédoublonnés (`revenuecat_events`) et appliqués dans l'ordre (`event_ts`). Une résiliation garde l'accès jusqu'à l'échéance. L'achat à vie (`NON_RENEWING_PURCHASE`) n'expire pas.
- **AdMob** : `GET /v1/rewards/admob/ssv`, appelé par Google. Signature ECDSA vérifiée avec les clés publiques de Google (cache 6 h), anti-rejeu par `transaction_id`, contrôle de l'unité publicitaire. L'app doit renseigner `ServerSideVerificationOptions.userId` avec l'identifiant Fileo.
- **Ad Manager (web)** : `POST /v1/rewards/web/start` délivre un ticket signé (HMAC, `SESSION_SECRET`) avant la vidéo GPT ; `POST /v1/rewards/web/claim` l'échange contre 1 crédit de 24 h, au plus tôt 10 s après, une seule fois par ticket, et au plus `webRewardsPerDay` (20) fois par compte et par jour. GPT n'a pas de rappel serveur signé : ce plafond limite la triche.

## Le VPS

- `fileo-runner` (Node 22) dans Docker, accès au démon Docker pour créer les conteneurs de tâche.
- Conteneur de tâche `fileo-engines` : `--network none`, `--read-only`, `--cap-drop ALL`, `no-new-privileges`, utilisateur 1000, 3 Go de mémoire, 1 CPU, 256 processus, délai par outil (`timeoutSec` du catalogue), détruit après usage.
- Les commandes n'utilisent que des chemins fixes (`/work/in.<ext>`) et des options déjà validées par le catalogue.
- Une seule tâche à la fois (1 vCPU) ; la file d'attente est montrée à l'utilisateur.
- Aucun port entrant. `cloudflared` sert uniquement à l'administration (SSH derrière Cloudflare Access).
- Moteurs vérifiés dans le bac à sable : `npm run smoke -w @fileo/runner` (compression PDF, Word vers PDF, compression et conversion vidéo).

## Points d'attention

- **Accès Docker du runner** : monter `docker.sock` donne au runner un accès root à l'hôte. Le runner ne lit jamais le contenu des fichiers (seuls les conteneurs jetables le font), mais il doit rester minimal. Alternative plus stricte plus tard : Docker sans root ou gVisor (`--runtime=runsc`).
- **Licences** : FFmpeg de Debian est compilé avec des composants GPL (x264). Sur un serveur, sans distribution du binaire, cela n'impose pas de publier le code. L'app Android, elle, doit rester sur une build LGPL.
- **ClamAV** n'est pas encore branché : il le sera avec les liens de partage (V2), où il est exigé.
- **Récompenses sur le web** : AdMob ne couvre que l'app. Pour le site, la pub récompensée (Google Ad Manager) n'a pas de vérification serveur équivalente : à trancher (voir questions ouvertes).

## Questions ouvertes

1. Compte pour les outils serveur : l'API gère déjà l'invité (1 par jour) **et** Google (3 par jour). Garder l'invité, ou exiger Google ?
2. Pub récompensée sur le web : la proposer sans vérification serveur (avec un plafond bas), ou réserver la suppression de fond au Premium sur le web ?
3. Domaine : site `fileo.alpinecode.tech`, API `fileo-api.alpinecode.tech` (un seul niveau sous la zone, couvert par le certificat Cloudflare gratuit).
4. Localisation européenne du VPS.
