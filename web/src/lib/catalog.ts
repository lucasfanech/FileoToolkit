import { catalog, toolsFor, type Tool } from "../../../packages/catalog/src/index.ts";
import { localePath, type LangCode } from "./i18n";
export type { Tool };

export const WEB_TOOLS: Tool[] = toolsFor(catalog, "web");
/** Outils Android seulement, montrés sur le site avec un lien vers l'app. */
export const ANDROID_ONLY: Tool[] = toolsFor(catalog, "android").filter((t) => !WEB_TOOLS.some((w) => w.id === t.id));
export const ALL_VISIBLE: Tool[] = [...WEB_TOOLS, ...ANDROID_ONLY];

export const FAMILIES = ["pdf", "documents", "scan", "images", "video", "audio", "archives", "qr", "utilities", "ai"] as const;
export type Family = (typeof FAMILIES)[number];

export const FAMILY_ICON: Record<string, string> = { pdf: "picture_as_pdf", documents: "description", scan: "document_scanner", images: "image", video: "movie", audio: "graphic_eq", archives: "folder_zip", qr: "qr_code_2", utilities: "info", ai: "wand_stars" };
/** Pastille de couleur de chaque famille (fond + icône), dans la palette du site. */
export const FAMILY_TONE: Record<string, string> = {
  pdf: "bg-accent-container text-accent",
  documents: "bg-server-bg text-server-ink",
  scan: "bg-primary-container text-primary",
  images: "bg-primary-container text-primary",
  video: "bg-server-bg text-server-ink",
  audio: "bg-local-bg text-local-ink",
  archives: "bg-surface-high text-ink",
  qr: "bg-accent-container text-accent",
  utilities: "bg-surface-high text-ink",
  ai: "bg-primary-container text-on-primary-container",
};
/** Sous-groupes par intention, pour la famille la plus fournie (PDF). */
export const FAMILY_GROUPS: Record<string, { key: string; ids: string[] }[]> = {
  pdf: [
    { key: "organize", ids: ["pdf.merge", "pdf.split", "pdf.pages", "pdf.organize"] },
    { key: "convert", ids: ["pdf.compress", "pdf.to-images", "pdf.from-images", "pdf.from-office", "pdf.to-text", "pdf.ocr"] },
    { key: "edit", ids: ["pdf.sign", "pdf.annotate", "pdf.fill-form", "pdf.watermark", "pdf.page-numbers", "pdf.flatten", "pdf.metadata", "pdf.protect", "pdf.unlock"] },
  ],
};
/** Outils d'une famille rangés par sous-groupe ; les outils non classés finissent dans un dernier groupe sans titre. */
export function familyGroups(f: string): { key?: string; tools: Tool[] }[] {
  const tools = familyTools(f);
  const groups = FAMILY_GROUPS[f];
  if (!groups) return [{ tools }];
  const out: { key?: string; tools: Tool[] }[] = groups
    .map((g) => ({ key: g.key, tools: g.ids.map((id) => tools.find((t) => t.id === id)).filter((t): t is Tool => !!t) }))
    .filter((g) => g.tools.length);
  const rest = tools.filter((t) => !groups.some((g) => g.ids.includes(t.id)));
  if (rest.length) out.push({ tools: rest });
  return out;
}

export function findWebTool(id: string): Tool | undefined {
  return ALL_VISIBLE.find((t) => t.id === id);
}
export function toolBySlug(slug: string): Tool | undefined {
  return ALL_VISIBLE.find((t) => t.slug === slug);
}
export function toolUrl(lang: LangCode, t: Tool): string {
  return localePath(lang, `/tools/${t.slug}/`);
}
export function familyTools(f: string): Tool[] {
  return ALL_VISIBLE.filter((t) => t.family === f);
}

/** Badge d'exécution : où tourne l'outil. */
export function runsWhere(t: Tool): "local" | "server" | "local_or_server" {
  return t.execution;
}
export function isAi(t: Tool): boolean {
  return t.access === "ai";
}

