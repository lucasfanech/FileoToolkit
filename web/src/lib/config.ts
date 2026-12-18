/** Réglages publics du site (variables PUBLIC_* au moment du build). */
const env = import.meta.env;
export const CONFIG = {
  apiUrl: (env.PUBLIC_API_URL as string | undefined) ?? "https://fileo-api.alpinecode.tech",
  siteUrl: (env.PUBLIC_SITE_URL as string | undefined) ?? "https://fileo.alpinecode.tech",
  /** Clé de site Turnstile (invité sur le web). Clé de test Cloudflare par défaut : toujours valide. */
  turnstileSiteKey: (env.PUBLIC_TURNSTILE_SITE_KEY as string | undefined) ?? "0x4AAAAAAGmldlSoxhnOT_Q1",
  /** Client OAuth Google « Application Web ». Vide : bouton Google masqué. */
  googleClientId: (env.PUBLIC_GOOGLE_CLIENT_ID as string | undefined) ?? "865824813329-87qvanib5655n0kd94s72pp9sh1l4j5d.apps.googleusercontent.com",
  /** Clé web Firebase (publique) pour la connexion e-mail et mot de passe. Vide : connexion e-mail masquée. */
  firebaseApiKey: (env.PUBLIC_FIREBASE_API_KEY as string | undefined) ?? "AIzaSyAZlVVgAfOqP-Vg_4cFG3doOVsyQTA-Jjo",
  /** Clé publique RevenueCat Web Billing (Stripe), non secrète. */
  revenueCatWebKey: (env.PUBLIC_REVENUECAT_WEB_KEY as string | undefined) ?? "rcb_SEEpHsJfUQJByuhtCpyrgKVhjbAk",
  /** AdSense : identifiant éditeur et emplacement de la bannière de résultat. Vide : aucune publicité. */
  adsenseClient: (env.PUBLIC_ADSENSE_CLIENT as string | undefined) ?? "ca-pub-3147810181691109",
  adsenseSlot: (env.PUBLIC_ADSENSE_SLOT as string | undefined) ?? "1336340699",
  /** Google Ad Manager : chemin du bloc vidéo récompensée (ex. /123456/fileo_web_rewarded). Vide : pas de vidéo sur le web. */
  gamRewardedUnit: (env.PUBLIC_GAM_REWARDED_UNIT as string | undefined) ?? "",
  /** Fiche Google Play de l'app Android (applicationId app.fileo.toolkit). */
  playStoreUrl: (env.PUBLIC_PLAY_STORE_URL as string | undefined) || "https://play.google.com/store/apps/details?id=app.fileo.toolkit",
  /** Taille maximale traitée dans le navigateur en gratuit (cahier des charges : 100 Mo). */
  localMaxMb: 100,
  premiumLocalMaxMb: 2048,
  /** ffmpeg.wasm : au-delà, la mémoire du navigateur ne suffit plus. */
  wasmVideoMaxMb: 400,
  /** Cœur ffmpeg.wasm servi par jsDelivr : 31 Mo, au-dessus de la limite de 25 Mo par fichier de Workers. */
  ffmpegCoreUrl: "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm",
};

/**
 * Lien vers la fiche Google Play, dans la langue du site (hl) et marqué pour les
 * statistiques d'acquisition de la Play Console (referrer utm_*).
 */
export function playStoreUrl(lang?: string, placement = "site"): string {
  const url = new URL(CONFIG.playStoreUrl);
  if (lang) url.searchParams.set("hl", lang === "zh" ? "zh-CN" : lang);
  url.searchParams.set("referrer", `utm_source=fileo-web&utm_medium=${placement}`);
  return url.toString();
}
