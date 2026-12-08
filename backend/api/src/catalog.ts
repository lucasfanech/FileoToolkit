import { catalog as bundled, type Catalog } from "@fileo/catalog";
import type { AppEnv } from "./env";

let cache: { value: Catalog; until: number } | null = null;

/**
 * Catalogue d'outils : KV (clé « catalog ») pour activer ou couper un outil sans redéployer,
 * sinon la version embarquée dans le Worker.
 */
export async function getCatalog(env: AppEnv): Promise<Catalog> {
  if (cache && cache.until > Date.now()) return cache.value;
  const fromKv = await env.CONFIG.get<Catalog>("catalog", { type: "json", cacheTtl: 300 }).catch(() => null);
  const value = fromKv ?? bundled;
  cache = { value, until: Date.now() + 60_000 };
  return value;
}
