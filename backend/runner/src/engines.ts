/**
 * Commandes exécutées dans le conteneur jetable `fileo-engines`.
 * Règle de sécurité : aucune donnée fournie par l'utilisateur ne va dans la ligne de commande,
 * sauf des options déjà validées par le catalogue (énumérations, entiers bornés).
 * Les fichiers ont toujours des noms fixes : /work/in.<ext> et /work/out.<ext>.
 */

export type Step = string[];

export interface Plan {
  steps: Step[];
  /** Chemin du résultat dans /work, à déposer dans R2. */
  output: string;
}

export class EngineUnavailable extends Error {}

const GS_LEVEL: Record<string, string> = { low: "/printer", recommended: "/ebook", extreme: "/screen" };

export function inputPath(ext: string): string {
  if (!/^[a-z0-9]{1,8}$/.test(ext)) throw new Error(`extension refusée : ${ext}`);
  return `/work/in.${ext}`;
}

export function planFor(toolId: string, engine: string, options: Record<string, unknown>, inExt: string, outExt: string): Plan {
  const input = inputPath(inExt);
  const output = `/work/out.${outExt}`;
  switch (engine) {
    case "ghostscript": {
      const level = GS_LEVEL[String(options.level ?? "recommended")];
      if (!level) throw new Error("niveau inconnu");
      return {
        steps: [[
          "gs", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.5", `-dPDFSETTINGS=${level}`,
          "-dNOPAUSE", "-dQUIET", "-dBATCH", "-dSAFER", "-dDetectDuplicateImages=true",
          `-sOutputFile=${output}`, input,
        ]],
        output,
      };
    }
    case "libreoffice": {
      // LibreOffice nomme la sortie d'après l'entrée : /work/in.<outExt>.
      const filter = outExt === "pdf" ? "pdf" : outExt;
      return {
        steps: [[
          "soffice", "-env:UserInstallation=file:///tmp/lo", "--headless", "--norestore", "--nolockcheck",
          "--convert-to", filter, "--outdir", "/work", input,
        ]],
        output: `/work/in.${outExt}`,
      };
    }
    case "ffmpeg":
      return ffmpegPlan(toolId, options, input, output, outExt);
    case "imagemagick": {
      const quality = Number(options.quality ?? 90);
      if (!Number.isInteger(quality) || quality < 50 || quality > 100) throw new Error("qualité invalide");
      // Développement RAW par LibRaw, puis encodage final par ImageMagick.
      return {
        steps: [
          ["dcraw_emu", "-T", "-w", "-o", "1", "-Z", "/work/developed.tiff", input],
          ["convert", "/work/developed.tiff", "-auto-orient", "-quality", String(quality), output],
        ],
        output,
      };
    }
    default:
      throw new EngineUnavailable(`moteur non installé sur ce VPS : ${engine}`);
  }
}

/** Placeholders remplacés à l'exécution (durée de la vidéo connue après ffprobe). */
export const VIDEO_BITRATE = "{{VIDEO_BITRATE}}";

function ffmpegPlan(toolId: string, options: Record<string, unknown>, input: string, output: string, outExt: string): Plan {
  const base = ["ffmpeg", "-hide_banner", "-nostdin", "-y", "-i", input, "-map_metadata", "-1"];
  if (toolId === "video.compress") {
    return {
      steps: [[
        ...base, "-c:v", "libx264", "-preset", "veryfast", "-b:v", VIDEO_BITRATE, "-maxrate", VIDEO_BITRATE, "-bufsize", VIDEO_BITRATE,
        "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", "-progress", "pipe:1", output,
      ]],
      output,
    };
  }
  const codecs: Record<string, string[]> = {
    mp4: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
    mov: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k"],
    mkv: ["-c", "copy"],
    webm: ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "6", "-crf", "33", "-b:v", "0", "-c:a", "libopus", "-b:a", "96k"],
    avi: ["-c:v", "mpeg4", "-q:v", "4", "-c:a", "libmp3lame", "-q:a", "4"],
  };
  const c = codecs[outExt];
  if (!c) throw new Error(`format vidéo non géré : ${outExt}`);
  return { steps: [[...base, ...c, "-progress", "pipe:1", output]], output };
}

/**
 * Débit vidéo pour viser une taille de fichier : (taille cible × 0,95 − audio) / durée.
 * Plancher à 150 kbit/s pour rester regardable.
 */
export function videoBitrateFor(targetMb: number, durationSec: number, audioKbps = 96): string {
  const totalKbits = (targetMb * 8 * 1024 * 0.95);
  const videoKbps = Math.floor(totalKbits / Math.max(durationSec, 1) - audioKbps);
  return `${Math.max(videoKbps, 150)}k`;
}

/** Lit `out_time_us=` dans la sortie de `ffmpeg -progress pipe:1`. */
export function parseFfmpegProgress(chunk: string, durationSec: number): number | null {
  const m = [...chunk.matchAll(/out_time_us=(\d+)/g)].pop();
  if (!m || durationSec <= 0) return null;
  return Math.min(99, Math.floor((Number(m[1]) / 1e6 / durationSec) * 100));
}
