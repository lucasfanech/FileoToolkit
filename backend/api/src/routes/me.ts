import { Hono } from "hono";
import { limits, type HonoEnv } from "../env";
import { requireUser } from "../auth";
import { availableCredits, isPaid, readCounter, resolvePlan, serverJobLimit } from "../lib/quotas";
import { dayKey, monthKey } from "../lib/time";

export const meRoutes = new Hono<HonoEnv>();
meRoutes.use("*", requireUser);

/** Offre, quotas du jour et crédits de pub restants : de quoi afficher les bons boutons. */
meRoutes.get("/", async (c) => {
  const user = c.get("user");
  const now = Date.now();
  const l = limits(c.env);
  const [plan, row] = await Promise.all([
    resolvePlan(c.env, user, now),
    c.env.DB.prepare(`SELECT email, created_at FROM users WHERE id = ?1`).bind(user.id).first<{ email: string | null; created_at: number }>(),
  ]);
  if (!row) return c.json({ error: { code: "account_deleted", message: "Compte supprimé" } }, 401);
  await c.env.DB.prepare(`UPDATE users SET last_seen_at = ?2 WHERE id = ?1`).bind(user.id, now).run();
  const [serverUsed, aiUsed, credits] = await Promise.all([
    readCounter(c.env.DB, user.id, dayKey(now), "server_jobs"),
    readCounter(c.env.DB, user.id, plan === "lifetime" ? monthKey(now) : dayKey(now), "ai"),
    availableCredits(c.env.DB, user.id, now),
  ]);
  return c.json({
    id: user.id,
    kind: user.kind,
    email: row.email,
    plan,
    ads: !isPaid(plan),
    quotas: {
      serverJobs: { used: serverUsed, limit: serverJobLimit(plan, l), period: "day" },
      ai:
        plan === "premium"
          ? { used: aiUsed, limit: l.premiumAiPerDay, period: "day" }
          : plan === "lifetime"
            ? { used: aiUsed, limit: l.lifetimeAiPerMonth, period: "month" }
            : { used: 0, limit: 0, period: "day", unlockWithReward: true },
      rewardCredits: credits,
    },
  });
});

/**
 * Suppression du compte (exigée par Google Play) : compte, droits, crédits, compteurs,
 * et fichiers encore présents. L'abonnement se résilie dans le Play Store ; RevenueCat garde
 * ses propres données de facturation (obligation comptable).
 */
meRoutes.delete("/", async (c) => {
  const user = c.get("user");
  const jobs = await c.env.DB.prepare(`SELECT input_key, output_key FROM jobs WHERE user_id = ?1 AND purged_at IS NULL`)
    .bind(user.id)
    .all<{ input_key: string; output_key: string | null }>();
  const keys = jobs.results.flatMap((j) => [j.input_key, ...(j.output_key ? [j.output_key] : [])]);
  for (let i = 0; i < keys.length; i += 1000) await c.env.FILES.delete(keys.slice(i, i + 1000));
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE jobs SET purged_at = ?2 WHERE user_id = ?1 AND purged_at IS NULL`).bind(user.id, Date.now()),
    c.env.DB.prepare(`DELETE FROM usage_counters WHERE owner = ?1`).bind(user.id),
    c.env.DB.prepare(`DELETE FROM users WHERE id = ?1`).bind(user.id), // cascade : droits, crédits ; jobs.user_id -> NULL
  ]);
  return c.body(null, 204);
});
