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

function withInput<T>(file: File, onProgress: Progress | undefined, fn: (ff: FFmpeg, input: string, log: string[]) => Promise<T>): Promise<T> {
  return withInputs([file], onProgress, (ff, inputs, log) => fn(ff, inputs[0], log));
}

async function withInputs<T>(files: Blob[], onProgress: Progress | undefined, fn: (ff: FFmpeg, inputs: string[], log: string[]) => Promise<T>): Promise<T> {
  const ff = await load(onProgress);
  const log: string[] = [];
  const onLog = ({ message }: { message: string }) => { log.push(message); if (log.length > 400) log.shift(); };
  const onProg = ({ progress }: { progress: number }) => onProgress?.(Math.max(0, Math.min(1, progress)));
  ff.on("log", onLog);
  ff.on("progress", onProg);
  const dir = `/in${Date.now()}`;
  await ff.createDir(dir);
  // WORKERFS : le fichier est lu à la demande, sans copie complète en mémoire.
  // Noms neutres : deux fichiers peuvent s'appeler pareil.
  await ff.mount("WORKERFS" as any, { blobs: files.map((data, i) => ({ name: `f${i}`, data })) }, dir);
  try {
    return await fn(ff, files.map((_, i) => `${dir}/f${i}`), log);
  } finally {
    ff.off("log", onLog);
    ff.off("progress", onProg);
    await ff.unmount(dir).catch(() => {});
    await ff.deleteDir(dir).catch(() => {});
  }
}

interface Probe { duration: number; audio: boolean; width: number; height: number }

