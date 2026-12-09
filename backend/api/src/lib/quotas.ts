import type { Tool } from "@fileo/catalog";
import { limits, list, type AppEnv, type Limits, type SessionUser } from "../env";
import { quotaExceeded, forbidden, unavailable } from "./errors";
import { dayKey, monthKey, DAY } from "./time";

export type Plan = "guest" | "free" | "premium" | "lifetime";

export const isPaid = (p: Plan) => p === "premium" || p === "lifetime";

/** Offre en cours, d'après les droits que RevenueCat a poussés dans D1. */
export async function resolvePlan(env: AppEnv, user: SessionUser, now = Date.now()): Promise<Plan> {
  const row = await env.DB.prepare(
    `SELECT product_id, expires_at FROM entitlements
     WHERE user_id = ?1 AND entitlement_id = ?2 AND (expires_at IS NULL OR expires_at > ?3)
     ORDER BY expires_at IS NULL DESC LIMIT 1`,
  )
    .bind(user.id, env.PREMIUM_ENTITLEMENT, now)
    .first<{ product_id: string | null; expires_at: number | null }>();
  if (row) {
    const lifetime = row.expires_at === null || list(env.LIFETIME_PRODUCT_IDS).includes(row.product_id ?? "");
    return lifetime ? "lifetime" : "premium";
  }
  return user.kind === "guest" ? "guest" : "free";
}

/* ---------- Compteurs atomiques (une seule requête SQL, pas de course) ---------- */

/** Incrémente le compteur si la limite n'est pas atteinte. Renvoie false sinon. */
export async function takeCounter(db: D1Database, owner: string, period: string, kind: string, limit: number): Promise<boolean> {
  if (limit <= 0) return false;
  const row = await db
    .prepare(
      `INSERT INTO usage_counters (owner, period, kind, count) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT (owner, period, kind) DO UPDATE SET count = count + 1 WHERE count < ?4
       RETURNING count`,
    )
    .bind(owner, period, kind, limit)
    .first<{ count: number }>();
  return row !== null;
}

export async function giveBackCounter(db: D1Database, owner: string, period: string, kind: string, amount = 1): Promise<void> {
  await db
    .prepare(`UPDATE usage_counters SET count = MAX(count - ?4, 0) WHERE owner = ?1 AND period = ?2 AND kind = ?3`)
    .bind(owner, period, kind, amount)
    .run();
}

/** Ajoute `amount` au compteur si le total reste sous `limit`. Renvoie false sinon (rien n'est ajouté). */
export async function takeAmount(db: D1Database, owner: string, period: string, kind: string, amount: number, limit: number): Promise<boolean> {
  if (amount <= 0) return true;
  if (amount > limit) return false;
  const row = await db
    .prepare(
      `INSERT INTO usage_counters (owner, period, kind, count) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (owner, period, kind) DO UPDATE SET count = count + ?4 WHERE count + ?4 <= ?5
       RETURNING count`,
    )
    .bind(owner, period, kind, amount, limit)
    .first<{ count: number }>();
  return row !== null;
}

/** Ajoute `amount` sans plafond (régularisation après coup d'une consommation réelle). */
export async function addAmount(db: D1Database, owner: string, period: string, kind: string, amount: number): Promise<void> {
  if (amount <= 0) return;
  await db
    .prepare(
      `INSERT INTO usage_counters (owner, period, kind, count) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (owner, period, kind) DO UPDATE SET count = count + ?4`,
    )
    .bind(owner, period, kind, amount)
    .run();
}

