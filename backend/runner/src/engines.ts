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

/** Formats d'export LibreOffice. CSV : virgule, guillemets, UTF-8, première feuille, valeurs telles qu'affichées. */
const OFFICE_FILTER: Record<string, string> = {
  pdf: "pdf",
  docx: "docx:MS Word 2007 XML",
  odt: "odt:writer8",
  xlsx: "xlsx:Calc MS Excel 2007 XML",
  ods: "ods:calc8",
  csv: "csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,0",
  pptx: "pptx:Impress MS PowerPoint 2007 XML",
  odp: "odp:impress8",
};

/** Séparateur et jeu de caractères d'un CSV, lus par le runner dans le fichier (jamais fournis par le client). */
export interface CsvFormat { separator: number; charset: number }

/**
 * Devine le séparateur (virgule, point-virgule, tabulation, barre) et l'encodage d'un CSV sur son début.
 * Le séparateur retenu est celui qui découpe le plus régulièrement les premières lignes.
 */
export function detectCsv(head: Uint8Array): CsvFormat {
  let text: string;
  let charset = 76; // UTF-8
  try {
    // stream : un caractère coupé en fin d'extrait n'est pas une erreur.
    text = new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
  } catch {
    charset = 1; // Windows-1252, l'export par défaut d'Excel en Europe
    text = new TextDecoder("windows-1252").decode(head);
  }
  const lines = text.replace(/"[^"]*"/g, "").split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = { separator: 44, score: 0 };
  for (const sep of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => l.split(sep).length - 1);
    const first = counts[0] ?? 0;
    const score = first === 0 ? 0 : counts.filter((n) => n === first).length * 100 + first;
    if (score > best.score) best = { separator: sep.charCodeAt(0), score };
  }
  return { separator: best.separator, charset };
}

/** Taille des sous-titres incrustés, pour une image de référence de 288 lignes (libass met à l'échelle). */
const SUB_SIZE: Record<string, number> = { small: 13, medium: 17, large: 23 };

const GS_LEVEL: Record<string, string> = { low: "/printer", recommended: "/ebook", extreme: "/screen" };

export function inputPath(ext: string): string {
  if (!/^[a-z0-9]{1,8}$/.test(ext)) throw new Error(`extension refusée : ${ext}`);
  return `/work/in.${ext}`;
}

export function planFor(toolId: string, engine: string, options: Record<string, unknown>, inExt: string, outExt: string, csv?: CsvFormat): Plan {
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
      const filter = OFFICE_FILTER[outExt];
      if (!filter) throw new Error(`format de document non géré : ${outExt}`);
      const infilter = inExt === "csv" ? [`--infilter=CSV:${csv?.separator ?? 44},34,${csv?.charset ?? 76},1`] : [];
      return {
        steps: [[
          "soffice", "-env:UserInstallation=file:///tmp/lo", "--headless", "--norestore", "--nolockcheck", ...infilter,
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
    case "unarchive":
      return { steps: [["fileo-unarchive", input]], output };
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
  if (toolId === "video.burn-subtitles") {
    // Le client a placé la piste de sous-titres dans la vidéo : un seul fichier à envoyer.
    const size = SUB_SIZE[String(options.subSize ?? "medium")];
    if (!size) throw new Error("taille de sous-titres inconnue");
    return {
      steps: [[
        ...base, "-map", "0:v:0", "-map", "0:a:0?", "-sn",
        "-vf", `subtitles=${input}:force_style='FontName=Noto Sans,FontSize=${size},Outline=1.2,Shadow=0,MarginV=16',scale=trunc(iw/2)*2:trunc(ih/2)*2`,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
        "-movflags", "+faststart", "-progress", "pipe:1", output,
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
