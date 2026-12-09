/**
 * Vidéo et audio dans le navigateur : ffmpeg.wasm (un seul fil), chargé au premier usage.
 * Le cœur (31 Mo) vient de jsDelivr puis reste en cache.
 */
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { CONFIG } from "../lib/config";
import { ToolError, type OutFile, type Opts, type Progress } from "./types";
import { baseName } from "./sniff";

let instance: Promise<FFmpeg> | null = null;

async function load(onProgress?: Progress): Promise<FFmpeg> {
  if (!instance) {
    instance = (async () => {
      const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import("@ffmpeg/ffmpeg"), import("@ffmpeg/util")]);
      const ff = new FFmpeg();
      onProgress?.(0, "engine");
      await ff.load({
        coreURL: await toBlobURL(`${CONFIG.ffmpegCoreUrl}/ffmpeg-core.js`, "text/javascript"),
        wasmURL: await toBlobURL(`${CONFIG.ffmpegCoreUrl}/ffmpeg-core.wasm`, "application/wasm"),
      });
      return ff;
    })().catch((e) => {
      instance = null;
      throw e;
    });
  }
  return instance;
}

function parseTime(s: string | number | boolean | undefined): number | null {
  if (s === undefined || s === "" || s === false) return null;
  const parts = String(s).trim().replace(",", ".").split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

async function withInput<T>(file: File, onProgress: Progress | undefined, fn: (ff: FFmpeg, input: string, log: string[]) => Promise<T>): Promise<T> {
  const ff = await load(onProgress);
  const log: string[] = [];
  const onLog = ({ message }: { message: string }) => { log.push(message); if (log.length > 400) log.shift(); };
  const onProg = ({ progress }: { progress: number }) => onProgress?.(Math.max(0, Math.min(1, progress)));
  ff.on("log", onLog);
  ff.on("progress", onProg);
  const dir = `/in${Date.now()}`;
  await ff.createDir(dir);
  // WORKERFS : le fichier est lu à la demande, sans copie complète en mémoire.
  await ff.mount("WORKERFS" as any, { files: [file] }, dir);
  try {
    return await fn(ff, `${dir}/${file.name}`, log);
  } finally {
    ff.off("log", onLog);
    ff.off("progress", onProg);
    await ff.unmount(dir).catch(() => {});
    await ff.deleteDir(dir).catch(() => {});
  }
}

async function durationOf(ff: FFmpeg, input: string, log: string[]): Promise<number> {
  log.length = 0;
  await ff.exec(["-hide_banner", "-i", input]).catch(() => {});
  const m = log.join("\n").match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0;
}

async function runTo(ff: FFmpeg, args: string[], out: string, mime: string, log: string[]): Promise<Blob> {
  const code = await ff.exec(args);
  let data: Uint8Array | string;
  try { data = await ff.readFile(out); } catch { data = new Uint8Array(); }
  await ff.deleteFile(out).catch(() => {});
  if (code !== 0 || typeof data === "string" || data.length === 0) {
    console.warn(log.slice(-15).join("\n"));
    throw new ToolError("unprocessable_file");
  }
  return new Blob([data as BlobPart], { type: mime });
}

const VIDEO_MIME: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", mkv: "video/x-matroska", webm: "video/webm", avi: "video/x-msvideo" };
const AUDIO: Record<string, { ext: string; mime: string; args: (br?: string) => string[] }> = {
  mp3: { ext: "mp3", mime: "audio/mpeg", args: (br) => ["-c:a", "libmp3lame", ...(br ? ["-b:a", `${br}k`] : ["-q:a", "2"])] },
  aac: { ext: "m4a", mime: "audio/mp4", args: (br) => ["-c:a", "aac", "-b:a", `${br ?? 192}k`] },
  m4a: { ext: "m4a", mime: "audio/mp4", args: (br) => ["-c:a", "aac", "-b:a", `${br ?? 192}k`] },
  wav: { ext: "wav", mime: "audio/wav", args: () => ["-c:a", "pcm_s16le"] },
  flac: { ext: "flac", mime: "audio/flac", args: () => ["-c:a", "flac"] },
  ogg: { ext: "ogg", mime: "audio/ogg", args: (br) => ["-c:a", "libvorbis", "-b:a", `${br ?? 160}k`] },
  opus: { ext: "opus", mime: "audio/opus", args: (br) => ["-c:a", "libopus", "-b:a", `${br ?? 128}k`] },
};
const videoCodec = (to: string) =>
  to === "webm" ? ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "0", "-crf", "34", "-c:a", "libopus", "-b:a", "128k"]
  : to === "avi" ? ["-c:v", "mpeg4", "-q:v", "4", "-c:a", "libmp3lame", "-q:a", "3"]
  : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", ...(to === "mp4" || to === "mov" ? ["-movflags", "+faststart"] : [])];

