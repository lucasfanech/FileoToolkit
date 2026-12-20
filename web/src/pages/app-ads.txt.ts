import type { APIRoute } from "astro";
import { CONFIG } from "../lib/config";

/**
 * app-ads.txt pour AdMob : AdMob le lit à la racine du site développeur indiqué sur la fiche
 * Google Play (fileo.alpinecode.tech) pour vérifier l'app. Même compte éditeur qu'AdSense.
 */
export const GET: APIRoute = () => {
  const pub = CONFIG.adsenseClient.replace(/^ca-/, "");
  const body = pub ? `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n` : "";
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
