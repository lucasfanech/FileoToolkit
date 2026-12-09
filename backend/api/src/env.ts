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
  freeRewardsPerDay: number;
  premiumAiPerDay: number;
  lifetimeAiPerMonth: number;
  imagesMonthlyCap: number;
  imagesDailyCap: number;
  freeMaxInputMb: number;
  premiumMaxInputMb: number;
  cfImagesMaxInputMb: number;
  /** Taille maximale d'un fichier envoyé à Workers AI (transcription, résumé, traduction, OCR). */
  aiMaxInputMb: number;
  /** Budget global Workers AI par jour UTC, en neurones (10 000 gratuits par jour chez Cloudflare). */
  aiNeuronsDailyCap: number;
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
