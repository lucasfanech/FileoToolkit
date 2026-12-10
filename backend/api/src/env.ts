/** Secrets posés avec `wrangler secret put` (voir wrangler.jsonc). */
export interface Secrets {
  SESSION_SECRET: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  RUNNER_TOKEN: string;
  REVENUECAT_WEBHOOK_AUTH: string;
  TURNSTILE_SECRET?: string;
}

export type AppEnv = Cloudflare.Env & Secrets;

export interface Limits {
  guestServerJobsPerDay: number;
  freeServerJobsPerDay: number;
  premiumServerJobsPerDay: number;
  premiumAiPerDay: number;
  lifetimeAiPerMonth: number;
  imagesMonthlyCap: number;
  imagesDailyCap: number;
  freeMaxInputMb: number;
  premiumMaxInputMb: number;
  cfImagesMaxInputMb: number;
  /** Appels Workers AI par jour, tous comptes confondus (offre gratuite : 10 000 neurones / jour). */
  aiGlobalDailyCap: number;
  /** Vidéos récompensées sur le web, par compte et par jour (pas de vérification serveur côté Google). */
  webRewardsPerDay?: number;
}

export function limits(env: AppEnv): Limits {
  return JSON.parse(env.LIMITS) as Limits;
}

export function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface SessionUser {
  id: string;
  kind: "guest" | "google";
}

/** Variables Hono disponibles dans les routes. */
export type HonoEnv = {
  Bindings: AppEnv;
  Variables: { user: SessionUser };
};