/** Durée, dimensions affichées (rotation du téléphone comprise) et présence de son, lues dans le journal de ffmpeg. */
export function parseProbe(text: string): Probe {
  const d = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const v = text.match(/Stream #\d+:\d+.*Video:.*?[ ,](\d{2,5})x(\d{2,5})/);
  const turned = /rotation of -?(90|270)(\.0+)? degrees/.test(text) || /rotate\s*:\s*(90|270)\b/.test(text);
  const [w, h] = v ? [+v[1], +v[2]] : [0, 0];
  return { duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, audio: /Stream #\d+:\d+.*Audio:/.test(text), width: turned ? h : w, height: turned ? w : h };
}

async function probe(ff: FFmpeg, input: string, log: string[]): Promise<Probe> {
  log.length = 0;
  await ff.exec(["-hide_banner", "-i", input]).catch(() => {});
  return parseProbe(log.join("\n"));
}
const durationOf = async (ff: FFmpeg, input: string, log: string[]) => (await probe(ff, input, log)).duration;

const EVEN = "scale=trunc(iw/2)*2:trunc(ih/2)*2";
const sameVideoExt = (name: string) => {
  const ext = name.split(".").pop()?.toLowerCase() ?? "mp4";
  return ["mp4", "mov", "mkv", "webm"].includes(ext) ? ext : "mp4";
};
/** atempo n'accepte sans perte que 0,5 à 2 : on enchaîne les facteurs. */
export function tempo(speed: number): string {
  const f: number[] = [];
  let s = speed;
  while (s > 2) { f.push(2); s /= 2; }
  while (s < 0.5) { f.push(0.5); s /= 0.5; }
  f.push(s);
  return f.map((x) => `atempo=${x}`).join(",");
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
        case "video.rotate": {
          const turn: Record<string, string> = { "90": "transpose=1", "180": "hflip,vflip", "270": "transpose=2" };
          const vf = [turn[String(o.rotate)], o.flip === "horizontal" ? "hflip" : o.flip === "vertical" ? "vflip" : "", EVEN].filter(Boolean).join(",");
          const to = sameVideoExt(f.name), name = `out.${to}`;
          return { name: `${base}_rotated.${to}`, blob: await runTo(ff, ["-i", input, "-vf", vf, ...videoCodec(to), name], name, VIDEO_MIME[to], log) };
        }
        case "video.speed": {
          const speed = Number(o.speed), p = await probe(ff, input, log);
          const to = sameVideoExt(f.name), name = `out.${to}`;
          const vf = `setpts=PTS/${speed}${speed > 1 ? ",fps=30" : ""},${EVEN}`;
          return { name: `${base}_x${speed}.${to}`, blob: await runTo(ff, ["-i", input, "-vf", vf, ...(p.audio ? ["-af", tempo(speed)] : []), ...videoCodec(to), name], name, VIDEO_MIME[to], log) };
        }
        case "video.crop": {
          const [a, b] = String(o.ratio).split(":").map(Number), k = Number(o.focus) / 100;
          const vf = `crop='min(iw,ih*${a}/${b})':'min(ih,iw*${b}/${a})':'(iw-ow)*${k}':'(ih-oh)*${k}',${EVEN},setsar=1`;
          const to = sameVideoExt(f.name), name = `out.${to}`;
          return { name: `${base}_${a}x${b}.${to}`, blob: await runTo(ff, ["-i", input, "-vf", vf, ...videoCodec(to), name], name, VIDEO_MIME[to], log) };
        }
        case "audio.normalize": case "audio.speed": {
          const ext = f.name.split(".").pop()?.toLowerCase() ?? "mp3";
          const a = AUDIO[ext] ?? AUDIO.mp3, name = `out.${a.ext}`;
          // loudnorm travaille à 192 kHz : on revient à une fréquence courante.
          const af = toolId === "audio.speed" ? tempo(Number(o.speed)) : `loudnorm=I=${Number(o.loudness)}:TP=-1.5:LRA=11`;
          const suffix = toolId === "audio.speed" ? `x${o.speed}` : "normalized";
          return { name: `${base}_${suffix}.${a.ext}`, blob: await runTo(ff, ["-i", input, "-vn", "-af", af, ...(toolId === "audio.normalize" ? ["-ar", "48000"] : []), ...a.args(), name], name, a.mime, log) };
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

/** Plus grand côté d'une vidéo fusionnée : au-delà, l'encodage dans le navigateur devient trop lent. */
const MERGE_MAX = 1280;

/** Bout à bout : tout est ramené au format de la première vidéo, avec un silence là où il n'y a pas de son. */
export function mergeVideos(files: File[], onProgress?: Progress): Promise<Blob> {
  return withInputs(files, undefined, async (ff, inputs, log) => {
    onProgress?.(0, "engine");
    const infos: Probe[] = [];
    for (const i of inputs) infos.push(await probe(ff, i, log));
    if (infos.some((p) => !p.width || !p.duration)) throw new ToolError("unprocessable_file");
    const k = Math.min(1, MERGE_MAX / Math.max(infos[0].width, infos[0].height));
    const W = Math.max(2, Math.round((infos[0].width * k) / 2) * 2), H = Math.max(2, Math.round((infos[0].height * k) / 2) * 2);
    const total = infos.reduce((a, p) => a + p.duration, 0);
    const parts = infos.flatMap((p, i) => [
      `[${i}:v:0]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`,
      p.audio
        ? `[${i}:a:0]aresample=44100:async=1,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`
        : `anullsrc=r=44100:cl=stereo,atrim=0:${p.duration},asetpts=PTS-STARTPTS[a${i}]`,
    ]);
    const graph = `${parts.join(";")};${inputs.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${inputs.length}:v=1:a=1[v][a]`;
    const onTime = ({ time }: { time: number }) => onProgress?.(Math.max(0, Math.min(1, time / 1e6 / total)));
    ff.on("progress", onTime);
    try {
      return await runTo(ff, [...inputs.flatMap((i) => ["-i", i]), "-filter_complex", graph, "-map", "[v]", "-map", "[a]", ...videoCodec("mp4"), "out.mp4"], "out.mp4", "video/mp4", log);
    } finally {
      ff.off("progress", onTime);
    }
  });
}

export function mergeAudio(files: File[], to: string, onProgress?: Progress): Promise<{ blob: Blob; ext: string }> {
  const a = AUDIO[to] ?? AUDIO.mp3, name = `out.${a.ext}`;
  return withInputs(files, onProgress, async (ff, inputs, log) => {
    const graph = `${inputs.map((_, i) => `[${i}:a:0]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`).join(";")};${inputs.map((_, i) => `[a${i}]`).join("")}concat=n=${inputs.length}:v=0:a=1[a]`;
    return { ext: a.ext, blob: await runTo(ff, [...inputs.flatMap((i) => ["-i", i]), "-filter_complex", graph, "-map", "[a]", ...a.args(), name], name, a.mime, log) };
  });
}

/** Ajoute une piste de sous-titres sans réencoder. `mkv` : pour l'incrustation côté serveur. */
export async function addSubtitleTrack(video: File, srt: Blob, mkv: boolean, onProgress?: Progress): Promise<{ blob: Blob; ext: string }> {
  const own = sameVideoExt(video.name);
  const to = mkv || (own === "mp4" && !/\.(mp4|m4v)$/i.test(video.name)) ? "mkv" : own;
  const codec = to === "mkv" ? "srt" : to === "webm" ? "webvtt" : "mov_text";
  const name = `out.${to}`;
  return withInputs([video, srt], onProgress, async (ff, [v, s], log) => ({
    ext: to,
    blob: await runTo(ff, ["-i", v, "-f", "srt", "-i", s, "-map", "0:v:0", "-map", "0:a?", "-map", "1:0", "-c", "copy", "-c:s", codec, "-disposition:s:0", "default", name], name, VIDEO_MIME[to], log),
  }));
}

/** La vidéo contient-elle déjà une piste de sous-titres ? */
export function hasSubtitles(video: File, onProgress?: Progress): Promise<boolean> {
  return withInput(video, onProgress, async (ff, input, log) => {
    await probe(ff, input, log);
    return /Stream #\d+:\d+.*Subtitle:/.test(log.join("\n"));
  });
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
