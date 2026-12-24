import type { AppEnv } from "../env";
import { failJob, publish, SCRUB_OPTIONS, type JobRow } from "../jobs";
import { DAY, HOUR } from "../lib/time";

/**
 * Promesse « zéro rétention » : un fichier envoyé au serveur est supprimé au plus tard 1 h après le traitement.
 * - l'entrée est effacée dès la fin du traitement (jobs.ts) ;
 * - la sortie expire FILE_TTL_MINUTES (45 min) après la fin ;
 * - ce Cron passe toutes les 15 min : suppression effective sous 1 h ;
 * - filet de sécurité : tout objet de plus d'1 h sans tâche active est effacé,
 *   et la règle de cycle de vie R2 (1 jour, le minimum) rattrape un éventuel oubli.
 */
export async function purgeExpiredFiles(env: AppEnv, now = Date.now()): Promise<{ purged: number; orphans: number; stale: number }> {
  // 1. Tâches bloquées (VPS en panne, client parti avant l'envoi) : on abandonne et on rend le quota.
  const stale = await env.DB.prepare(
    `SELECT id FROM jobs WHERE status IN ('queued', 'running') AND COALESCE(started_at, queued_at) < ?1 LIMIT 100`,
  )
    .bind(now - 6 * HOUR)
    .all<{ id: string }>();
  for (const { id } of stale.results) {
    try {
      await failJob(env, id, "timeout", true, now);
    } catch {
      // déjà terminée entre-temps
    }
  }

  // 2. Fichiers arrivés à expiration.
  const expired = await env.DB.prepare(
    `SELECT * FROM jobs WHERE purged_at IS NULL AND expires_at <= ?1 AND status NOT IN ('queued', 'running') LIMIT 500`,
  )
    .bind(now)
    .all<JobRow>();
  const keys = expired.results.flatMap((j) => [j.input_key, ...(j.output_key ? [j.output_key] : [])]);
  for (let i = 0; i < keys.length; i += 1000) await env.FILES.delete(keys.slice(i, i + 1000));
  if (expired.results.length) {
    const ids = expired.results.map((j) => j.id);
    const ph = ids.map((_, i) => `?${i + 2}`).join(",");
    await env.DB.prepare(
      `UPDATE jobs SET purged_at = ?1, ${SCRUB_OPTIONS}, status = CASE WHEN status IN ('done', 'awaiting_upload') THEN 'expired' ELSE status END WHERE id IN (${ph})`,
    )
      .bind(now, ...ids)
      .run();
    await Promise.all(
      expired.results.filter((j) => j.status === "done").map((j) => publish(env, { ...j, status: "expired" }).catch(() => {})),
    );
  }

  // 3. Filet de sécurité : objets de plus d'1 h dont la tâche n'est pas en cours.
  let orphans = 0;
  for (const prefix of ["in/", "out/"]) {
    let cursor: string | undefined;
    do {
      const page = await env.FILES.list({ prefix, cursor, limit: 1000 });
      const old = page.objects.filter((o) => o.uploaded.getTime() < now - HOUR);
      if (old.length) {
        const jobIds = [...new Set(old.map((o) => o.key.split("/")[1]!))];
        const ph = jobIds.map((_, i) => `?${i + 1}`).join(",");
        const active = await env.DB.prepare(`SELECT id FROM jobs WHERE id IN (${ph}) AND status IN ('queued', 'running')`)
          .bind(...jobIds)
          .all<{ id: string }>();
        const keep = new Set(active.results.map((r) => r.id));
        const del = old.filter((o) => !keep.has(o.key.split("/")[1]!)).map((o) => o.key);
        if (del.length) await env.FILES.delete(del);
        orphans += del.length;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  return { purged: keys.length, orphans, stale: stale.results.length };
}

/** Ménage quotidien : journaux 30 jours, comptes invités inactifs 90 jours, compteurs et crédits périmés. */
export async function dailyCleanup(env: AppEnv, now = Date.now()) {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM jobs WHERE created_at < ?1 AND (purged_at IS NOT NULL OR status IN ('failed', 'expired'))`).bind(now - 30 * DAY),
    env.DB.prepare(`DELETE FROM revenuecat_events WHERE received_at < ?1`).bind(now - 30 * DAY),
    env.DB.prepare(`DELETE FROM reward_credits WHERE expires_at < ?1`).bind(now - 7 * DAY),
    env.DB.prepare(`DELETE FROM usage_counters WHERE period < ?1`).bind(new Date(now - 40 * DAY).toISOString().slice(0, 10)),
    env.DB.prepare(
      `DELETE FROM users WHERE kind = 'guest' AND last_seen_at < ?1
       AND NOT EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = users.id)`,
    ).bind(now - 90 * DAY),
  ]);
}

