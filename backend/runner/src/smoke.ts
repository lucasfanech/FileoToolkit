/**
 * Essai réel des moteurs dans le bac à sable (sans Cloudflare) :
 *   docker compose build engines && npm run build && node dist/smoke.js
 * Crée des fichiers de test, puis lance chaque outil serveur avec les mêmes commandes qu'en production.
 */
import { copyFile, mkdtemp, readFile, rm, stat, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "./config.js";
import { detectCsv, planFor, VIDEO_BITRATE, videoBitrateFor } from "./engines.js";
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
  await writeFile(join(dir, "doc.fodp"), `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.presentation"><office:body><office:presentation><draw:page draw:name="p1"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="20cm" svg:height="4cm"><draw:text-box><text:p>Bonjour Fileo</text:p></draw:text-box></draw:frame></draw:page></office:presentation></office:body></office:document>`);
  // Document de chaque famille, CSV « à la française », archive protégée, vidéo avec sous-titres.
  await writeFile(join(dir, "table.csv"), "Nom;Prix\nCafé;2,50\nThé;1,20\n");
  await run(["soffice", "-env:UserInstallation=file:///tmp/lo", "--headless", "--infilter=CSV:59,34,76,1", "--convert-to", "xlsx", "--outdir", "/work", "/work/table.csv"]);
  await run(["soffice", "-env:UserInstallation=file:///tmp/lo", "--headless", "--convert-to", "odp", "--outdir", "/work", "/work/doc.fodp"]);
  await run(["7zz", "a", "-psecret", "-mhe=on", "/work/locked.7z", "/work/doc.txt", "/work/table.csv"]);
  await writeFile(join(dir, "s.srt"), "1\n00:00:00,000 --> 00:00:06,000\nBonjour, 你好, مرحبا\n");
  await run(["ffmpeg", "-hide_banner", "-i", "/work/clip.mov", "-i", "/work/s.srt", "-map", "0", "-map", "1", "-c", "copy", "-c:s", "srt", "/work/clip.mkv"]);
}

const cases = [
  { tool: "pdf.compress", engine: "ghostscript", options: { level: "extreme" }, src: "doc.pdf", inExt: "pdf", outExt: "pdf" },
  { tool: "pdf.from-office", engine: "libreoffice", options: {}, src: "doc.docx", inExt: "docx", outExt: "pdf" },
  { tool: "video.compress", engine: "ffmpeg", options: { targetMb: 1 }, src: "clip.mov", inExt: "mov", outExt: "mp4" },
  { tool: "video.convert", engine: "ffmpeg", options: { to: "webm" }, src: "clip.mov", inExt: "mov", outExt: "webm" },
  { tool: "video.burn-subtitles", engine: "ffmpeg", options: { subSize: "medium" }, src: "clip.mkv", inExt: "mkv", outExt: "mp4" },
  { tool: "document.convert", engine: "libreoffice", options: { to: "odt" }, src: "doc.docx", inExt: "docx", outExt: "odt" },
  { tool: "document.convert", engine: "libreoffice", options: { to: "xlsx" }, src: "table.csv", inExt: "csv", outExt: "xlsx" },
  { tool: "document.convert", engine: "libreoffice", options: { to: "csv" }, src: "table.xlsx", inExt: "xlsx", outExt: "csv" },
  { tool: "document.convert", engine: "libreoffice", options: { to: "ods" }, src: "table.xlsx", inExt: "xlsx", outExt: "ods" },
  { tool: "document.convert", engine: "libreoffice", options: { to: "pptx" }, src: "doc.odp", inExt: "odp", outExt: "pptx" },
  { tool: "archive.extract", engine: "unarchive", options: { password: "secret" }, src: "locked.7z", inExt: "7z", outExt: "zip" },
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
    const csv = c.inExt === "csv" ? detectCsv(await readFile(join(dir, "in.csv"))) : undefined;
    const plan = planFor(c.tool, c.engine, c.options, c.inExt, c.outExt, csv);
    const password = (c.options as { password?: string }).password;
    if (password) await writeFile(join(dir, "pw"), password);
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
    console.log(`${ok ? "OK " : "KO "} ${c.tool.padEnd(20)} ${String(inSize).padStart(9)} o -> ${String(outSize).padStart(9)} o  ${Date.now() - t0} ms`);
    await rm(dir, { recursive: true, force: true });
  }
  await rm(fx, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

main();
