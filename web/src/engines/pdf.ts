/** Outils PDF dans le navigateur : pdf-lib (licence MIT). */
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFArray, StandardFonts, degrees, rgb, EncryptedPDFError } from "pdf-lib";
import { unzlibSync, zipSync } from "fflate";
import { ToolError, type OutFile, type Progress } from "./types";

export async function loadPdf(bytes: ArrayBuffer | Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (e instanceof EncryptedPDFError || String(e).includes("encrypted")) throw new ToolError("encrypted");
    throw new ToolError("unprocessable_file");
  }
}

const pdfBlob = (b: Uint8Array) => new Blob([b as BlobPart], { type: "application/pdf" });

export async function merge(files: ArrayBuffer[], onProgress?: Progress): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    const src = await loadPdf(files[i]);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
    onProgress?.((i + 1) / files.length);
  }
  return out.save({ useObjectStreams: true });
}

/** « 1-3, 5, 8- » → groupes d'indices (base 0). Une plage par fichier. */
export function parseRanges(spec: string, pageCount: number): number[][] {
  const groups: number[][] = [];
  for (const raw of spec.split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
    const m = raw.match(/^(\d*)\s*[-–]\s*(\d*)$/);
    let a: number, b: number;
    if (m) {
      a = m[1] ? parseInt(m[1], 10) : 1;
      b = m[2] ? parseInt(m[2], 10) : pageCount;
    } else if (/^\d+$/.test(raw)) {
      a = b = parseInt(raw, 10);
    } else throw new ToolError("invalidRanges");
    if (a < 1 || b > pageCount || a > b) throw new ToolError("invalidRanges");
    groups.push(Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i));
  }
  if (!groups.length) throw new ToolError("invalidRanges");
  return groups;
}

/** Ensemble de pages (base 0) depuis « 1, 3-5 ». */
export function parsePageSet(spec: string, pageCount: number): number[] {
  return [...new Set(parseRanges(spec, pageCount).flat())].sort((a, b) => a - b);
}

async function subset(src: PDFDocument, indices: number[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const pages = await doc.copyPages(src, indices);
  pages.forEach((p) => doc.addPage(p));
  return doc.save({ useObjectStreams: true });
}

export async function split(bytes: ArrayBuffer, base: string, o: { mode: string; ranges: string; every: number; sizeMb: number }, onProgress?: Progress): Promise<OutFile[]> {
  const src = await loadPdf(bytes);
  const n = src.getPageCount();
  let groups: number[][];
  if (o.mode === "every") {
    const k = Math.max(1, o.every);
    groups = [];
    for (let i = 0; i < n; i += k) groups.push(Array.from({ length: Math.min(k, n - i) }, (_, j) => i + j));
  } else if (o.mode === "size") {
    // Taille de chaque page seule (majorée : les ressources partagées sont comptées plusieurs fois).
    const limit = o.sizeMb * 1024 * 1024;
    const sizes: number[] = [];
    for (let i = 0; i < n; i++) {
      sizes.push((await subset(src, [i])).length);
      onProgress?.((i + 1) / n / 2);
    }
    groups = [];
    let cur: number[] = [];
    let acc = 0;
    sizes.forEach((s, i) => {
      if (cur.length && acc + s > limit) { groups.push(cur); cur = []; acc = 0; }
      cur.push(i); acc += s;
    });
    if (cur.length) groups.push(cur);
  } else groups = parseRanges(o.ranges, n);
  const out: OutFile[] = [];
  for (let g = 0; g < groups.length; g++) {
    const idx = groups[g];
    const label = idx.length === 1 ? `${idx[0] + 1}` : `${idx[0] + 1}-${idx[idx.length - 1] + 1}`;
    out.push({ name: `${base}_${label}.pdf`, blob: pdfBlob(await subset(src, idx)) });
    onProgress?.(0.5 + (g + 1) / groups.length / 2);
  }
  return out;
}

export async function keepPages(bytes: ArrayBuffer, pages: number[], action: "extract" | "delete"): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const n = src.getPageCount();
  const set = new Set(pages);
  const keep = action === "extract" ? pages.filter((p) => p < n) : src.getPageIndices().filter((i) => !set.has(i));
  if (!keep.length) throw new ToolError("invalidRanges");
  return subset(src, keep);
}

/** Nouvel ordre des pages, avec une rotation supplémentaire en degrés pour chacune. */
export async function organize(bytes: ArrayBuffer, order: { index: number; rotate: number }[]): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const doc = await PDFDocument.create();
  const pages = await doc.copyPages(src, order.map((o) => o.index));
  pages.forEach((p, i) => {
    const extra = order[i].rotate;
    if (extra) p.setRotation(degrees((p.getRotation().angle + extra + 360) % 360));
    doc.addPage(p);
  });
  return doc.save({ useObjectStreams: true });
}

export interface ImgInput { bytes: Uint8Array; type: "jpg" | "png"; width: number; height: number }
const SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MARGINS = { none: 0, small: 20, large: 50 } as const;

