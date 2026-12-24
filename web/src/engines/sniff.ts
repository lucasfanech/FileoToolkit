/** Détection du type réel d'un fichier par sa signature (jamais par l'extension). */
export interface Sniffed { mime: string; ext: string }

/** Photos RAW : le type suit l'extension, car la plupart sont des TIFF. */
const RAW: Record<string, string> = {
  cr2: "image/x-canon-cr2", cr3: "image/x-canon-cr3", nef: "image/x-nikon-nef", arw: "image/x-sony-arw", dng: "image/x-adobe-dng",
  raf: "image/x-fuji-raf", rw2: "image/x-panasonic-rw2", orf: "image/x-olympus-orf", pef: "image/x-pentax-pef", srw: "image/x-samsung-srw",
};

const ascii = (b: Uint8Array, at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

export function sniffBytes(b: Uint8Array, name = ""): Sniffed | null {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ascii(b, 0, "%PDF-")) return { mime: "application/pdf", ext: "pdf" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && ascii(b, 1, "PNG")) return { mime: "image/png", ext: "png" };
  if (ascii(b, 0, "GIF8")) return { mime: "image/gif", ext: "gif" };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return { mime: "image/webp", ext: "webp" };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return { mime: "audio/wav", ext: "wav" };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "AVI ")) return { mime: "video/x-msvideo", ext: "avi" };
  if (ascii(b, 0, "BM")) return { mime: "image/bmp", ext: "bmp" };
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)) {
    // DNG et la plupart des RAW sont des TIFF : l'extension tranche.
    if (ascii(b, 8, "CR")) return { mime: RAW.cr2, ext: "cr2" };
    if (["dng", "nef", "arw", "cr2", "pef", "srw"].includes(ext)) return { mime: RAW[ext], ext };
    return { mime: "image/tiff", ext: "tiff" };
  }
  if (ascii(b, 0, "FUJIFILMCCD-RAW")) return { mime: RAW.raf, ext: "raf" };
  if (ascii(b, 0, "IIU\0")) return { mime: RAW.rw2, ext: "rw2" };
  if (ascii(b, 0, "IIRO") || ascii(b, 0, "IIRS") || ascii(b, 0, "MMOR")) return { mime: RAW.orf, ext: "orf" };
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return { mime: "image/x-icon", ext: "ico" };
  if (ascii(b, 4, "ftyp")) {
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (["heic", "heix", "hevc", "heim", "heis", "hevm", "hevs"].includes(brand)) return { mime: "image/heic", ext: "heic" };
    if (["mif1", "msf1"].includes(brand)) return { mime: "image/heif", ext: "heif" };
    if (["avif", "avis"].includes(brand)) return { mime: "image/avif", ext: "avif" };
    if (brand === "crx ") return { mime: RAW.cr3, ext: "cr3" };
    if (brand === "qt  ") return { mime: "video/quicktime", ext: "mov" };
    if (["M4A ", "M4B "].includes(brand)) return { mime: "audio/mp4", ext: "m4a" };
    if (brand.startsWith("3g")) return { mime: "video/3gpp", ext: "3gp" };
    if (brand === "M4V ") return { mime: "video/x-m4v", ext: "m4v" };
    return { mime: "video/mp4", ext: "mp4" };
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    const head = new TextDecoder().decode(b.slice(0, 64));
    return head.includes("webm") ? { mime: "video/webm", ext: "webm" } : { mime: "video/x-matroska", ext: "mkv" };
  }
  if (ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return { mime: "audio/mpeg", ext: "mp3" };
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return { mime: "audio/aac", ext: "aac" };
  if (ascii(b, 0, "fLaC")) return { mime: "audio/flac", ext: "flac" };
  if (ascii(b, 0, "OggS")) {
    const head = new TextDecoder().decode(b.slice(0, 64));
    return head.includes("OpusHead") ? { mime: "audio/opus", ext: "opus" } : { mime: "audio/ogg", ext: "ogg" };
  }
  if (ascii(b, 0, "FORM") && ascii(b, 8, "AIFF")) return { mime: "audio/aiff", ext: "aiff" };
  if (ascii(b, 0, "#!AMR")) return { mime: "audio/amr", ext: "amr" };
  if (ascii(b, 0, "Rar!")) return { mime: "application/vnd.rar", ext: "rar" };
  if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf) return { mime: "application/x-7z-compressed", ext: "7z" };
  if (b[0] === 0x1f && b[1] === 0x8b) return { mime: "application/gzip", ext: ext === "tgz" ? "tgz" : "gz" };
  if (ascii(b, 257, "ustar")) return { mime: "application/x-tar", ext: "tar" };
  if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0xba) return { mime: "video/mpeg", ext: "mpg" };
  if (ascii(b, 0, "PK\x03\x04") || ascii(b, 0, "PK\x05\x06")) {
    // Les formats Office récents sont des ZIP : on regarde le contenu annoncé dans les premiers octets.
    const head = new TextDecoder("latin1").decode(b.slice(0, 2048));
    if (head.includes("word/")) return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" };
    if (head.includes("xl/")) return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" };
    if (head.includes("ppt/")) return { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: "pptx" };
    if (head.includes("application/vnd.oasis.opendocument.text")) return { mime: "application/vnd.oasis.opendocument.text", ext: "odt" };
    if (head.includes("application/vnd.oasis.opendocument.spreadsheet")) return { mime: "application/vnd.oasis.opendocument.spreadsheet", ext: "ods" };
    if (head.includes("application/vnd.oasis.opendocument.presentation")) return { mime: "application/vnd.oasis.opendocument.presentation", ext: "odp" };
    if (ext === "docx" || ext === "xlsx" || ext === "pptx") return byExt(ext);
    return { mime: "application/zip", ext: "zip" };
  }
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) {
    if (ext === "xls") return { mime: "application/vnd.ms-excel", ext };
    if (ext === "ppt") return { mime: "application/vnd.ms-powerpoint", ext };
    return { mime: "application/msword", ext: "doc" };
  }
  if (ascii(b, 0, "{\\rtf")) return { mime: "application/rtf", ext: "rtf" };
  const text = new TextDecoder().decode(b.slice(0, 512)).trimStart();
  if (text.startsWith("<svg") || (text.startsWith("<?xml") && text.includes("<svg"))) return { mime: "image/svg+xml", ext: "svg" };
  return byExt(ext);
}

const EXT: Record<string, string> = {
  csv: "text/csv", txt: "text/plain", json: "application/json", xml: "application/xml", md: "text/markdown",
  html: "text/html", srt: "application/x-subrip", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
function byExt(ext: string): Sniffed | null {
  return EXT[ext] ? { mime: EXT[ext], ext } : null;
}

export async function sniff(file: Blob & { name?: string }): Promise<Sniffed | null> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  return sniffBytes(head, file.name ?? "");
}

/** Le type réel correspond-il à l'un des types acceptés ? */
export function accepts(mimes: string[], s: Sniffed | null): boolean {
  if (mimes.includes("*/*")) return true;
  if (!s) return false;
  if (mimes.includes(s.mime)) return true;
  const alias: Record<string, string[]> = {
    "audio/wav": ["audio/x-wav"], "audio/mp4": ["audio/x-m4a"], "image/heif": ["image/heic"], "image/heic": ["image/heif"],
    "application/zip": ["application/x-zip-compressed"], "application/vnd.rar": ["application/x-rar-compressed"],
    "application/gzip": ["application/x-gzip"], "video/x-m4v": ["video/mp4"], "audio/aiff": ["audio/x-aiff"],
  };
  return (alias[s.mime] ?? []).some((m) => mimes.includes(m));
}

export function baseName(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}