/** Extensions reconnues par type MIME (détection et filtre du sélecteur). */
export const EXT_BY_MIME: Record<string, string[]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg", "jfif"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/avif": ["avif"],
  "image/heic": ["heic"],
  "image/heif": ["heif"],
  "image/gif": ["gif"],
  "image/bmp": ["bmp"],
  "image/tiff": ["tif", "tiff"],
  "image/x-icon": ["ico"],
  "image/svg+xml": ["svg"],
  "video/mp4": ["mp4"],
  "video/quicktime": ["mov"],
  "video/x-matroska": ["mkv"],
  "video/webm": ["webm"],
  "video/x-msvideo": ["avi"],
  "video/3gpp": ["3gp"],
  "video/mpeg": ["mpeg", "mpg"],
  "video/x-m4v": ["m4v"],
  "audio/mpeg": ["mp3"],
  "audio/aac": ["aac"],
  "audio/mp4": ["m4a"],
  "audio/x-m4a": ["m4a"],
  "audio/wav": ["wav"],
  "audio/x-wav": ["wav"],
  "audio/flac": ["flac"],
  "audio/ogg": ["ogg", "oga"],
  "audio/opus": ["opus"],
  "audio/webm": ["weba"],
  "audio/aiff": ["aif", "aiff"],
  "audio/x-aiff": ["aif", "aiff"],
  "audio/amr": ["amr"],
  "application/zip": ["zip"],
  "application/x-zip-compressed": ["zip"],
  "application/vnd.rar": ["rar"],
  "application/x-rar-compressed": ["rar"],
  "application/x-7z-compressed": ["7z"],
  "application/x-tar": ["tar"],
  "application/gzip": ["gz", "tgz"],
  "application/x-gzip": ["gz", "tgz"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/msword": ["doc"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.ms-excel": ["xls"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["pptx"],
  "application/vnd.ms-powerpoint": ["ppt"],
  "application/vnd.oasis.opendocument.text": ["odt"],
  "application/vnd.oasis.opendocument.spreadsheet": ["ods"],
  "application/vnd.oasis.opendocument.presentation": ["odp"],
  "application/rtf": ["rtf"],
  "text/plain": ["txt"],
  "text/markdown": ["md", "markdown"],
  "text/csv": ["csv"],
  "application/x-subrip": ["srt"],
  "image/x-canon-cr2": ["cr2"],
  "image/x-canon-cr3": ["cr3"],
  "image/x-nikon-nef": ["nef"],
  "image/x-sony-arw": ["arw"],
  "image/x-adobe-dng": ["dng"],
  "image/x-fuji-raf": ["raf"],
  "image/x-panasonic-rw2": ["rw2"],
  "image/x-olympus-orf": ["orf"],
  "image/x-pentax-pef": ["pef"],
  "image/x-samsung-srw": ["srw"],
};

/** Valeur de l'attribut accept du sélecteur de fichiers. */
export function acceptFor(t: Tool): string {
  if (t.inputs.mime.includes("*/*")) return "";
  const exts = t.inputs.mime.flatMap((m) => EXT_BY_MIME[m] ?? []).map((e) => `.${e}`);
  return [...new Set([...t.inputs.mime, ...exts])].join(",");
}

/** Pages « X en Y » pour le référencement : chacune ouvre un outil avec un préréglage. */
export interface Pair { slug: string; from: string; to: string; tool: string; preset?: Record<string, string | number | boolean>; accept?: string }
export const PAIRS: Pair[] = [
  { slug: "heic-to-jpg", from: "HEIC", to: "JPG", tool: "image.convert", preset: { to: "jpg" }, accept: ".heic,.heif,image/heic,image/heif" },
  { slug: "heic-to-png", from: "HEIC", to: "PNG", tool: "image.convert", preset: { to: "png" }, accept: ".heic,.heif,image/heic,image/heif" },
  { slug: "webp-to-jpg", from: "WebP", to: "JPG", tool: "image.convert", preset: { to: "jpg" }, accept: ".webp,image/webp" },
  { slug: "webp-to-png", from: "WebP", to: "PNG", tool: "image.convert", preset: { to: "png" }, accept: ".webp,image/webp" },
  { slug: "png-to-jpg", from: "PNG", to: "JPG", tool: "image.convert", preset: { to: "jpg" }, accept: ".png,image/png" },
  { slug: "jpg-to-png", from: "JPG", to: "PNG", tool: "image.convert", preset: { to: "png" }, accept: ".jpg,.jpeg,image/jpeg" },
  { slug: "jpg-to-webp", from: "JPG", to: "WebP", tool: "image.convert", preset: { to: "webp" }, accept: ".jpg,.jpeg,image/jpeg" },
  { slug: "png-to-webp", from: "PNG", to: "WebP", tool: "image.convert", preset: { to: "webp" }, accept: ".png,image/png" },
  { slug: "avif-to-jpg", from: "AVIF", to: "JPG", tool: "image.convert", preset: { to: "jpg" }, accept: ".avif,image/avif" },
  { slug: "jpg-to-avif", from: "JPG", to: "AVIF", tool: "image.convert", preset: { to: "avif" }, accept: ".jpg,.jpeg,image/jpeg" },
  { slug: "tiff-to-jpg", from: "TIFF", to: "JPG", tool: "image.convert", preset: { to: "jpg" }, accept: ".tif,.tiff,image/tiff" },
  { slug: "bmp-to-jpg", from: "BMP", to: "JPG", tool: "image.convert", preset: { to: "jpg" }, accept: ".bmp,image/bmp" },
  { slug: "gif-to-png", from: "GIF", to: "PNG", tool: "image.convert", preset: { to: "png" }, accept: ".gif,image/gif" },
  { slug: "svg-to-png", from: "SVG", to: "PNG", tool: "image.convert", preset: { to: "png" }, accept: ".svg,image/svg+xml" },
  { slug: "png-to-ico", from: "PNG", to: "ICO", tool: "image.convert", preset: { to: "ico" }, accept: ".png,image/png" },
  { slug: "pdf-to-png", from: "PDF", to: "PNG", tool: "pdf.to-images", preset: { format: "png" } },
  { slug: "png-to-pdf", from: "PNG", to: "PDF", tool: "pdf.from-images", accept: ".png,image/png" },
  { slug: "heic-to-pdf", from: "HEIC", to: "PDF", tool: "pdf.from-images", accept: ".heic,.heif,image/heic,image/heif" },
  { slug: "excel-to-pdf", from: "Excel", to: "PDF", tool: "pdf.from-office", accept: ".xlsx,.xls,.ods,.csv" },
  { slug: "powerpoint-to-pdf", from: "PowerPoint", to: "PDF", tool: "pdf.from-office", accept: ".pptx,.ppt,.odp" },
  { slug: "mov-to-mp4", from: "MOV", to: "MP4", tool: "video.convert", preset: { to: "mp4" }, accept: ".mov,video/quicktime" },
  { slug: "mkv-to-mp4", from: "MKV", to: "MP4", tool: "video.convert", preset: { to: "mp4" }, accept: ".mkv,video/x-matroska" },
  { slug: "avi-to-mp4", from: "AVI", to: "MP4", tool: "video.convert", preset: { to: "mp4" }, accept: ".avi,video/x-msvideo" },
  { slug: "webm-to-mp4", from: "WebM", to: "MP4", tool: "video.convert", preset: { to: "mp4" }, accept: ".webm,video/webm" },
  { slug: "mp4-to-webm", from: "MP4", to: "WebM", tool: "video.convert", preset: { to: "webm" }, accept: ".mp4,video/mp4" },
  { slug: "mp4-to-gif", from: "MP4", to: "GIF", tool: "video.to-gif", accept: ".mp4,video/mp4" },
  { slug: "mov-to-mp3", from: "MOV", to: "MP3", tool: "video.extract-audio", preset: { to: "mp3" }, accept: ".mov,video/quicktime" },
  { slug: "wav-to-mp3", from: "WAV", to: "MP3", tool: "audio.convert", preset: { to: "mp3" }, accept: ".wav,audio/wav" },
  { slug: "m4a-to-mp3", from: "M4A", to: "MP3", tool: "audio.convert", preset: { to: "mp3" }, accept: ".m4a,audio/mp4" },
  { slug: "flac-to-mp3", from: "FLAC", to: "MP3", tool: "audio.convert", preset: { to: "mp3" }, accept: ".flac,audio/flac" },
  { slug: "ogg-to-mp3", from: "OGG", to: "MP3", tool: "audio.convert", preset: { to: "mp3" }, accept: ".ogg,audio/ogg" },
  { slug: "opus-to-mp3", from: "OPUS", to: "MP3", tool: "audio.convert", preset: { to: "mp3" }, accept: ".opus,audio/opus" },
  { slug: "mp3-to-wav", from: "MP3", to: "WAV", tool: "audio.convert", preset: { to: "wav" }, accept: ".mp3,audio/mpeg" },
  { slug: "aac-to-mp3", from: "AAC", to: "MP3", tool: "audio.convert", preset: { to: "mp3" }, accept: ".aac,audio/aac" },
];
export function pairUrl(lang: LangCode, p: Pair): string {
  return localePath(lang, `/convert/${p.slug}/`);
}
