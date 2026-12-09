import { runsOnVps, type Tool } from "@fileo/catalog";
import { limits, type AppEnv, type SessionUser } from "./env";
import type { JobUpdate } from "./do/job-progress";
import { badRequest, conflict, notFound, tooLarge, ApiError } from "./lib/errors";
import { extensionFor, matchesAccepted, sniff, type Kind } from "./lib/filetype";
import { AiInputError, estimateNeurons, isBudgetError, runAiTool, type AiBinding } from "./ai";
import { hmacSha256, randomId, safeEqual } from "./lib/ids";
import { presignGet, presignPut } from "./lib/presign";
import { maxInputBytes, refund, reserve, reserveAiBudget, reserveImagesBudget, resolvePlan, settleAiBudget, type Charge } from "./lib/quotas";
import { MINUTE } from "./lib/time";

export type JobStatus = JobUpdate["status"];

export interface JobRow {
  id: string;
  user_id: string | null;
  tool_id: string;
  engine: string;
  status: JobStatus;
  progress: number;
  options_json: string;
  input_mime: string;
  input_key: string;
  input_size: number | null;
  output_key: string | null;
  output_mime: string | null;
  output_size: number | null;
  charge_json: string | null;
  error_code: string | null;
  attempts: number;
  created_at: number;
  queued_at: number | null;
  started_at: number | null;
  finished_at: number | null;
  expires_at: number;
  purged_at: number | null;
}

/** Message déposé dans la file : uniquement l'identifiant, le reste est lu dans D1. */
export interface QueueMessage {
  jobId: string;
}

const ttlMs = (env: AppEnv) => Number(env.FILE_TTL_MINUTES) * MINUTE;
const urlTtl = (env: AppEnv) => Number(env.SIGNED_URL_TTL_SECONDS);

const OUTPUT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  tiff: "image/tiff",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
  avi: "video/x-msvideo",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  odt: "application/vnd.oasis.opendocument.text",
  epub: "application/epub+zip",
  mobi: "application/x-mobipocket-ebook",
  azw3: "application/vnd.amazon.ebook",
  txt: "text/plain; charset=utf-8",
  srt: "text/plain; charset=utf-8",
};

/** Extension et type du fichier produit (option « to » quand l'outil en a une). */
export function outputFor(tool: Tool, options: Record<string, unknown>): { ext: string; mime: string } {
  const to = typeof options.to === "string" ? options.to : undefined;
  const ext = tool.output.ext === "auto" ? (to ?? "bin") : to && tool.options.to ? to : tool.output.ext;
  return { ext, mime: OUTPUT_MIME[ext] ?? tool.output.mime };
}

export async function getJob(env: AppEnv, id: string): Promise<JobRow | null> {
  return env.DB.prepare(`SELECT * FROM jobs WHERE id = ?1`).bind(id).first<JobRow>();
}

export async function getOwnJob(env: AppEnv, user: SessionUser, id: string): Promise<JobRow> {
  const job = await getJob(env, id);
  if (!job || job.user_id !== user.id) throw notFound("Tâche introuvable");
  return job;
}

export async function publish(env: AppEnv, job: Pick<JobRow, "id" | "status" | "progress" | "error_code">, extra: Partial<JobUpdate> = {}) {
  const stub = env.JOB_PROGRESS.get(env.JOB_PROGRESS.idFromName(job.id)) as unknown as { publish(u: JobUpdate): Promise<void> };
  await stub.publish({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    ...(job.error_code ? { errorCode: job.error_code } : {}),
    at: Date.now(),
    ...extra,
  });
}

/* ---------- 1. Création : réservation d'une URL d'envoi ---------- */

