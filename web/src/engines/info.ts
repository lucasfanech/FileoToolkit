/** Infos fichier : type réel, taille, dimensions, durée, pages. */
import { sniff, type Sniffed } from "./sniff";

export interface FileInfo { name: string; size: number; kind: Sniffed | null; extension: string; mismatch: boolean; modified?: number; width?: number; height?: number; duration?: number; pages?: number }

export async function fileInfo(file: File): Promise<FileInfo> {
  const kind = await sniff(file);
  const extension = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  const info: FileInfo = { name: file.name, size: file.size, kind, extension, modified: file.lastModified, mismatch: false };
  if (kind && extension) {
    const { EXT_BY_MIME } = await import("../lib/catalog");
    const known = EXT_BY_MIME[kind.mime] ?? [kind.ext];
    info.mismatch = !known.includes(extension) && kind.ext !== extension;
  }
  const mime = kind?.mime ?? "";
  try {
    if (mime.startsWith("image/")) {
      const { decode } = await import("./image");
      const r = await decode(file, kind);
      info.width = r.width; info.height = r.height;
    } else if (mime.startsWith("video/") || mime.startsWith("audio/")) {
      const { probeElement } = await import("./media");
      const p = await probeElement(file, mime.startsWith("video/") ? "video" : "audio");
      if (p) { info.duration = p.duration; info.width = p.width || undefined; info.height = p.height || undefined; }
    } else if (mime === "application/pdf") {
      const { pageCount } = await import("./pdfrender");
      info.pages = await pageCount(await file.arrayBuffer());
    }
  } catch { /* infos de base seulement */ }
  return info;
}
