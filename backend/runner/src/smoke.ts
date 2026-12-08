/**
 * Essai réel des moteurs dans le bac à sable (sans Cloudflare) :
 *   docker compose build engines && npm run build && node dist/smoke.js
 * Crée des fichiers de test, puis lance chaque outil serveur avec les mêmes commandes qu'en production.
 */
import { copyFile, mkdtemp, rm, stat, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "./config.js";
import { planFor, VIDEO_BITRATE, videoBitrateFor } from "./engines.js";
import { probeDuration, runInSandbox } from "./sandbox.js";

const cfg: Config = {
  apiUrl: "", runnerToken: "", cfAccountId: "", cfQueueId: "", cfApiToken: "",
  workDir: "", engineImage: process.env.ENGINE_IMAGE ?? "fileo-engines:latest",
  engineMemory: "3g", engineCpus: "1", pollIdleMs: 0,
};

async function fixtures(dir: string) {
  await writeFile(join(dir, "doc.txt"), "Fileo Toolkit\n\nDocument de test pour la conversion Office vers PDF.\n".repeat(40));
  await chmod(dir, 0o777);
  const run = (cmd: string[]) => runInSandbox(cfg, dir, cmd, 120);
  await run(["soffice", "-env:UserInstallation=file:///tmp/lo", "--headless", "--convert-to", "docx", "--outdir", "/work", "/work/doc.txt"]);
  await run(["soffice", "-env:UserInstallation=file:///tmp/lo", "--headless", "--convert-to", "pdf", "--outdir", "/work", "/work/doc.txt"]);
  await run(["ffmpeg", "-hide_banner", "-f", "lavfi", "-i", "testsrc=duration=6:size=1280x720:rate=30", "-f", "lavfi", "-i", "sine=duration=6",
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-c:a", "aac", "-shortest", "/work/clip.mov"]);
}

const cases = [
  { tool: "pdf.compress", engine: "ghostscript", options: { level: "extreme" }, src: "doc.pdf", inExt: "pdf", outExt: "pdf" },
  { tool: "pdf.from-office", engine: "libreoffice", options: {}, src: "doc.docx", inExt: "docx", outExt: "pdf" },
  { tool: "video.compress", engine: "ffmpeg", options: { targetMb: 1 }, src: "clip.mov", inExt: "mov", outExt: "mp4" },
  { tool: "video.convert", engine: "ffmpeg", options: { to: "webm" }, src: "clip.mov", inExt: "mov", outExt: "webm" },
];

async function main() {
  const fx = await mkdtemp(join(tmpdir(), "fileo-fx-"));
  await fixtures(fx);
  let failed = 0;
  for (const c of cases) {
    const dir = await mkdtemp(join(tmpdir(), "fileo-job-"));
    await chmod(dir, 0o777);
    await copyFile(join(fx, c.src), join(dir, `in.${c.inExt}`));
    const t0 = Date.now();
    const plan = planFor(c.tool, c.engine, c.options, c.inExt, c.outExt);
    let duration = 0;
    if (c.engine === "ffmpeg") duration = await probeDuration(cfg, dir, `/work/in.${c.inExt}`);
    const bitrate = videoBitrateFor(Number((c.options as { targetMb?: number }).targetMb ?? 25), duration);
    let ok = true;
    for (const step of plan.steps) {
      const r = await runInSandbox(cfg, dir, step.map((a) => (a === VIDEO_BITRATE ? bitrate : a)), 300);
      if (r.code !== 0) {
        ok = false;
        console.error(c.tool, r.stderrTail);
      }
    }
    const inSize = (await stat(join(dir, `in.${c.inExt}`))).size;
    const outSize = (await stat(join(dir, plan.output.replace("/work/", ""))).catch(() => null))?.size ?? 0;
    ok &&= outSize > 0;
    if (!ok) failed++;
    console.log(`${ok ? "OK " : "KO "} ${c.tool.padEnd(16)} ${String(inSize).padStart(9)} o -> ${String(outSize).padStart(9)} o  ${Date.now() - t0} ms`);
    await rm(dir, { recursive: true, force: true });
  }
  await rm(fx, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

main();