export async function fromImages(images: ImgInput[], o: { pageSize: string; orientation: string; margin: string }, onProgress?: Progress): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < images.length; i++) {
    const im = images[i];
    const img = im.type === "jpg" ? await doc.embedJpg(im.bytes) : await doc.embedPng(im.bytes);
    const m = MARGINS[o.margin as keyof typeof MARGINS] ?? 20;
    let w: number, h: number;
    if (o.pageSize === "fit") {
      w = im.width * 0.75 + 2 * m;
      h = im.height * 0.75 + 2 * m;
    } else {
      const [pw, ph] = SIZES[o.pageSize as keyof typeof SIZES] ?? SIZES.a4;
      const landscape = o.orientation === "landscape" || (o.orientation === "auto" && im.width > im.height);
      [w, h] = landscape ? [ph, pw] : [pw, ph];
    }
    const page = doc.addPage([w, h]);
    const scale = Math.min((w - 2 * m) / im.width, (h - 2 * m) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    page.drawImage(img, { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh });
    onProgress?.((i + 1) / images.length);
  }
  return doc.save({ useObjectStreams: true });
}

export async function watermark(bytes: ArrayBuffer, o: { text: string; opacity: number; position: string; size: number }): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const text = toWinAnsi(o.text || " ");
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const size = o.size;
    const tw = font.widthOfTextAtSize(text, size);
    let x = (width - tw) / 2, y = (height - size) / 2, rotate = 0;
    if (o.position === "diagonal") {
      rotate = Math.atan2(height, width) * (180 / Math.PI);
      const r = (rotate * Math.PI) / 180;
      x = width / 2 - (tw / 2) * Math.cos(r) + (size / 3) * Math.sin(r);
      y = height / 2 - (tw / 2) * Math.sin(r) - (size / 3) * Math.cos(r);
    } else if (o.position === "top") y = height - size - 30;
    else if (o.position === "bottom") y = 30;
    page.drawText(text, { x, y, size, font, color: rgb(0.45, 0.45, 0.5), opacity: o.opacity / 100, rotate: degrees(rotate) });
  }
  return doc.save({ useObjectStreams: true });
}

export async function pageNumbers(bytes: ArrayBuffer, o: { position: string; style: string; start: number }, pageWord: string): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const total = pages.length + o.start - 1;
  const size = 11, margin = 24;
  pages.forEach((page, i) => {
    const n = o.start + i;
    // pageWord = « Page {n} » traduit ; les polices PDF standard n'écrivent que l'alphabet latin.
    const word = /^[\x20-\x7e\u00a0-\u00ff{}]+$/.test(pageWord) ? pageWord : "Page {n}";
    const label = o.style === "n-of-total" ? `${n} / ${total}` : o.style === "page-n" ? word.replace("{n}", String(n)) : `${n}`;
    const { width, height } = page.getSize();
    const tw = font.widthOfTextAtSize(label, size);
    const [v, hpos] = o.position.split("-");
    const x = hpos === "left" ? margin : hpos === "right" ? width - margin - tw : (width - tw) / 2;
    const y = v === "top" ? height - margin - size : margin;
    page.drawText(label, { x, y, size, font, color: rgb(0.2, 0.2, 0.25) });
  });
  return doc.save({ useObjectStreams: true });
}

/** Place une signature (PNG transparent) ; x, y, w en fraction de la page, origine en haut à gauche. */
export async function sign(bytes: ArrayBuffer, png: Uint8Array, place: { page: number; x: number; y: number; w: number; aspect: number }, dateText?: string): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const img = await doc.embedPng(png);
  const page = doc.getPage(Math.min(place.page, doc.getPageCount() - 1));
  const { width, height } = page.getSize();
  const w = place.w * width, h = w / place.aspect;
  const x = place.x * width, yTop = place.y * height;
  page.drawImage(img, { x, y: height - yTop - h, width: w, height: h });
  if (dateText) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText(toWinAnsi(dateText), { x, y: height - yTop - h - 12, size: 9, font, color: rgb(0.2, 0.2, 0.25) });
  }
  return doc.save({ useObjectStreams: true });
}

/** Les polices standard PDF ne couvrent que WinAnsi : on retire les caractères qu'elles ne savent pas écrire. */
function toWinAnsi(s: string): string {
  return s.normalize("NFC").replace(/[^\x20-\x7e -ÿ€‘’“”–—…•]/g, "?");
}

// ---------- Compression ----------

const LEVELS = {
  low: { maxDim: 2400, quality: 0.85 },
  recommended: { maxDim: 1600, quality: 0.7 },
  extreme: { maxDim: 1000, quality: 0.5 },
} as const;

/**
 * Compression locale qui garde le texte sélectionnable : on réencode les images
 * (JPEG, et images brutes RVB ou niveaux de gris) en JPEG plus léger, puis on
 * réécrit le fichier avec des flux d'objets.
 */