export async function runMedia(toolId: string, files: File[], o: Opts, onProgress?: Progress): Promise<OutFile[]> {
  const out: OutFile[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const base = baseName(f.name);
    const sub: Progress | undefined = onProgress ? (r, l) => onProgress((i + r) / files.length, l) : undefined;
    out.push(await withInput(f, sub, async (ff, input, log) => {
      switch (toolId) {
        case "video.compress": {
          const dur = await durationOf(ff, input, log);
          if (!dur) throw new ToolError("unprocessable_file");
          const totalKbps = (Number(o.targetMb) * 8192 * 0.95) / dur;
          const audio = totalKbps > 600 ? 128 : 64;
          const v = Math.max(80, Math.floor(totalKbps - audio));
          const height = v < 400 ? 360 : v < 900 ? 480 : v < 2000 ? 720 : 1080;
          const args = ["-i", input, "-vf", `scale=-2:'min(${height},ih)'`, "-c:v", "libx264", "-preset", "veryfast", "-b:v", `${v}k`, "-maxrate", `${Math.round(v * 1.2)}k`, "-bufsize", `${v * 2}k`, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", `${audio}k`, "-movflags", "+faststart", "out.mp4"];
          return { name: `${base}_compressed.mp4`, blob: await runTo(ff, args, "out.mp4", "video/mp4", log) };
        }
        case "video.convert": {
          const to = String(o.to);
          const name = `out.${to}`;
          return { name: `${base}.${to}`, blob: await runTo(ff, ["-i", input, ...videoCodec(to), name], name, VIDEO_MIME[to], log) };
        }
        case "video.trim": {
          const s = parseTime(o.start) ?? 0, e = parseTime(o.end);
          const ext = f.name.split(".").pop()?.toLowerCase() ?? "mp4";
          const to = ["mp4", "mov", "mkv", "webm"].includes(ext) ? ext : "mp4";
          // Réencodage : coupe à l'image près (cahier des charges).
          const args = ["-ss", String(s), ...(e ? ["-t", String(Math.max(0.1, e - s))] : []), "-i", input, ...videoCodec(to), `out.${to}`];
          return { name: `${base}_trim.${to}`, blob: await runTo(ff, args, `out.${to}`, VIDEO_MIME[to], log) };
        }
        case "video.extract-audio": {
          const a = AUDIO[String(o.to)] ?? AUDIO.mp3;
          const name = `out.${a.ext}`;
          return { name: `${base}.${a.ext}`, blob: await runTo(ff, ["-i", input, "-vn", ...a.args(), name], name, a.mime, log) };
        }
        case "video.to-gif": {
          const s = parseTime(o.start) ?? 0;
          const vf = `fps=${o.fps},scale=${o.width}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`;
          return { name: `${base}.gif`, blob: await runTo(ff, ["-ss", String(s), "-t", String(o.duration), "-i", input, "-vf", vf, "-loop", "0", "out.gif"], "out.gif", "image/gif", log) };
        }
        case "video.mute": {
          const ext = f.name.split(".").pop()?.toLowerCase() ?? "mp4";
          const to = ["mp4", "mov", "mkv", "webm"].includes(ext) ? ext : "mp4";
          return { name: `${base}_muted.${to}`, blob: await runTo(ff, ["-i", input, "-c", "copy", "-an", `out.${to}`], `out.${to}`, VIDEO_MIME[to], log) };
        }
        case "audio.convert": {
          const a = AUDIO[String(o.to)] ?? AUDIO.mp3;
          const name = `out.${a.ext}`;
          return { name: `${base}.${a.ext}`, blob: await runTo(ff, ["-i", input, "-vn", ...a.args(), name], name, a.mime, log) };
        }
        case "audio.compress": {
          return { name: `${base}_${o.bitrate}k.mp3`, blob: await runTo(ff, ["-i", input, "-vn", ...AUDIO.mp3.args(String(o.bitrate)), "out.mp3"], "out.mp3", "audio/mpeg", log) };
        }
        case "audio.trim": {
          const s = parseTime(o.start) ?? 0;
          let e = parseTime(o.end);
          if (!e) e = await durationOf(ff, input, log);
          const len = Math.max(0.1, e - s);
          const filters: string[] = [];
          if (Number(o.fadeIn) > 0) filters.push(`afade=t=in:st=0:d=${o.fadeIn}`);
          if (Number(o.fadeOut) > 0) filters.push(`afade=t=out:st=${Math.max(0, len - Number(o.fadeOut))}:d=${o.fadeOut}`);
          const ext = f.name.split(".").pop()?.toLowerCase() ?? "mp3";
          const a = AUDIO[ext] ?? AUDIO.mp3;
          const name = `out.${a.ext}`;
          const args = ["-ss", String(s), "-t", String(len), "-i", input, "-vn", ...(filters.length ? ["-af", filters.join(",")] : []), ...a.args(), name];
          return { name: `${base}_trim.${a.ext}`, blob: await runTo(ff, args, name, a.mime, log) };
        }
      }
      throw new ToolError("unsupported");
    }));
  }
  return out;
}

/**
 * Son pour la transcription : MP3 mono 16 kHz 32 kbit/s, limité aux `maxSec` premières secondes
 * (10 min ≈ 2,4 Mo). Whisper n'a pas besoin de plus.
 */
export async function speechMp3(file: File, maxSec: number, onProgress?: Progress): Promise<Blob> {
  return withInput(file, onProgress, (ff, input, log) =>
    runTo(ff, ["-t", String(maxSec), "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "32k", "out.mp3"], "out.mp3", "audio/mpeg", log),
  );
}

/** Durée et dimensions d'une vidéo ou d'un son, lues par le navigateur. */
export function probeElement(file: Blob, kind: "video" | "audio"): Promise<{ duration: number; width?: number; height?: number } | null> {
  return new Promise((res) => {
    const el = document.createElement(kind);
    const url = URL.createObjectURL(file);
    const done = (v: { duration: number; width?: number; height?: number } | null) => { URL.revokeObjectURL(url); res(v); };
    el.preload = "metadata";
    el.onloadedmetadata = () => done({ duration: el.duration, ...(kind === "video" ? { width: (el as HTMLVideoElement).videoWidth, height: (el as HTMLVideoElement).videoHeight } : {}) });
    el.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    el.src = url;
  });
}