export async function createJob(
  env: AppEnv,
  user: SessionUser,
  tool: Tool,
  options: Record<string, string | number | boolean>,
  input: { mime: string; size: number },
  now = Date.now(),
) {
  if (!tool.inputs.mime.includes(input.mime)) {
    throw badRequest("unsupported_type", `Type de fichier non pris en charge par cet outil : ${input.mime}`);
  }
  const plan = await resolvePlan(env, user, now);
  const max = maxInputBytes(plan, tool, limits(env));
  if (input.size > max) throw tooLarge(`Fichier trop volumineux : ${Math.floor(max / 1048576)} Mo maximum avec votre offre.`);

  const id = randomId();
  const inputKey = `in/${id}/input.${extensionFor(input.mime)}`;
  await env.DB.prepare(
    `INSERT INTO jobs (id, user_id, tool_id, engine, status, options_json, input_mime, input_key, input_size, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, 'awaiting_upload', ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(id, user.id, tool.id, tool.engine, JSON.stringify(options), input.mime, inputKey, input.size, now, now + ttlMs(env))
    .run();

  const uploadUrl = await presignPut(env, inputKey, input.mime, urlTtl(env));
  return {
    id,
    status: "awaiting_upload" as const,
    upload: { method: "PUT", url: uploadUrl, headers: { "content-type": input.mime }, expiresAt: now + urlTtl(env) * 1000 },
  };
}

/* ---------- 2. Démarrage : contrôles, quota, puis file ou Cloudflare Images ---------- */

export async function startJob(env: AppEnv, user: SessionUser, tool: Tool, job: JobRow, now = Date.now()): Promise<JobRow> {
  if (job.status !== "awaiting_upload") throw conflict("already_started", "Cette tâche est déjà lancée.");

  const head = await env.FILES.head(job.input_key);
  if (!head) throw conflict("upload_missing", "Le fichier n'a pas encore été reçu.");

  const plan = await resolvePlan(env, user, now);
  const max = maxInputBytes(plan, tool, limits(env));
  if (head.size > max) {
    await failEarly(env, job, "file_too_large");
    throw tooLarge(`Fichier trop volumineux : ${Math.floor(max / 1048576)} Mo maximum avec votre offre.`);
  }

  const firstBytes = await env.FILES.get(job.input_key, { range: { offset: 0, length: 68 } });
  const kind = sniff(new Uint8Array(firstBytes ? await firstBytes.arrayBuffer() : new ArrayBuffer(0)));
  if (!matchesAccepted(kind, tool.inputs.mime)) {
    await failEarly(env, job, "file_type_mismatch");
    throw new ApiError(415, "file_type_mismatch", "Le contenu du fichier ne correspond pas au format attendu.");
  }

  const charges: Charge[] = [await reserve(env, user, plan, tool, job.id, now)];
  try {
    if (tool.engine === "cf-images") charges.push(...(await reserveImagesBudget(env, now)));
    if (tool.engine === "workers-ai") charges.push(await reserveAiBudget(env, estimateNeurons(tool, head.size), now));
  } catch (e) {
    await Promise.all(charges.map((c) => refund(env, c)));
    throw e;
  }

  if (runsOnVps(tool)) {
    await env.DB.prepare(
      `UPDATE jobs SET status = 'queued', input_size = ?2, charge_json = ?3, queued_at = ?4 WHERE id = ?1`,
    )
      .bind(job.id, head.size, JSON.stringify(charges), now)
      .run();
    // contentType « json » : obligatoire pour une lecture en HTTP pull (le format v8 par défaut est illisible hors Worker).
    await env.JOBS_QUEUE.send({ jobId: job.id } satisfies QueueMessage, { contentType: "json" });
    const queued = { ...job, status: "queued" as const, input_size: head.size, queued_at: now };
    await publish(env, queued, { queuePosition: await queuePosition(env, queued) });
    return queued;
  }

  await env.DB.prepare(`UPDATE jobs SET status = 'running', input_size = ?2, charge_json = ?3, started_at = ?4 WHERE id = ?1`)
    .bind(job.id, head.size, JSON.stringify(charges), now)
    .run();

  if (tool.engine === "workers-ai") return runWorkersAiJob(env, tool, job, kind, head.size, charges);

  // Cloudflare Images : traitement synchrone dans le Worker (flux, sans charger l'image en mémoire).
  try {
    const { ext, mime } = outputFor(tool, JSON.parse(job.options_json));
    const outputKey = `out/${job.id}/result.${ext}`;
    const src = await env.FILES.get(job.input_key);
    if (!src) throw new Error("entrée disparue");
    const result = await env.IMAGES.input(src.body)
      .transform(imageTransformFor(tool))
      .output({ format: mime as "image/png" });
    const put = await env.FILES.put(outputKey, result.response().body, { httpMetadata: { contentType: mime } });
    return await completeJob(env, job.id, { outputKey, outputMime: mime, outputSize: put?.size ?? 0 });
  } catch (e) {
    console.error("cf-images", job.id, String(e));
    return await failJob(env, job.id, "engine_error", true);
  }
}

/**
 * Workers AI : traitement synchrone dans le Worker, résultat texte (UTF-8) écrit dans R2.
 * Le budget de neurones réservé est ramené à la consommation réelle. En cas d'échec,
 * le quota ou le crédit de l'utilisateur est rendu ; les neurones déjà consommés restent comptés.
 */
async function runWorkersAiJob(env: AppEnv, tool: Tool, job: JobRow, kind: Kind, size: number, charges: Charge[]): Promise<JobRow> {
  let called = false;
  const ai: AiBinding = {
    run: (model, inputs) => {
      called = true;
      return (env.AI as unknown as AiBinding).run(model, inputs);
    },
    toMarkdown: (doc, options) => (env.AI as unknown as AiBinding).toMarkdown(doc, options),
  };
  const read = async () => {
    const src = await env.FILES.get(job.input_key);
    if (!src) throw new Error("entrée disparue");
    return src;
  };
  const budgetIndex = charges.findIndex((c) => c.type === "counter" && c.kind === "ai_neurons");
  try {
    const options = JSON.parse(job.options_json) as Record<string, unknown>;
    const { ext, mime } = outputFor(tool, options);
    const result = await runAiTool(ai, tool, options, { kind, mime: job.input_mime, size, read });
    if (budgetIndex >= 0) {
      charges[budgetIndex] = await settleAiBudget(env, charges[budgetIndex]!, result.neurons);
      await env.DB.prepare(`UPDATE jobs SET charge_json = ?2 WHERE id = ?1`).bind(job.id, JSON.stringify(charges)).run();
    }
    const outputKey = `out/${job.id}/result.${ext}`;
    const body = new TextEncoder().encode(result.text.endsWith("\n") ? result.text : `${result.text}\n`);
    const put = await env.FILES.put(outputKey, body, { httpMetadata: { contentType: mime } });
    return await completeJob(env, job.id, { outputKey, outputMime: mime, outputSize: put?.size ?? body.byteLength });
  } catch (e) {
    const code = e instanceof AiInputError ? e.code : isBudgetError(e) ? "ai_budget_day" : "engine_error";
    if (!(e instanceof AiInputError)) console.error("workers-ai", job.id, tool.id, String(e));
    if (called && budgetIndex >= 0 && code !== "ai_budget_day") {
      // Le modèle a tourné : on garde la réservation de neurones, on ne rend que la part de l'utilisateur.
      const userCharges = charges.filter((_, i) => i !== budgetIndex);
      await env.DB.prepare(`UPDATE jobs SET charge_json = ?2 WHERE id = ?1`).bind(job.id, JSON.stringify(userCharges)).run();
    }
    return await failJob(env, job.id, code, true);
  }
}

/** Paramètres Cloudflare Images par outil. */
export function imageTransformFor(tool: Tool): ImageTransform {
  switch (tool.id) {
    case "image.remove-background":
      // Modèle BiRefNet via Workers AI ; facturé comme une transformation standard.
      return { segment: "foreground" };
    default:
      throw new Error(`pas de transformation Images pour ${tool.id}`);
  }
}

async function failEarly(env: AppEnv, job: JobRow, code: string) {
  await env.FILES.delete(job.input_key);
  await env.DB.prepare(`UPDATE jobs SET status = 'failed', error_code = ?2, finished_at = ?3 WHERE id = ?1`).bind(job.id, code, Date.now()).run();
}

export async function queuePosition(env: AppEnv, job: Pick<JobRow, "queued_at">): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running') AND queued_at < ?1`)
    .bind(job.queued_at ?? Date.now())
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/* ---------- 3. Fin : succès ou échec ---------- */

export async function completeJob(env: AppEnv, id: string, out: { outputKey: string; outputMime: string; outputSize: number }, now = Date.now()) {
  const job = await env.DB.prepare(
    `UPDATE jobs SET status = 'done', progress = 100, output_key = ?2, output_mime = ?3, output_size = ?4, finished_at = ?5, expires_at = ?6
     WHERE id = ?1 AND status = 'running' RETURNING *`,
  )
    .bind(id, out.outputKey, out.outputMime, out.outputSize, now, now + ttlMs(env))
    .first<JobRow>();
  if (!job) throw conflict("not_running", "La tâche n'est pas en cours.");
  // L'entrée n'a plus d'utilité : suppression immédiate.
  await env.FILES.delete(job.input_key);
  await publish(env, job);
  return job;
}

/**
 * `refundable` : l'échec vient de nous (moteur, délai, panne), pas du fichier.
 * On rend alors le quota ou le crédit consommé.
 */
export async function failJob(env: AppEnv, id: string, errorCode: string, refundable: boolean, now = Date.now()) {
  const job = await env.DB.prepare(
    `UPDATE jobs SET status = 'failed', error_code = ?2, finished_at = ?3 WHERE id = ?1 AND status IN ('queued', 'running') RETURNING *`,
  )
    .bind(id, errorCode, now)
    .first<JobRow>();
  if (!job) throw conflict("not_running", "La tâche n'est pas en cours.");
  if (refundable && job.charge_json) {
    for (const c of JSON.parse(job.charge_json) as Charge[]) await refund(env, c);
  }
  await env.FILES.delete([job.input_key, ...(job.output_key ? [job.output_key] : [])]);
  await publish(env, job);
  return job;
}

/* ---------- Vue client ---------- */

export async function watchUrl(env: AppEnv, origin: string, id: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + 3600;
  const sig = await hmacSha256(env.SESSION_SECRET, `watch:${id}:${exp}`);
  const u = new URL(`/v1/jobs/${id}/watch`, origin);
  u.protocol = u.protocol === "http:" ? "ws:" : "wss:";
  u.searchParams.set("exp", String(exp));
  u.searchParams.set("sig", sig);
  return u.toString();
}

export async function checkWatchSig(env: AppEnv, id: string, exp: string | undefined, sig: string | undefined, now = Date.now()) {
  if (!exp || !sig || Number(exp) * 1000 < now) return false;
  return safeEqual(await hmacSha256(env.SESSION_SECRET, `watch:${id}:${exp}`), sig);
}

export async function viewJob(env: AppEnv, job: JobRow, origin: string, now = Date.now()) {
  const base = {
    id: job.id,
    tool: job.tool_id,
    status: job.status,
    progress: job.progress,
    createdAt: job.created_at,
    expiresAt: job.expires_at,
    ...(job.error_code ? { error: job.error_code } : {}),
  };
  if (job.status === "queued") return { ...base, queuePosition: await queuePosition(env, job), watchUrl: await watchUrl(env, origin, job.id, now) };
  if (job.status === "running") return { ...base, watchUrl: await watchUrl(env, origin, job.id, now) };
  if (job.status === "done" && job.output_key && !job.purged_at && job.expires_at > now) {
    const ext = job.output_key.split(".").pop();
    const name = `fileo-${job.tool_id.replace(/\./g, "-")}.${ext}`;
    return {
      ...base,
      download: {
        url: await presignGet(env, job.output_key, urlTtl(env), name),
        mime: job.output_mime,
        size: job.output_size,
        expiresAt: Math.min(now + urlTtl(env) * 1000, job.expires_at),
      },
    };
  }
  return base;
}