export async function compress(bytes: ArrayBuffer, level: keyof typeof LEVELS, onProgress?: Progress): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const { maxDim, quality } = LEVELS[level] ?? LEVELS.recommended;
  const objs = doc.context.enumerateIndirectObjects();
  const images = objs.filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
  let done = 0;
  for (const [ref, obj] of images) {
    const s = obj as PDFRawStream;
    try {
      const out = await recompressImage(s, maxDim, quality);
      if (out && out.bytes.length < s.contents.length * 0.9) {
        const dict = s.dict.clone(doc.context);
        dict.set(PDFName.of("Filter"), PDFName.of("DCTDecode"));
        dict.delete(PDFName.of("DecodeParms"));
        dict.set(PDFName.of("Width"), PDFNumber.of(out.width));
        dict.set(PDFName.of("Height"), PDFNumber.of(out.height));
        dict.set(PDFName.of("BitsPerComponent"), PDFNumber.of(8));
        dict.set(PDFName.of("ColorSpace"), PDFName.of(out.gray ? "DeviceGray" : "DeviceRGB"));
        dict.set(PDFName.of("Length"), PDFNumber.of(out.bytes.length));
        doc.context.assign(ref, PDFRawStream.of(dict, out.bytes));
      }
    } catch {
      /* image ignorée : format non géré */
    }
    onProgress?.(++done / Math.max(1, images.length), `${done}/${images.length}`);
  }
  doc.setProducer("Fileo Toolkit");
  return doc.save({ useObjectStreams: true });
}

function filterName(s: PDFRawStream): string | null {
  const f = s.dict.get(PDFName.of("Filter"));
  if (f instanceof PDFName) return f.asString();
  if (f instanceof PDFArray && f.size() === 1) return (f.get(0) as PDFName).asString();
  return f ? "multi" : null;
}
const num = (s: PDFRawStream, k: string) => (s.dict.get(PDFName.of(k)) as PDFNumber | undefined)?.asNumber();

async function recompressImage(s: PDFRawStream, maxDim: number, quality: number) {
  const filter = filterName(s);
  const w = num(s, "Width")!, h = num(s, "Height")!;
  if (!w || !h || w * h < 40000) return null; // petites images : gain négligeable
  if (s.dict.get(PDFName.of("ImageMask")) || s.dict.get(PDFName.of("Decode"))) return null;
  let bitmap: ImageBitmap | null = null;
  let gray = false;
  const cs = s.dict.get(PDFName.of("ColorSpace"));
  const csName = cs instanceof PDFName ? cs.asString() : null;
  if (filter === "/DCTDecode") {
    if (csName === "/DeviceCMYK" || num(s, "BitsPerComponent") !== 8) return null;
    gray = csName === "/DeviceGray";
    bitmap = await createImageBitmap(new Blob([s.contents as BlobPart], { type: "image/jpeg" }));
  } else if (filter === "/FlateDecode") {
    if (num(s, "BitsPerComponent") !== 8 || (csName !== "/DeviceRGB" && csName !== "/DeviceGray")) return null;
    gray = csName === "/DeviceGray";
    const comps = gray ? 1 : 3;
    let raw = unzlibSync(s.contents);
    const parms = s.dict.get(PDFName.of("DecodeParms"));
    const predictor = parms && "get" in parms ? ((parms as any).get(PDFName.of("Predictor")) as PDFNumber | undefined)?.asNumber() ?? 1 : 1;
    if (predictor >= 10) raw = unpredictPng(raw, w, comps);
    else if (predictor !== 1) return null;
    if (raw.length < w * h * comps) return null;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < w * h; i++, j += comps) {
      rgba[i * 4] = raw[j];
      rgba[i * 4 + 1] = raw[gray ? j : j + 1];
      rgba[i * 4 + 2] = raw[gray ? j : j + 2];
      rgba[i * 4 + 3] = 255;
    }
    bitmap = await createImageBitmap(new ImageData(rgba, w, h));
  } else return null;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const nw = Math.max(1, Math.round(w * scale)), nh = Math.max(1, Math.round(h * scale));
  const canvas = new OffscreenCanvas(nw, nh);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, nw, nh);
  bitmap.close();
  if (gray) {
    // Le JPEG produit par le navigateur est en RVB : on garde un espace RVB.
    gray = false;
  }
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: nw, height: nh, gray };
}

function unpredictPng(data: Uint8Array, w: number, comps: number): Uint8Array {
  const row = w * comps;
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const ft = data[y * (row + 1)];
    const src = y * (row + 1) + 1;
    const dst = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= comps ? out[dst + x - comps] : 0;
      const b = y > 0 ? out[dst - row + x] : 0;
      const c = x >= comps && y > 0 ? out[dst - row + x - comps] : 0;
      let v = data[src + x];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst + x] = v & 0xff;
    }
  }
  return out;
}

export function zipFiles(files: { name: string; bytes: Uint8Array }[], level: 0 | 6 | 9 = 6): Uint8Array {
  const entries: Record<string, [Uint8Array, { level: 0 | 6 | 9 }]> = {};
  const used = new Set<string>();
  for (const f of files) {
    let n = f.name, k = 1;
    while (used.has(n)) { const i = f.name.lastIndexOf("."); n = i > 0 ? `${f.name.slice(0, i)} (${++k})${f.name.slice(i)}` : `${f.name} (${++k})`; }
    used.add(n);
    entries[n] = [f.bytes, { level }];
  }
  return zipSync(entries);
}
