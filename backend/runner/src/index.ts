import { createWriteStream, openAsBlob } from "node:fs";
import { chown, mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { claim, complete, fail, NotClaimable, progress, type Claim } from "./api.js";
import { loadConfig, type Config } from "./config.js";
import { detectCsv, EngineUnavailable, parseFfmpegProgress, planFor, VIDEO_BITRATE, videoBitrateFor } from "./engines.js";
import { ack, decodeBody, pull } from "./queue.js";
import { probeDuration, runInSandbox } from "./sandbox.js";

const KEEP_SMALLER = new Set(["pdf.compress"]);

/** Erreur due au fichier de l'utilisateur (corrompu, protégé…) : le quota n'est pas rendu. */
class UserFileError extends Error {}

/**
 * Archive protégée (mot de passe absent ou faux) ou trop volumineuse une fois ouverte :
 * code précis pour le client, et quota rendu puisque rien n'a été produit.
 */
class ArchiveError extends Error {}
const ARCHIVE_ERRORS: Record<number, string> = { 3: "archive_password", 4: "archive_too_large" };

/** Début d'un fichier, sans le charger en entier. */
async function readHead(path: string, bytes: number): Promise<Uint8Array> {
  const f = await open(path);
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(bytes), 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await f.close();
  }
}

const log = (msg: string, extra: Record<string, unknown> = {}) =>
  // Journal sans nom de fichier ni contenu : identifiant de tâche, outil, durée, code d'erreur.
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

async function processJob(cfg: Config, c: Claim): Promise<void> {
  const dir = join(cfg.workDir, c.jobId.replace(/[^A-Za-z0-9_-]/g, ""));
  await mkdir(dir, { recursive: true, mode: 0o770 });
  await chown(dir, 1000, 1000).catch(() => undefined);
  const started = Date.now();
  try {
    // 1. Téléchargement de l'entrée par URL signée (le VPS n'a aucune clé R2).
    const res = await fetch(c.input.url);
    if (!res.ok || !res.body) throw new Error(`lecture R2 : ${res.status}`);
    const inPath = join(dir, `in.${c.input.ext}`);
    // Écriture en flux : un fichier de 500 Mo ne passe pas par la mémoire.
    await pipeline(Readable.fromWeb(res.body as unknown as WebStream), createWriteStream(inPath));
    await chown(inPath, 1000, 1000).catch(() => undefined);
    await progress(cfg, c.jobId, 5);

    // 2. Traitement dans un conteneur jetable.
    const csv = c.input.ext === "csv" ? detectCsv(await readHead(inPath, 65536)) : undefined;
    const plan = planFor(c.toolId, c.engine, c.options, c.input.ext, c.output.ext, csv);
    if (c.engine === "unarchive" && c.options.password) {
      // Par fichier, et non en argument : la ligne de commande est visible sur l'hôte.
      const pw = join(dir, "pw");
      await writeFile(pw, String(c.options.password), { mode: 0o600 });
      await chown(pw, 1000, 1000).catch(() => undefined);
    }
    let duration = 0;
    if (c.engine === "ffmpeg") {
      duration = await probeDuration(cfg, dir, `/work/in.${c.input.ext}`).catch(() => {
        throw new UserFileError("vidéo illisible");
      });
    }
    const bitrate = c.toolId === "video.compress" ? videoBitrateFor(Number(c.options.targetMb ?? 25), duration) : "";
    let lastReported = 0;
    for (const step of plan.steps) {
      const cmd = step.map((a) => (a === VIDEO_BITRATE ? bitrate : a));
      const r = await runInSandbox(cfg, dir, cmd, c.timeoutSec, (chunk) => {
        const p = parseFfmpegProgress(chunk, duration);
        if (p !== null && p >= lastReported + 10) {
          lastReported = p;
          void progress(cfg, c.jobId, Math.max(5, Math.min(95, p)));
        }
      });
      if (r.timedOut) throw new Error("timeout");
      if (r.code !== 0) {
        const archive = c.engine === "unarchive" ? ARCHIVE_ERRORS[r.code ?? 0] : undefined;
        if (archive) throw new ArchiveError(archive);
        log("engine_failed", { job: c.jobId, tool: c.toolId, code: r.code, // Les outils d'archive citent des noms de fichiers : on ne les journalise pas.
          stderr: c.engine === "unarchive" ? "" : r.stderrTail.slice(-300) });
        throw new UserFileError("le moteur a refusé le fichier");
      }
    }

    // 3. Dépôt du résultat par URL signée, puis signalement à l'API.
    let outPath = join(dir, plan.output.replace(/^\/work\//, ""));
    let size = (await stat(outPath).catch(() => null))?.size ?? 0;
    if (size === 0) throw new UserFileError("résultat vide");
    // Une compression ne doit jamais rendre un fichier plus gros : on renvoie alors l'original.
    const inSize = (await stat(inPath)).size;
    if (KEEP_SMALLER.has(c.toolId) && size >= inSize && c.input.ext === c.output.ext) {
      outPath = inPath;
      size = inSize;
    }
    const up = await fetch(c.output.url, { method: "PUT", headers: { "content-type": c.output.mime, "content-length": String(size) }, body: await openAsBlob(outPath) });
    if (!up.ok) throw new Error(`écriture R2 : ${up.status}`);
    await complete(cfg, c.jobId, c.output.key, c.output.mime);
    log("done", { job: c.jobId, tool: c.toolId, ms: Date.now() - started, inBytes: c.input.size, outBytes: size });
  } catch (e) {
    const userFault = e instanceof UserFileError;
    const code = e instanceof ArchiveError ? e.message : e instanceof EngineUnavailable ? "engine_unavailable" : userFault ? "unprocessable_file" : (e as Error).message === "timeout" ? "timeout" : "engine_error";
    log("failed", { job: c.jobId, tool: c.toolId, code, ms: Date.now() - started });
    await fail(cfg, c.jobId, code, !userFault);
  } finally {
    // Rien ne reste sur le disque du VPS.
    await rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  const cfg = loadConfig();
  await mkdir(cfg.workDir, { recursive: true });
  let stopping = false;
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (stopping = true));
  log("runner_started", { api: cfg.apiUrl });

  while (!stopping) {
    let messages;
    try {
      messages = await pull(cfg);
    } catch (e) {
      log("pull_error", { err: String(e) });
      await sleep(10_000);
      continue;
    }
    if (messages.length === 0) {
      await sleep(cfg.pollIdleMs);
      continue;
    }
    for (const m of messages) {
      const body = decodeBody(m);
      if (!body) {
        await ack(cfg, [m.lease_id]);
        continue;
      }
      try {
        const c = await claim(cfg, body.jobId);
        await processJob(cfg, c);
        await ack(cfg, [m.lease_id]);
      } catch (e) {
        if (e instanceof NotClaimable) {
          await ack(cfg, [m.lease_id]);
        } else {
          // API injoignable : on rend le message à la file, il reviendra dans 30 s.
          log("claim_error", { job: body.jobId, err: String(e) });
          await ack(cfg, [], [{ lease_id: m.lease_id, delay_seconds: 30 }]).catch(() => undefined);
        }
      }
    }
  }
  log("runner_stopped");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
