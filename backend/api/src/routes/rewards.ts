import { Hono } from "hono";
import { limits, list, type HonoEnv } from "../env";
import { fetchAdmobKeys, verifyAdmobCallback } from "../lib/admob";
import { randomId } from "../lib/ids";
import { CREDIT_TTL_MS, takeCounter } from "../lib/quotas";
import { dayKey } from "../lib/time";

export const rewardRoutes = new Hono<HonoEnv>();

/**
 * Rappel SSV d'AdMob (GET, appelé par les serveurs de Google, pas par l'app).
 * L'app configure ServerSideVerificationOptions avec userId = id Fileo.
 * Chaque récompense valide donne 1 crédit, valable 24 h, pour un traitement serveur ou IA.
 * On répond 200 même quand on n'accorde rien (plafond atteint) : sinon AdMob réessaie.
 */
rewardRoutes.get("/admob/ssv", async (c) => {
  const rawQuery = new URL(c.req.url).search.replace(/^\?/, "");
  const reward = await verifyAdmobCallback(rawQuery, await fetchAdmobKeys());
  if (!reward) return c.text("invalid signature", 400);
  if (!reward.userId) return c.text("ok");

  const allowedUnits = list(c.env.ADMOB_AD_UNIT_IDS);
  if (allowedUnits.length && !allowedUnits.includes(reward.adUnit)) return c.text("unknown ad unit", 400);

  const user = await c.env.DB.prepare(`SELECT id FROM users WHERE id = ?1`).bind(reward.userId).first<{ id: string }>();
  if (!user) return c.text("ok");

  const now = Date.now();
  const already = await c.env.DB.prepare(`SELECT 1 FROM reward_credits WHERE transaction_id = ?1`).bind(reward.transactionId).first();
  if (already) return c.text("ok");
  if (!(await takeCounter(c.env.DB, user.id, dayKey(now), "rewards", limits(c.env).freeRewardsPerDay))) return c.text("ok");

  await c.env.DB.prepare(
    `INSERT INTO reward_credits (id, user_id, source, transaction_id, granted_at, expires_at)
     VALUES (?1, ?2, 'admob', ?3, ?4, ?5) ON CONFLICT (transaction_id) DO NOTHING`,
  )
    .bind(randomId(), user.id, reward.transactionId, now, now + CREDIT_TTL_MS)
    .run();
  return c.text("ok");
});
