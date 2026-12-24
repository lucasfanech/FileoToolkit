# Fileo Toolkit : app Android (Flutter)

Nom sur le Play Store : **Fileo: Compresser & Convertir** (29 caractères, décliné dans chaque langue). Identifiant : `app.fileo.toolkit`.

## Lancer en local

```sh
node ../scripts/sync-app-assets.mjs   # copie le catalogue et les 15 langues dans assets/
flutter pub get
flutter run                            # émulateur ou téléphone branché
```

Sans réglage, l'app parle à `https://fileo-api.alpinecode.tech`, utilise les identifiants AdMob **de test** et désactive Google Sign-In et RevenueCat (les écrans l'indiquent proprement).

## Réglages de compilation

Passés avec `--dart-define=NOM=valeur` (voir `lib/core/config.dart`) :

| Nom | Rôle |
|---|---|
| `FILEO_API_URL` | URL de l'API (défaut `https://fileo-api.alpinecode.tech`) |
| `FILEO_SITE_URL` | URL du site, pour les pages légales (défaut `https://fileo.alpinecode.tech`) |
| `FILEO_GOOGLE_SERVER_CLIENT_ID` | ID client OAuth **Web** de Google (celui que l'API vérifie dans le jeton) |
| `FILEO_REVENUECAT_KEY` | Clé publique Android de RevenueCat |
| `FILEO_ADMOB_BANNER`, `FILEO_ADMOB_REWARDED` | Blocs d'annonces AdMob (défaut : blocs de test Google) |
| `FILEO_CONTACT` | Adresse de contact affichée dans les réglages |

Côté Gradle :

- `-PadmobAppId=ca-app-pub-…~…` : identifiant d'app AdMob (défaut : app de test).
- `android/key.properties` (non versionné) pour signer la version Play :

```properties
storeFile=/chemin/vers/upload.jks
storePassword=…
keyAlias=upload
keyPassword=…
```

## Version Play Store

```sh
flutter build appbundle --release \
  --dart-define=FILEO_GOOGLE_SERVER_CLIENT_ID=… \
  --dart-define=FILEO_REVENUECAT_KEY=goog_… \
  --dart-define=FILEO_ADMOB_BANNER=ca-app-pub-…/… \
  --dart-define=FILEO_ADMOB_REWARDED=ca-app-pub-…/… \
  -PadmobAppId=ca-app-pub-…~…
```

Le fichier AAB contient toutes les architectures ; le Play Store ne livre que celle du téléphone (environ 45 Mo installés).

## Organisation

| Dossier | Contenu |
|---|---|
| `lib/core` | Réglages, API, état (Riverpod), historique, pubs, achats, Google Sign-In, langues |
| `lib/engines` | Traitements sur l'appareil : PDF (PDFium + Syncfusion), images, audio/vidéo (FFmpeg + MediaCodec), archives, QR |
| `lib/features` | Écrans : accueil, catalogue, fichier reçu, outil, traitement/résultat, historique, Premium, réglages, scanner |
| `lib/ui` | Thème (design Stitch, Material You), composants communs, formulaire d'options |

## Ce que fait l'app sur l'appareil ou sur le serveur

- **Sur l'appareil** : tous les outils PDF (sauf Office → PDF), images (HEIC, JPG, PNG, WebP, GIF, BMP, TIFF, ICO), audio, vidéo (MP4, MOV, MKV, AVI, GIF), ZIP (mot de passe AES compris)/TAR/GZ, QR, infos fichier, scanner ML Kit.
- **Sur le serveur** (quota, suppression sous 1 h) : Office → PDF et Office ↔ OpenDocument, photos RAW, extraction RAR et 7z, incrustation de sous-titres, suppression d'arrière-plan, sortie AVIF et WebM, et tout fichier trop gros pour le téléphone quand l'utilisateur coche « Utiliser nos serveurs ».
- **IA** : le texte (ou le son) est préparé sur l'appareil, puis envoyé à `/v1/ai/run`.
- OCR (ML Kit) : alphabets latin, chinois, japonais et hindi. Pas de modèle pour le cyrillique, l'arabe, l'ourdou ni le bengali ; le site les lit.

## Tests

```sh
FILEO_PDFIUM=/chemin/vers/libpdfium.so flutter test
```

Les moteurs propres à Android (FFmpeg, ML Kit) se testent sur un émulateur : `flutter test integration_test`.

`FILEO_PDFIUM` désigne une bibliothèque PDFium de la machine (celle du paquet Python `pypdfium2` convient). Sans elle, les essais PDF sont sautés.

## Comptes

Mode invité conservé : l'app crée une session invitée (1 tâche serveur par jour) ; Google donne 3 tâches par jour et synchronise Premium avec le site. Les outils locaux ne demandent jamais de compte.
