import { Hono } from "hono";
import { limits, list, type HonoEnv } from "../env";
import { requireUser, rateLimit } from "../auth";
import { fetchAdmobKeys, verifyAdmobCallback } from "../lib/admob";
import { badRequest, forbidden, quotaExceeded } from "../lib/errors";
import { hmacSha256, randomId, safeEqual } from "../lib/ids";
import { CREDIT_TTL_MS, giveBackCounter, isPaid, readCounter, resolvePlan, takeCounter } from "../lib/quotas";
import { dayKey, MINUTE } from "../lib/time";

export const rewardRoutes = new Hono<HonoEnv>();

/**
 * Rappel SSV d'AdMob (GET, appelé par les serveurs de Google, pas par l'app).
 * L'app configure ServerSideVerificationOptions avec userId = id Fileo.
 * Chaque récompense valide donne 1 crédit, valable 24 h, pour un traitement serveur ou IA, sans plafond.
 * Chaque transaction AdMob ne compte qu'une fois. On répond 200 même quand on n'accorde rien : sinon AdMob réessaie.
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

  await c.env.DB.prepare(
    `INSERT INTO reward_credits (id, user_id, source, transaction_id, granted_at, expires_at)
     VALUES (?1, ?2, 'admob', ?3, ?4, ?5) ON CONFLICT (transaction_id) DO NOTHING`,
  )
    .bind(randomId(), user.id, reward.transactionId, now, now + CREDIT_TTL_MS)
    .run();
  return c.text("ok");
});

/* ---------- Vidéo récompensée sur le web (Google Ad Manager, GPT) ---------- */

/**
 * GPT n'a pas de rappel serveur signé comme AdMob : le navigateur annonce lui-même la récompense.
 * Pour limiter la triche, le serveur délivre un ticket signé avant la vidéo, n'accepte la réclamation
 * qu'après la durée minimale d'une vidéo, une seule fois par ticket, et plafonne à webRewardsPerDay par compte.
 */
export const WEB_REWARD_MIN_MS = 10_000;
export const WEB_REWARD_TICKET_TTL_MS = 15 * MINUTE;
const WEB_KIND = "web_rewards";

const ticketPayload = (userId: string, nonce: string, startedAt: number) => `webreward.${userId}.${nonce}.${startedAt}`;

rewardRoutes.post("/web/start", requireUser, rateLimit("RL_API"), async (c) => {
  const user = c.get("user");
  const now = Date.now();
  if (isPaid(await resolvePlan(c.env, user, now))) throw forbidden("already_premium", "Premium : pas de publicité");
  const cap = limits(c.env).webRewardsPerDay ?? 20;
  const used = await readCounter(c.env.DB, user.id, dayKey(now), WEB_KIND);
  if (used >= cap) throw quotaExceeded("reward_limit", "Limite de vidéos du jour atteinte");
  const nonce = randomId();
  const sig = await hmacSha256(c.env.SESSION_SECRET, ticketPayload(user.id, nonce, now));
  return c.json({ ticket: `${nonce}.${now}.${sig}`, minSeconds: WEB_REWARD_MIN_MS / 1000, left: cap - used });
});

rewardRoutes.post("/web/claim", requireUser, rateLimit("RL_API"), async (c) => {
  const user = c.get("user");
  const now = Date.now();
  const body = await c.req.json<{ ticket?: unknown }>().catch(() => ({}) as { ticket?: unknown });
  const parts = typeof body.ticket === "string" ? body.ticket.split(".") : [];
  if (parts.length !== 3) throw badRequest("invalid_ticket", "Ticket invalide");
  const [nonce, startedRaw, sig] = parts as [string, string, string];
  const startedAt = Number(startedRaw);
  const expected = await hmacSha256(c.env.SESSION_SECRET, ticketPayload(user.id, nonce, startedAt));
  if (!Number.isFinite(startedAt) || !safeEqual(sig, expected)) throw badRequest("invalid_ticket", "Ticket invalide");
  if (now - startedAt > WEB_REWARD_TICKET_TTL_MS) throw badRequest("invalid_ticket", "Ticket expiré");
  if (now - startedAt < WEB_REWARD_MIN_MS) throw badRequest("reward_too_soon", "Vidéo pas encore terminée");

  const transactionId = `web:${nonce}`;
  const already = await c.env.DB.prepare(`SELECT 1 FROM reward_credits WHERE transaction_id = ?1`).bind(transactionId).first();
  if (already) throw badRequest("invalid_ticket", "Ticket déjà utilisé");

  const day = dayKey(now);
  const cap = limits(c.env).webRewardsPerDay ?? 20;
  if (!(await takeCounter(c.env.DB, user.id, day, WEB_KIND, cap))) throw quotaExceeded("reward_limit", "Limite de vidéos du jour atteinte");
  const res = await c.env.DB.prepare(
    `INSERT INTO reward_credits (id, user_id, source, transaction_id, granted_at, expires_at)
     VALUES (?1, ?2, 'web', ?3, ?4, ?5) ON CONFLICT (transaction_id) DO NOTHING`,
  )
    .bind(randomId(), user.id, transactionId, now, now + CREDIT_TTL_MS)
    .run();
  if (!res.meta.changes) {
    await giveBackCounter(c.env.DB, user.id, day, WEB_KIND);
    throw badRequest("invalid_ticket", "Ticket déjà utilisé");
  }
  return c.json({ granted: 1, left: cap - (await readCounter(c.env.DB, user.id, day, WEB_KIND)) });
});
