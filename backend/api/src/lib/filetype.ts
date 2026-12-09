/**
 * Détection du type réel d'un fichier par ses premiers octets (« magic bytes »).
 * On ne fait jamais confiance à l'extension ni au type MIME annoncé par le client.
 */
export type Kind =
  | "pdf"
  | "zip" // DOCX, XLSX, PPTX, ODT, EPUB, Pages… (conteneurs ZIP)
  | "ole" // DOC, XLS, PPT anciens
  | "rtf"
  | "jpeg"
  | "png"
  | "webp"
  | "gif"
  | "isobmff" // MP4, MOV, HEIC, CR3
  | "matroska" // MKV, WebM
  | "avi"
  | "tiff" // TIFF et la plupart des RAW (CR2, NEF, ARW, DNG)
  | "raf"
  | "rw2"
  | "mobi"
  | "mp3"
  | "aac" // flux ADTS
  | "wav"
  | "ogg"
  | "text" // texte brut UTF-8 (aucune signature : absence d'octets de contrôle binaires)
  | "unknown";

const ascii = (b: Uint8Array, start: number, len: number) => String.fromCharCode(...b.subarray(start, start + len));

/** À appeler avec au moins les 68 premiers octets. */
export function sniff(b: Uint8Array): Kind {
  if (b.length < 4) return "unknown";
  if (ascii(b, 0, 5) === "%PDF-") return "pdf";
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return "zip";
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return "ole";
  if (ascii(b, 0, 5) === "{\\rtf") return "rtf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "AVI ") return "avi";
  if (ascii(b, 0, 4) === "GIF8") return "gif";
  if (ascii(b, 4, 4) === "ftyp") return "isobmff";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "matroska";
  if (ascii(b, 0, 4) === "IIU\0") return "rw2";
  if (ascii(b, 0, 4) === "II*\0" || ascii(b, 0, 4) === "MM\0*") return "tiff";
  if (ascii(b, 0, 15) === "FUJIFILMCCD-RAW") return "raf";
  if (b.length >= 68 && ascii(b, 60, 8) === "BOOKMOBI") return "mobi";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WAVE") return "wav";
  if (ascii(b, 0, 4) === "OggS") return "ogg";
  if (ascii(b, 0, 3) === "ID3") return "mp3";
  // Synchronisation de trame MPEG : couche 00 = AAC (ADTS), sinon MP3.
  if (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) return (b[1]! & 0x06) === 0 ? "aac" : "mp3";
  if (looksLikeText(b)) return "text";
  return "unknown";
}

/** Texte brut : UTF-8 (BOM accepté) sans octet de contrôle binaire. */
function looksLikeText(b: Uint8Array): boolean {
  for (const c of b) {
    if (c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c) continue;
    if (c < 0x20 || c === 0x7f) return false;
  }
  // Les premiers octets peuvent couper un caractère multi-octets en fin de tampon : on tolère la fin.
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(trimPartial(b));
    return true;
  } catch {
    return false;
  }
}

function trimPartial(b: Uint8Array): Uint8Array {
  let end = b.length;
  for (let i = b.length - 1; i >= Math.max(0, b.length - 4); i--) {
    if ((b[i]! & 0xc0) === 0xc0) { end = i; break; } // début d'une séquence possiblement incomplète
    if ((b[i]! & 0x80) === 0) break;
  }
  return b.subarray(0, end);
}

const MIME_KIND: Record<string, Kind> = {
  "application/pdf": "pdf",
  "application/msword": "ole",
  "application/vnd.ms-excel": "ole",
  "application/vnd.ms-powerpoint": "ole",
  "application/rtf": "rtf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "zip",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "zip",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "zip",
  "application/vnd.oasis.opendocument.text": "zip",
  "application/vnd.oasis.opendocument.spreadsheet": "zip",
  "application/vnd.oasis.opendocument.presentation": "zip",
  "application/vnd.apple.pages": "zip",
  "application/vnd.apple.numbers": "zip",
  "application/vnd.apple.keynote": "zip",
  "application/zip": "zip",
  "application/epub+zip": "zip",
  "application/x-mobipocket-ebook": "mobi",
  "application/vnd.amazon.ebook": "mobi",
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "isobmff",
  "video/quicktime": "isobmff",
  "video/x-matroska": "matroska",
  "video/webm": "matroska",
  "video/x-msvideo": "avi",
  "image/x-canon-cr2": "tiff",
  "image/x-canon-cr3": "isobmff",
  "image/x-nikon-nef": "tiff",
  "image/x-sony-arw": "tiff",
  "image/x-adobe-dng": "tiff",
  "image/x-fuji-raf": "raf",
  "image/x-panasonic-rw2": "rw2",
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/mp4": "isobmff",
  "audio/x-m4a": "isobmff",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/webm": "matroska",
  "text/plain": "text",
  "text/markdown": "text",
};

/** Le contenu réel correspond-il à l'un des types MIME acceptés par l'outil ? */
export function matchesAccepted(kind: Kind, accepted: string[]): boolean {
  if (kind === "unknown") return false;
  return accepted.some((m) => MIME_KIND[m] === kind);
}

/** Extension de stockage dérivée du type MIME (jamais du nom d'origine du fichier). */
export function extensionFor(declaredMime: string): string {
  const kind = MIME_KIND[declaredMime] ?? "unknown";
  const byMime: Record<string, string> = {
    "application/msword": "doc",
    "application/vnd.ms-excel": "xls",
    "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.oasis.opendocument.text": "odt",
    "application/vnd.oasis.opendocument.spreadsheet": "ods",
    "application/vnd.oasis.opendocument.presentation": "odp",
    "application/vnd.apple.pages": "pages",
    "application/vnd.apple.numbers": "numbers",
    "application/vnd.apple.keynote": "key",
    "application/epub+zip": "epub",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/opus": "opus",
    "text/plain": "txt",
    "text/markdown": "md",
    "image/x-canon-cr2": "cr2",
    "image/x-canon-cr3": "cr3",
    "image/x-nikon-nef": "nef",
    "image/x-sony-arw": "arw",
    "image/x-adobe-dng": "dng",
  };
  const byKind: Partial<Record<Kind, string>> = {
    pdf: "pdf", rtf: "rtf", jpeg: "jpg", png: "png", webp: "webp", gif: "gif",
    isobmff: "mp4", matroska: "mkv", avi: "avi", raf: "raf", rw2: "rw2", mobi: "mobi", tiff: "tiff", zip: "zip", ole: "bin",
    mp3: "mp3", aac: "aac", wav: "wav", ogg: "ogg", text: "txt",
  };
  return byMime[declaredMime] ?? byKind[kind] ?? "bin";
}
