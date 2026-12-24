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
  | "orf"
  | "mobi"
  | "rar"
  | "7z"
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
  if (["IIRO", "IIRS", "MMOR"].includes(ascii(b, 0, 4))) return "orf";
  if (ascii(b, 0, 6) === "Rar!\x1a\x07") return "rar";
  if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c) return "7z";
  if (ascii(b, 0, 4) === "II*\0" || ascii(b, 0, 4) === "MM\0*") return "tiff";
  if (ascii(b, 0, 15) === "FUJIFILMCCD-RAW") return "raf";
  if (b.length >= 68 && ascii(b, 60, 8) === "BOOKMOBI") return "mobi";
  return "unknown";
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
  "image/x-olympus-orf": "orf",
  "image/x-pentax-pef": "tiff",
  "image/x-samsung-srw": "tiff",
  "application/vnd.rar": "rar",
  "application/x-rar-compressed": "rar",
  "application/x-7z-compressed": "7z",
  "application/x-zip-compressed": "zip",
};

/** Le contenu réel correspond-il à l'un des types MIME acceptés par l'outil ? */
export function matchesAccepted(kind: Kind, accepted: string[]): boolean {
  if (kind === "unknown") return false;
  return accepted.some((m) => MIME_KIND[m] === kind);
}

/** Texte brut (CSV) : aucune signature possible, on refuse seulement un contenu binaire. */
export function looksLikeText(b: Uint8Array): boolean {
  return b.length > 0 && !b.some((x) => x < 9 || (x > 13 && x < 32 && x !== 27));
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
    "image/x-canon-cr2": "cr2",
    "image/x-canon-cr3": "cr3",
    "image/x-nikon-nef": "nef",
    "image/x-sony-arw": "arw",
    "image/x-adobe-dng": "dng",
    "image/x-pentax-pef": "pef",
    "image/x-samsung-srw": "srw",
    "text/csv": "csv",
  };
  const byKind: Partial<Record<Kind, string>> = {
    pdf: "pdf", rtf: "rtf", jpeg: "jpg", png: "png", webp: "webp", gif: "gif",
    isobmff: "mp4", matroska: "mkv", avi: "avi", raf: "raf", rw2: "rw2", orf: "orf", rar: "rar", "7z": "7z", mobi: "mobi", tiff: "tiff", zip: "zip", ole: "bin",
  };
  return byMime[declaredMime] ?? byKind[kind] ?? "bin";
}
