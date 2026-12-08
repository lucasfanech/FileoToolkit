import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { findTool } from "@fileo/catalog";
import type { HonoEnv } from "../env";
import { getCatalog } from "../catalog";
import { badRequest, conflict, notFound, unauthorized } from "../lib/errors";
import { safeEqual } from "../lib/ids";
import { presignGet, presignPut } from "../lib/presign";
import { completeJob, failJob, getJob, outputFor, publish, type JobRow } from "../jobs";

/**
 * API réservée au service du VPS. Le VPS n'a aucune clé R2 : il reçoit des URL signées
 * pour lire l'entrée et déposer le résultat, et ne voit que la tâche qu'il traite.
 */
export const internalRoutes = new Hono<HonoEnv>();

const requireRunner = createMiddleware<HonoEnv>(async (c, next) => {
  const h = c.req.header("authorization") ?? "";
  if (!c.env.RUNNER_TOKEN || !safeEqual(h, `Bearer ${c.env.RUNNER_TOKEN}`)) throw unauthorized();
  await next();
});
internalRoutes.use("*", requireRunner);

/** Le VPS prend une tâche tirée de la file. 409 = déjà traitée ou annulée : acquitter et passer. */
internalRoutes.post("/jobs/:id/claim", async (c) => {
  const id = c.req.param("id");
  const now = Date.now();
  const job = await getJob(c.env, id);
  if (!job) throw notFound();
  const tool = findTool(await getCatalog(c.env), job.tool_id);
  if (!tool) throw notFound("Outil inconnu");
  const timeoutMs = (tool.timeoutSec ?? 600) * 1000;

  // Reprise possible si un précédent essai est mort sans rien dire (VPS redémarré).
  const claimed = await c.env.DB.prepare(
    `UPDATE jobs SET status = 'running', started_at = ?2, attempts = attempts + 1, progress = 0
     WHERE id = ?1 AND purged_at IS NULL AND (status = 'queued' OR (status = 'running' AND started_at < ?3)) AND attempts < 3
     RETURNING *`,
  )
    .bind(id, now, now - 2 * timeoutMs)
    .first<JobRow>();
  if (!claimed) throw conflict("not_claimable", "Tâche déjà prise, terminée ou annulée.");
  await publish(c.env, claimed);

  const options = JSON.parse(claimed.options_json) as Record<string, unknown>;
  const out = outputFor(tool, options);
  const outputKey = `out/${id}/result.${out.ext}`;
  const ttl = Math.max(900, tool.timeoutSec ?? 600) + 300;
  return c.json({
    jobId: id,
    toolId: tool.id,
    engine: tool.engine,
    options,
    timeoutSec: tool.timeoutSec ?? 600,
    input: { url: await presignGet(c.env, claimed.input_key, ttl), mime: claimed.input_mime, size: claimed.input_size, ext: claimed.input_key.split(".").pop() },
    output: { url: await presignPut(c.env, outputKey, out.mime, ttl), key: outputKey, mime: out.mime, ext: out.ext },
  });
});

internalRoutes.post("/jobs/:id/progress", async (c) => {
  const body = await c.req.json<{ progress?: number }>().catch(() => ({}) as { progress?: number });
  const p = Math.max(0, Math.min(99, Math.round(body.progress ?? 0)));
  const job = await c.env.DB.prepare(`UPDATE jobs SET progress = ?2 WHERE id = ?1 AND status = 'running' RETURNING *`)
    .bind(c.req.param("id"), p)
    .first<JobRow>();
  if (!job) throw conflict("not_running", "La tâche n'est pas en cours.");
  await publish(c.env, job);
  return c.json({ ok: true });
});

internalRoutes.post("/jobs/:id/complete", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ outputKey?: string; outputMime?: string }>().catch(() => null);
  if (!body?.outputKey || !body.outputKey.startsWith(`out/${id}/`)) throw badRequest("invalid_body", "outputKey attendu");
  const head = await c.env.FILES.head(body.outputKey);
  if (!head) throw conflict("output_missing", "Résultat absent de R2");
  const job = await completeJob(c.env, id, { outputKey: body.outputKey, outputMime: body.outputMime ?? "application/octet-stream", outputSize: head.size });
  return c.json({ ok: true, status: job.status });
});

/**
 * Échec. `refundable: true` quand la faute vient du service (délai, panne moteur) :
 * on rend le quota. `false` quand le fichier est en cause (corrompu, protégé).
 */
internalRoutes.post("/jobs/:id/fail", async (c) => {
  const body = await c.req.json<{ errorCode?: string; refundable?: boolean }>().catch(() => ({}) as { errorCode?: string; refundable?: boolean });
  const code = /^[a-z_]{1,40}$/.test(body.errorCode ?? "") ? body.errorCode! : "engine_error";
  const job = await failJob(c.env, c.req.param("id"), code, body.refundable !== false);
  return c.json({ ok: true, status: job.status });
});
