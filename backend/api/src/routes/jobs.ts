import { Hono } from "hono";
import { findTool, isServerTool, runsOnWorkersAi, validateOptions } from "@fileo/catalog";
import type { HonoEnv } from "../env";
import { rateLimit, requireUser } from "../auth";
import { getCatalog } from "../catalog";
import { badRequest, notFound } from "../lib/errors";
import { checkWatchSig, createJob, getJob, getOwnJob, SCRUB_OPTIONS, startJob, viewJob } from "../jobs";

export const jobRoutes = new Hono<HonoEnv>();

/**
 * WebSocket de progression. Les navigateurs ne peuvent pas envoyer d'en-tête Authorization
 * sur un WebSocket : l'URL est signée et valable 1 h (fournie par GET /v1/jobs/:id).
 */
jobRoutes.get("/:id/watch", async (c) => {
  const id = c.req.param("id");
  if (!(await checkWatchSig(c.env, id, c.req.query("exp"), c.req.query("sig")))) throw notFound();
  const stub = c.env.JOB_PROGRESS.get(c.env.JOB_PROGRESS.idFromName(id));
  return stub.fetch(c.req.raw);
});

jobRoutes.use("*", requireUser, rateLimit("RL_API"));

/** 1. Créer une tâche : renvoie l'URL signée où envoyer le fichier (PUT direct vers R2). */
jobRoutes.post("/", async (c) => {
  const body = await c.req
    .json<{ tool?: string; options?: Record<string, unknown>; input?: { mime?: string; size?: number } }>()
    .catch(() => null);
  if (!body?.tool || !body.input?.mime || typeof body.input.size !== "number" || body.input.size <= 0) {
    throw badRequest("invalid_body", "Attendu : { tool, options, input: { mime, size } }");
  }
  const tool = findTool(await getCatalog(c.env), body.tool);
  if (!tool || !tool.enabled) throw notFound("Outil inconnu ou désactivé");
  if (!isServerTool(tool)) throw badRequest("local_only", "Cet outil s'exécute sur l'appareil, pas sur le serveur.");
  if (runsOnWorkersAi(tool)) throw badRequest("use_ai_endpoint", "Cet outil IA passe par POST /v1/ai/run, sans fichier envoyé.");
  const opts = validateOptions(tool, body.options);
  if (!opts.ok) throw badRequest("invalid_options", "Options invalides", opts.errors);
  const job = await createJob(c.env, c.get("user"), tool, opts.options, { mime: body.input.mime, size: body.input.size });
  return c.json(job, 201);
});

/** 2. Lancer la tâche une fois le fichier envoyé. */
jobRoutes.post("/:id/start", async (c) => {
  const user = c.get("user");
  const job = await getOwnJob(c.env, user, c.req.param("id"));
  const tool = findTool(await getCatalog(c.env), job.tool_id);
  if (!tool || !tool.enabled) throw notFound("Outil inconnu ou désactivé");
  const started = await startJob(c.env, user, tool, job);
  const fresh = (await getJob(c.env, started.id)) ?? started;
  return c.json(await viewJob(c.env, fresh, new URL(c.req.url).origin), 202);
});

/** 3. Suivre la tâche (ou ouvrir watchUrl) ; quand elle est finie, l'URL de téléchargement est fournie. */
jobRoutes.get("/:id", async (c) => {
  const job = await getOwnJob(c.env, c.get("user"), c.req.param("id"));
  return c.json(await viewJob(c.env, job, new URL(c.req.url).origin));
});

/** Supprimer tout de suite ses fichiers, sans attendre l'expiration. */
jobRoutes.delete("/:id", async (c) => {
  const job = await getOwnJob(c.env, c.get("user"), c.req.param("id"));
  await c.env.FILES.delete([job.input_key, ...(job.output_key ? [job.output_key] : [])]);
  await c.env.DB.prepare(
    `UPDATE jobs SET purged_at = ?2, ${SCRUB_OPTIONS}, status = CASE WHEN status IN ('done', 'awaiting_upload') THEN 'expired' ELSE status END WHERE id = ?1`,
  )
    .bind(job.id, Date.now())
    .run();
  return c.body(null, 204);
});
