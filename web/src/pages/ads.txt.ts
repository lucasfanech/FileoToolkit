import type { APIRoute } from "astro";
import { CONFIG } from "../lib/config";

/** ads.txt pour AdSense : déclare l'éditeur autorisé à vendre les espaces du site. Vide tant qu'AdSense n'est pas configuré. */
export const GET: APIRoute = () => {
  const pub = CONFIG.adsenseClient.replace(/^ca-/, "");
  const body = pub ? `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n` : "";
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