export async function readCounter(db: D1Database, owner: string, period: string, kind: string): Promise<number> {
  const row = await db
    .prepare(`SELECT count FROM usage_counters WHERE owner = ?1 AND period = ?2 AND kind = ?3`)
    .bind(owner, period, kind)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/* ---------- Crédits gagnés par pub récompensée ---------- */

export const CREDIT_TTL_MS = DAY;

export async function takeCredit(db: D1Database, userId: string, jobId: string, now = Date.now()): Promise<string | null> {
  const row = await db
    .prepare(
      `UPDATE reward_credits SET consumed_at = ?3, job_id = ?2
       WHERE id = (SELECT id FROM reward_credits
                   WHERE user_id = ?1 AND consumed_at IS NULL AND expires_at > ?3
                   ORDER BY granted_at LIMIT 1)
       RETURNING id`,
    )
    .bind(userId, jobId, now)
    .first<{ id: string }>();
  return row?.id ?? null;
}

export async function giveBackCredit(db: D1Database, creditId: string): Promise<void> {
  await db.prepare(`UPDATE reward_credits SET consumed_at = NULL, job_id = NULL WHERE id = ?1`).bind(creditId).run();
}

export async function availableCredits(db: D1Database, userId: string, now = Date.now()): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM reward_credits WHERE user_id = ?1 AND consumed_at IS NULL AND expires_at > ?2`)
    .bind(userId, now)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/* ---------- Règles d'accès ---------- */

/**
 * Ce qui a été « débité » pour une tâche, stocké sur la tâche pour pouvoir
 * le rendre si le traitement échoue de notre fait.
 */
export type Charge =
  | { type: "counter"; owner: string; period: string; kind: string; amount?: number }
  | { type: "credit"; id: string };

export function serverJobLimit(plan: Plan, l: Limits): number {
  switch (plan) {
    case "guest":
      return l.guestServerJobsPerDay;
    case "free":
      return l.freeServerJobsPerDay;
    default:
      return l.premiumServerJobsPerDay;
  }
}

/**
 * Réserve le droit de lancer `tool` pour `user`. Lève une erreur claire sinon.
 * - outil « account » : quota serveur du jour, puis un crédit de pub s'il en reste ;
 * - outil « ai » : Premium (plafond journalier) ou à vie (plafond mensuel), sinon un crédit de pub ;
 * - outil « premium » : Premium seulement.
 */
export async function reserve(
  env: AppEnv,
  user: SessionUser,
  plan: Plan,
  tool: Tool,
  jobId: string,
  now = Date.now(),
): Promise<Charge> {
  const l = limits(env);
  const day = dayKey(now);
  const access = tool.access ?? "account";

  if (access === "premium" && !isPaid(plan)) throw forbidden("premium_required", "Cet outil est réservé au Premium.");

  if (access === "ai") {
    if (plan === "premium") {
      if (await takeCounter(env.DB, user.id, day, "ai", l.premiumAiPerDay)) return { type: "counter", owner: user.id, period: day, kind: "ai" };
      throw quotaExceeded("ai_daily_limit", "Limite quotidienne des fonctions IA atteinte. Elle repart demain.");
    }
    if (plan === "lifetime") {
      const month = monthKey(now);
      if (await takeCounter(env.DB, user.id, month, "ai", l.lifetimeAiPerMonth)) return { type: "counter", owner: user.id, period: month, kind: "ai" };
      throw quotaExceeded("ai_monthly_limit", "Quota mensuel IA de l'offre à vie atteint.");
    }
    const credit = await takeCredit(env.DB, user.id, jobId, now);
    if (credit) return { type: "credit", id: credit };
    throw forbidden("reward_required", "Regardez une courte vidéo ou passez Premium pour utiliser cette fonction IA.");
  }

  if (await takeCounter(env.DB, user.id, day, "server_jobs", serverJobLimit(plan, l))) {
    return { type: "counter", owner: user.id, period: day, kind: "server_jobs" };
  }
  if (!isPaid(plan)) {
    const credit = await takeCredit(env.DB, user.id, jobId, now);
    if (credit) return { type: "credit", id: credit };
    throw quotaExceeded("server_daily_limit", "Traitements serveur gratuits épuisés pour aujourd'hui. Regardez une vidéo pour en débloquer un, ou passez Premium.");
  }
  throw quotaExceeded("fair_use_limit", "Limite d'usage raisonnable atteinte pour aujourd'hui.");
}

export async function refund(env: AppEnv, charge: Charge): Promise<void> {
  if (charge.type === "counter") await giveBackCounter(env.DB, charge.owner, charge.period, charge.kind, charge.amount ?? 1);
  else await giveBackCredit(env.DB, charge.id);
}

/* ---------- Budget global Cloudflare Images (5 000 transformations / mois en gratuit) ---------- */

const GLOBAL = "_global";

/** Réserve une transformation dans le budget du jour et du mois. */
export async function reserveImagesBudget(env: AppEnv, now = Date.now()): Promise<Charge[]> {
  const l = limits(env);
  const month = monthKey(now);
  const day = dayKey(now);
  if (!(await takeCounter(env.DB, GLOBAL, month, "images", l.imagesMonthlyCap))) {
    throw unavailable("images_budget_month", "Cette fonction est momentanément indisponible. Réessayez le mois prochain ou plus tard.");
  }
  if (!(await takeCounter(env.DB, GLOBAL, day, "images", l.imagesDailyCap))) {
    await giveBackCounter(env.DB, GLOBAL, month, "images");
    throw unavailable("images_budget_day", "Cette fonction est très demandée aujourd'hui. Réessayez demain.");
  }
  return [
    { type: "counter", owner: GLOBAL, period: month, kind: "images" },
    { type: "counter", owner: GLOBAL, period: day, kind: "images" },
  ];
}

/* ---------- Budget global Workers AI (10 000 neurones gratuits par jour) ---------- */

/**
 * Réserve une estimation de neurones dans le budget du jour. Au-delà du plafond,
 * la fonction est indisponible plutôt que facturée. La réservation est ensuite
 * ajustée à la consommation réelle (voir settleAiBudget).
 */
export async function reserveAiBudget(env: AppEnv, neurons: number, now = Date.now()): Promise<Charge> {
  const l = limits(env);
  const day = dayKey(now);
  const amount = Math.max(1, Math.ceil(neurons));
  if (!(await takeAmount(env.DB, GLOBAL, day, "ai_neurons", amount, l.aiNeuronsDailyCap ?? 9000))) {
    throw unavailable("ai_budget_day", "Cette fonction IA est très demandée aujourd'hui. Réessayez demain.");
  }
  return { type: "counter", owner: GLOBAL, period: day, kind: "ai_neurons", amount };
}

/** Remplace la réservation par la consommation réelle. Renvoie la charge mise à jour. */
export async function settleAiBudget(env: AppEnv, charge: Charge, actual: number): Promise<Charge> {
  if (charge.type !== "counter" || charge.kind !== "ai_neurons") return charge;
  const reserved = charge.amount ?? 1;
  const real = Math.max(1, Math.ceil(actual));
  if (real < reserved) await giveBackCounter(env.DB, charge.owner, charge.period, charge.kind, reserved - real);
  else if (real > reserved) await addAmount(env.DB, charge.owner, charge.period, charge.kind, real - reserved);
  return { ...charge, amount: real };
}

export function maxInputBytes(plan: Plan, tool: Tool, l: Limits): number {
  const mb =
    tool.engine === "cf-images" ? l.cfImagesMaxInputMb
    : tool.engine === "workers-ai" ? (l.aiMaxInputMb ?? 25)
    : isPaid(plan) ? l.premiumMaxInputMb : l.freeMaxInputMb;
  return mb * 1024 * 1024;
}
