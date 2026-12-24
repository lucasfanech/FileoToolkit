/**
 * Images dans le navigateur : décodage natif (JPG, PNG, WebP, AVIF, GIF, BMP, ICO, SVG),
 * libheif (HEIC), UTIF (TIFF) ; encodage canvas, jSquash (AVIF, WebP), gifenc, UPNG, UTIF.
 */
import { ToolError, type OutFile, type Progress } from "./types";
import type { Sniffed } from "./sniff";
import { baseName } from "./sniff";

export interface Raster { canvas: OffscreenCanvas | HTMLCanvasElement; width: number; height: number; alpha: boolean }

function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}
const ctx2d = (c: OffscreenCanvas | HTMLCanvasElement) => c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;

function hasAlpha(c: OffscreenCanvas | HTMLCanvasElement): boolean {
  const d = ctx2d(c).getImageData(0, 0, c.width, c.height).data;
  const step = Math.max(4, Math.floor(d.length / 4 / 200000) * 4);
  for (let i = 3; i < d.length; i += step) if (d[i] < 255) return true;
  return false;
}

function fromImageData(id: ImageData): Raster {
  const c = makeCanvas(id.width, id.height);
  ctx2d(c).putImageData(id, 0, 0);
  return { canvas: c, width: id.width, height: id.height, alpha: hasAlpha(c) };
}

async function decodeHeic(buf: ArrayBuffer): Promise<Raster> {
  const mod: any = await import("libheif-js/wasm-bundle");
  const libheif = mod.default ?? mod;
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(new Uint8Array(buf));
  if (!images?.length) throw new ToolError("unprocessable_file");
  const img = images[0];
  const w = img.get_width(), h = img.get_height();
  const id = new ImageData(w, h);
  await new Promise<void>((res, rej) => img.display(id, (r: unknown) => (r ? res() : rej(new ToolError("unprocessable_file")))));
  img.free?.();
  return fromImageData(id);
}

async function decodeTiff(buf: ArrayBuffer): Promise<Raster> {
  const UTIF: any = (await import("utif")).default ?? (await import("utif"));
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new ToolError("unprocessable_file");
  UTIF.decodeImage(buf, ifds[0]);
  const rgba = UTIF.toRGBA8(ifds[0]);
  return fromImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), ifds[0].width, ifds[0].height));
}

async function decodeWithElement(blob: Blob): Promise<Raster> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    let w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) { w = 1024; h = 1024; } // SVG sans taille
    const c = makeCanvas(w, h);
    ctx2d(c).drawImage(img, 0, 0, w, h);
    return { canvas: c, width: w, height: h, alpha: hasAlpha(c) };
  } catch {
    throw new ToolError("unprocessable_file");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function decode(file: Blob, kind: Sniffed | null): Promise<Raster> {
  const mime = kind?.mime ?? file.type;
  if (mime === "image/heic" || mime === "image/heif") {
    // Safari sait décoder le HEIC nativement ; sinon libheif.
    try { if (/^((?!chrome|android).)*safari/i.test(navigator.userAgent)) return await decodeWithElement(file); } catch {}
    return decodeHeic(await file.arrayBuffer());
  }
  if (mime === "image/tiff") return decodeTiff(await file.arrayBuffer());
  if (mime === "image/svg+xml" || mime === "image/x-icon") return decodeWithElement(file);
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const c = makeCanvas(bmp.width, bmp.height);
    ctx2d(c).drawImage(bmp, 0, 0);
    const r = { canvas: c, width: bmp.width, height: bmp.height, alpha: false };
    bmp.close();
    r.alpha = mime === "image/jpeg" ? false : hasAlpha(c);
    return r;
  } catch {
    return decodeWithElement(file);
  }
}

// ---------- Encodage ----------

export type OutFormat = "jpg" | "png" | "webp" | "avif" | "gif" | "bmp" | "tiff" | "ico";
const MIME: Record<OutFormat, string> = {
  jpg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif",
  gif: "image/gif", bmp: "image/bmp", tiff: "image/tiff", ico: "image/x-icon",
};

function imageData(r: Raster, flattenWhite = false): ImageData {
  if (flattenWhite && r.alpha) {
    const c = makeCanvas(r.width, r.height);
    const g = ctx2d(c);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, r.width, r.height);
    g.drawImage(r.canvas as CanvasImageSource, 0, 0);
    return g.getImageData(0, 0, r.width, r.height);
  }
  return ctx2d(r.canvas).getImageData(0, 0, r.width, r.height);
}

async function canvasBlob(c: OffscreenCanvas | HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  if ("convertToBlob" in c) return c.convertToBlob({ type, quality });
  return new Promise((res, rej) => (c as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new ToolError("generic"))), type, quality));
}

export async function encode(r: Raster, fmt: OutFormat, quality = 90): Promise<Blob> {
  const q = Math.min(1, Math.max(0.01, quality / 100));
  switch (fmt) {
    case "jpg": {
      if (r.alpha) {
        const id = imageData(r, true);
        return canvasBlob(fromImageData(id).canvas, "image/jpeg", q);
      }
      return canvasBlob(r.canvas, "image/jpeg", q);
    }
    case "png": return canvasBlob(r.canvas, "image/png");
    case "webp": {
      const b = await canvasBlob(r.canvas, "image/webp", q);
      if (b.type === "image/webp") return b;
      const { encode: enc } = await import("@jsquash/webp");
      return new Blob([await enc(imageData(r), { quality })], { type: "image/webp" });
    }
    case "avif": {
      const { encode: enc } = await import("@jsquash/avif");
      return new Blob([await enc(imageData(r), { quality: Math.round(quality * 0.6 + 10) })], { type: "image/avif" });
    }
    case "gif": {
      const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
      const id = imageData(r);
      const palette = quantize(id.data, 256, { format: r.alpha ? "rgba4444" : "rgb565", oneBitAlpha: r.alpha });
      const index = applyPalette(id.data, palette, r.alpha ? "rgba4444" : "rgb565");
      const gif = GIFEncoder();
      gif.writeFrame(index, r.width, r.height, { palette, transparent: r.alpha, transparentIndex: r.alpha ? palette.findIndex((p: number[]) => p[3] === 0) : 0 });
      gif.finish();
      return new Blob([gif.bytes() as BlobPart], { type: "image/gif" });
    }
    case "bmp": return new Blob([encodeBmp(imageData(r, true))], { type: "image/bmp" });
    case "tiff": {
      const UTIF: any = (await import("utif")).default ?? (await import("utif"));
      const id = imageData(r);
      return new Blob([UTIF.encodeImage(id.data.buffer, r.width, r.height)], { type: "image/tiff" });
    }
    case "ico": return encodeIco(r);
  }
}

function encodeBmp(id: ImageData): ArrayBuffer {
  const { width: w, height: h, data } = id;
  const rowSize = Math.ceil((w * 3) / 4) * 4;
  const size = 54 + rowSize * h;
  const buf = new ArrayBuffer(size);
  const v = new DataView(buf);
  v.setUint16(0, 0x424d);
  v.setUint32(2, size, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, rowSize * h, true);
  v.setInt32(38, 2835, true);
  v.setInt32(42, 2835, true);
  const out = new Uint8Array(buf);
  for (let y = 0; y < h; y++) {
    const row = 54 + (h - 1 - y) * rowSize;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4, d = row + x * 3;
      out[d] = data[s + 2]; out[d + 1] = data[s + 1]; out[d + 2] = data[s];
    }
  }
  return buf;
}

async function encodeIco(r: Raster): Promise<Blob> {
  const sizes = [16, 32, 48, 64, 128, 256].filter((s) => s <= Math.max(r.width, r.height));
  if (!sizes.length) sizes.push(16);
  const pngs: Uint8Array[] = [];
  for (const s of sizes) {
    const c = makeCanvas(s, s);
    const g = ctx2d(c);
    const scale = Math.min(s / r.width, s / r.height);
    const w = r.width * scale, h = r.height * scale;
    g.imageSmoothingQuality = "high";
    g.drawImage(r.canvas as CanvasImageSource, (s - w) / 2, (s - h) / 2, w, h);
    pngs.push(new Uint8Array(await (await canvasBlob(c, "image/png")).arrayBuffer()));
  }
  const header = new DataView(new ArrayBuffer(6 + 16 * sizes.length));
  header.setUint16(2, 1, true);
  header.setUint16(4, sizes.length, true);
  let offset = 6 + 16 * sizes.length;
  sizes.forEach((s, i) => {
    const o = 6 + 16 * i;
    header.setUint8(o, s >= 256 ? 0 : s);
    header.setUint8(o + 1, s >= 256 ? 0 : s);
    header.setUint16(o + 4, 1, true);
    header.setUint16(o + 6, 32, true);
    header.setUint32(o + 8, pngs[i].length, true);
    header.setUint32(o + 12, offset, true);
    offset += pngs[i].length;
  });
  return new Blob([header.buffer, ...pngs.map((p) => p as BlobPart)], { type: "image/x-icon" });
}

/** PNG avec palette (compression avec perte, comme TinyPNG). */
async function quantizedPng(r: Raster, colors: number): Promise<Blob> {
  const UPNG: any = (await import("upng-js")).default ?? (await import("upng-js"));
  const id = imageData(r);
  return new Blob([UPNG.encode([id.data.buffer], r.width, r.height, colors)], { type: "image/png" });
}

// ---------- Transformations ----------

export function resizeRaster(r: Raster, w: number, h: number): Raster {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  let src: CanvasImageSource = r.canvas as CanvasImageSource;
  let sw = r.width, sh = r.height;
  // Réduction par paliers de moitié : bien plus net qu'un seul redimensionnement.
  while (sw / 2 >= w && sh / 2 >= h) {
    const c = makeCanvas(Math.round(sw / 2), Math.round(sh / 2));
    const g = ctx2d(c);
    g.imageSmoothingQuality = "high";
    g.drawImage(src, 0, 0, c.width, c.height);
    src = c as CanvasImageSource; sw = c.width; sh = c.height;
  }
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, w, h);
  return { canvas: c, width: w, height: h, alpha: r.alpha };
}

export function cropRaster(r: Raster, x: number, y: number, w: number, h: number): Raster {
  const c = makeCanvas(Math.round(w), Math.round(h));
  ctx2d(c).drawImage(r.canvas as CanvasImageSource, x, y, w, h, 0, 0, c.width, c.height);
  return { canvas: c, width: c.width, height: c.height, alpha: r.alpha };
}

/** Recadrage centré au ratio demandé (« cover »). */
export function cropToRatio(r: Raster, ratio: number): Raster {
  const cur = r.width / r.height;
  if (Math.abs(cur - ratio) < 0.001) return r;
  if (cur > ratio) { const w = r.height * ratio; return cropRaster(r, (r.width - w) / 2, 0, w, r.height); }
  const h = r.width / ratio;
  return cropRaster(r, 0, (r.height - h) / 2, r.width, h);
}

export function rotateFlip(r: Raster, rotate: number, flip: string): Raster {
  const swap = rotate === 90 || rotate === 270;
  const c = makeCanvas(swap ? r.height : r.width, swap ? r.width : r.height);
  const g = ctx2d(c);
  g.translate(c.width / 2, c.height / 2);
  g.rotate((rotate * Math.PI) / 180);
  g.scale(flip === "horizontal" ? -1 : 1, flip === "vertical" ? -1 : 1);
  g.drawImage(r.canvas as CanvasImageSource, -r.width / 2, -r.height / 2);
  return { canvas: c, width: c.width, height: c.height, alpha: r.alpha };
}

/** Format de sortie quand l'outil garde « le même format ». */
export function sameFormat(kind: Sniffed | null): OutFormat {
  switch (kind?.mime) {
    case "image/png": case "image/gif": case "image/svg+xml": case "image/x-icon": return "png";
    case "image/webp": return "webp";
    case "image/avif": return "avif";
    case "image/bmp": return "bmp";
    default: return "jpg";
  }
}

/** Encode sous une taille cible : qualité par dichotomie, puis réduction des dimensions si besoin. */
export async function encodeUnder(r: Raster, fmt: OutFormat, maxBytes: number): Promise<Blob> {
  if (fmt === "png") {
    for (const colors of [256, 128, 64, 32]) {
      const b = await quantizedPng(r, colors);
      if (b.size <= maxBytes) return b;
    }
    fmt = r.alpha ? "webp" : "jpg";
  }
  if (fmt !== "jpg" && fmt !== "webp" && fmt !== "avif") fmt = "jpg";
  let cur = r;
  for (let attempt = 0; attempt < 8; attempt++) {
    let lo = 5, hi = 95, best: Blob | null = null;
    while (lo <= hi) {
      const mid = Math.round((lo + hi) / 2);
      const b = await encode(cur, fmt, mid);
      if (b.size <= maxBytes) { best = b; lo = mid + 1; } else hi = mid - 1;
    }
    if (best) return best;
    cur = resizeRaster(cur, cur.width * 0.8, cur.height * 0.8);
  }
  return encode(cur, fmt, 5);
}

export async function compressImage(file: Blob, kind: Sniffed | null, o: { mode: string; quality: number; targetKb: number }): Promise<{ blob: Blob; ext: OutFormat }> {
  const r = await decode(file, kind);
  let fmt = sameFormat(kind);
  if (fmt === "bmp") fmt = "png";
  if (o.mode === "target") {
    const blob = await encodeUnder(r, fmt, o.targetKb * 1024);
    return { blob, ext: extOf(blob, fmt) };
  }
  if (fmt === "png") {
    const colors = o.quality >= 90 ? 256 : o.quality >= 70 ? 128 : o.quality >= 40 ? 64 : 32;
    return { blob: await quantizedPng(r, colors), ext: "png" };
  }
  return { blob: await encode(r, fmt, o.quality), ext: fmt };
}

function extOf(b: Blob, fallback: OutFormat): OutFormat {
  return (Object.entries(MIME).find(([, m]) => m === b.type)?.[0] as OutFormat) ?? fallback;
}

export const PRESETS: Record<string, [number, number]> = {
  square: [1080, 1080], story: [1080, 1920], landscape: [1200, 675], "facebook-cover": [820, 312], youtube: [1280, 720], linkedin: [1584, 396],
  "photo-35x45": [413, 531], "photo-200x230": [200, 230], "signature-140x60": [140, 60],
};
export const FORM_PRESET_KB: Record<string, number> = { "photo-35x45": 100, "photo-200x230": 50, "signature-140x60": 20 };

export async function resizeImage(file: Blob, kind: Sniffed | null, o: { mode: string; width: number; height: number; percent: number; preset: string }): Promise<Blob> {
  const r = await decode(file, kind);
  let out: Raster;
  if (o.mode === "percent") out = resizeRaster(r, (r.width * o.percent) / 100, (r.height * o.percent) / 100);
  else if (o.mode === "preset") {
    const [w, h] = PRESETS[o.preset] ?? PRESETS.square;
    out = resizeRaster(cropToRatio(r, w / h), w, h);
  } else {
    const w = o.width || r.width;
    const h = o.height || Math.round((w * r.height) / r.width);
    out = o.height ? resizeRaster(cropToRatio(r, w / h), w, h) : resizeRaster(r, w, h);
  }
  return encode(out, sameFormat(kind), 92);
}

export async function cropRotate(file: Blob, kind: Sniffed | null, o: { ratio: string; rotate: string; flip: string }): Promise<Blob> {
  let r = await decode(file, kind);
  r = rotateFlip(r, parseInt(o.rotate, 10) || 0, o.flip);
  if (o.ratio !== "free") {
    const [a, b] = o.ratio.split(":").map(Number);
    r = cropToRatio(r, a / b);
  }
  return encode(r, sameFormat(kind), 92);
}

/* ---------- Masquer une zone ---------- */

/** Zone en fraction de l'image, origine en haut à gauche. */
export interface Zone { x: number; y: number; w: number; h: number }

/**
 * Floute, pixelise ou noircit des zones. Le détail d'origine est réellement perdu : la zone est réduite à quelques
 * points avant d'être agrandie. L'image est réencodée, donc ni EXIF ni vignette d'origine n'y survivent.
 */
export async function redact(file: Blob, kind: Sniffed | null, zones: Zone[], o: { effect: string; strength: number }): Promise<{ blob: Blob; ext: OutFormat }> {
  const r = await decode(file, kind);
  const g = ctx2d(r.canvas);
  for (const z of zones) {
    const x = Math.max(0, Math.floor(z.x * r.width)), y = Math.max(0, Math.floor(z.y * r.height));
    const w = Math.min(r.width - x, Math.ceil(z.w * r.width)), h = Math.min(r.height - y, Math.ceil(z.h * r.height));
    if (w < 1 || h < 1) continue;
    if (o.effect === "black") { g.fillStyle = "#000"; g.fillRect(x, y, w, h); continue; }
    // Au plus 24 blocs sur le petit côté, au moins 3 : illisible même au réglage le plus léger.
    const blocks = Math.round(24 - (21 * (o.strength - 10)) / 90);
    const cell = Math.max(2, Math.min(w, h) / blocks);
    let small = resizeRaster(cropRaster(r, x, y, w, h), Math.max(1, w / cell), Math.max(1, h / cell));
    g.save();
    g.imageSmoothingEnabled = o.effect === "blur";
    g.imageSmoothingQuality = "high";
    if (o.effect === "blur") {
      // Agrandissement par paliers : un flou régulier, sans dépendre de ctx.filter (absent de Safari).
      while (small.width * 2 < w || small.height * 2 < h) small = resizeRaster(small, small.width * 2, small.height * 2);
    }
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.clearRect(x, y, w, h);
    g.drawImage(small.canvas as CanvasImageSource, x, y, w, h);
    g.restore();
  }
  const ext = sameFormat(kind);
  return { blob: await encode(r, ext, 92), ext };
}

/* ---------- Assembler des images ---------- */

/** Limites des canvas : au-delà, les navigateurs rendent une image vide. */
const MAX_SIDE = 16_000, MAX_AREA = 80_000_000;

export async function combine(
  files: { file: Blob; kind: Sniffed | null }[],
  o: { layout: string; columns: number; gap: number; background: string; to: string },
  labels: [string, string],
  onProgress?: Progress,
): Promise<Blob> {
  const imgs: Raster[] = [];
  for (let i = 0; i < files.length; i++) {
    let r = await decode(files[i].file, files[i].kind);
    // 50 photos de 12 Mpx ne tiendraient pas en mémoire : chacune reçoit sa part de la surface maximale.
    const cap = Math.sqrt(Math.min(1, (MAX_AREA / files.length) * 2 / (r.width * r.height)));
    if (cap < 1) r = resizeRaster(r, r.width * cap, r.height * cap);
    imgs.push(r);
    onProgress?.(((i + 1) / files.length) * 0.8);
  }
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)];
  const cells: { x: number; y: number; w: number; h: number }[] = [];
  let W = 0, H = 0;
  if (o.layout === "vertical") {
    W = Math.max(...imgs.map((r) => r.width));
    for (const r of imgs) { const h = (W * r.height) / r.width; cells.push({ x: 0, y: H, w: W, h }); H += h + o.gap; }
    H -= o.gap;
  } else if (o.layout === "grid") {
    const cols = Math.min(o.columns, imgs.length), rows = Math.ceil(imgs.length / cols);
    const cw = median(imgs.map((r) => r.width)), ch = cw / median(imgs.map((r) => r.width / r.height));
    imgs.forEach((r, i) => {
      const k = Math.min(cw / r.width, ch / r.height), w = r.width * k, h = r.height * k;
      cells.push({ x: (i % cols) * (cw + o.gap) + (cw - w) / 2, y: Math.floor(i / cols) * (ch + o.gap) + (ch - h) / 2, w, h });
    });
    W = cols * (cw + o.gap) - o.gap; H = rows * (ch + o.gap) - o.gap;
  } else {
    H = Math.max(...imgs.map((r) => r.height));
    for (const r of imgs) { const w = (H * r.width) / r.height; cells.push({ x: W, y: 0, w, h: H }); W += w + o.gap; }
    W -= o.gap;
  }
  const k = Math.min(1, MAX_SIDE / W, MAX_SIDE / H, Math.sqrt(MAX_AREA / (W * H)));
  const c = makeCanvas(Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)));
  const g = ctx2d(c);
  g.fillStyle = o.background === "black" ? "#000" : "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = "high";
  imgs.forEach((r, i) => { const z = cells[i]; g.drawImage(r.canvas as CanvasImageSource, z.x * k, z.y * k, z.w * k, z.h * k); });
  if (o.layout === "before-after") {
    const size = Math.max(14, Math.round(c.height * 0.045));
    g.font = `700 ${size}px Helvetica, Arial, "Noto Sans", sans-serif`;
    g.textBaseline = "middle";
    labels.forEach((text, i) => {
      const z = cells[i];
      if (!z) return;
      const x = z.x * k + size * 0.6, y = size * 0.6, w = g.measureText(text).width + size * 1.2, h = size * 1.7;
      g.fillStyle = "rgba(0,0,0,0.65)";
      g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.fill();
      g.fillStyle = "#fff";
      g.fillText(text, x + size * 0.6, y + h / 2);
    });
  }
  return encode({ canvas: c, width: c.width, height: c.height, alpha: false }, o.to === "png" ? "png" : "jpg", 92);
}

export async function formPhoto(file: Blob, kind: Sniffed | null, o: { preset: string; width: number; height: number; maxKb: number }): Promise<Blob> {
  const r = await decode(file, kind);
  const [w, h] = o.preset !== "custom" && PRESETS[o.preset] ? PRESETS[o.preset] : [o.width, o.height];
  const maxKb = o.preset !== "custom" && FORM_PRESET_KB[o.preset] ? Math.min(o.maxKb, FORM_PRESET_KB[o.preset]) : o.maxKb;
  const out = resizeRaster(cropToRatio(r, w / h), w, h);
  out.alpha = false;
  return encodeUnder(out, "jpg", maxKb * 1024);
}

export async function convertImages(files: { file: Blob; name: string; kind: Sniffed | null }[], o: { to: string; quality: number; stripExif: boolean }, onProgress?: Progress): Promise<OutFile[]> {
  const out: OutFile[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const r = await decode(f.file, f.kind);
    let blob = await encode(r, o.to as OutFormat, o.quality);
    if (!o.stripExif && o.to === "jpg" && f.kind?.mime === "image/jpeg") blob = await copyExif(f.file, blob);
    out.push({ name: `${baseName(f.name)}.${o.to}`, blob });
    onProgress?.((i + 1) / files.length, `${i + 1}/${files.length}`);
  }
  return out;
}

export async function rasterToPdfInput(file: Blob, kind: Sniffed | null) {
  if (kind?.mime === "image/jpeg") {
    const bmp = await createImageBitmap(file, { imageOrientation: "none" }).catch(() => null);
    // JPEG sans rotation EXIF : on l'intègre tel quel, sans perte.
    if (bmp && (await exifOrientation(file)) <= 1) {
      const res = { bytes: new Uint8Array(await file.arrayBuffer()), type: "jpg" as const, width: bmp.width, height: bmp.height };
      bmp.close();
      return res;
    }
    bmp?.close();
  }
  const r = await decode(file, kind);
  const blob = r.alpha ? await encode(r, "png") : await encode(r, "jpg", 92);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: r.alpha ? ("png" as const) : ("jpg" as const), width: r.width, height: r.height };
}

// ---------- EXIF ----------

/** Segments JPEG (marqueur, début, fin). */
function jpegSegments(b: Uint8Array): { marker: number; start: number; end: number }[] {
  const segs: { marker: number; start: number; end: number }[] = [];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const len = (b[i + 2] << 8) | b[i + 3];
    segs.push({ marker, start: i, end: i + 2 + len });
    i += 2 + len;
  }
  return segs;
}

async function exifOrientation(file: Blob): Promise<number> {
  try {
    const exifr: any = await import("exifr");
    return (await exifr.orientation(file)) ?? 1;
  } catch { return 1; }
}

/** EXIF minimal ne contenant que l'orientation. */
function orientationApp1(o: number): Uint8Array {
  const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = payload.length + 2;
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
}

/** Retire EXIF, GPS, XMP, IPTC et commentaires sans réencoder l'image quand c'est possible. */
export async function stripMetadata(file: Blob, kind: Sniffed | null): Promise<{ blob: Blob; ext: string }> {
  const b = new Uint8Array(await file.arrayBuffer());
  if (kind?.mime === "image/jpeg") {
    const orientation = await exifOrientation(file);
    const parts: Uint8Array[] = [b.slice(0, 2)];
    let last = 2;
    for (const s of jpegSegments(b)) {
      const drop = s.marker === 0xe1 || s.marker === 0xed || s.marker === 0xfe || (s.marker >= 0xe3 && s.marker <= 0xef);
      if (!drop) parts.push(b.slice(s.start, s.end));
      last = s.end;
    }
    if (orientation > 1) parts.splice(1, 0, orientationApp1(orientation));
    parts.push(b.slice(last));
    return { blob: new Blob(parts as BlobPart[], { type: "image/jpeg" }), ext: "jpg" };
  }
  if (kind?.mime === "image/png") {
    const parts: Uint8Array[] = [b.slice(0, 8)];
    const v = new DataView(b.buffer);
    let i = 8;
    while (i + 8 <= b.length) {
      const len = v.getUint32(i);
      const type = String.fromCharCode(...b.slice(i + 4, i + 8));
      const end = i + 12 + len;
      if (!["eXIf", "tEXt", "iTXt", "zTXt", "tIME"].includes(type)) parts.push(b.slice(i, end));
      i = end;
    }
    return { blob: new Blob(parts as BlobPart[], { type: "image/png" }), ext: "png" };
  }
  if (kind?.mime === "image/webp") {
    const v = new DataView(b.buffer);
    const chunks: Uint8Array[] = [];
    let i = 12;
    while (i + 8 <= b.length) {
      const type = String.fromCharCode(...b.slice(i, i + 4));
      const len = v.getUint32(i + 4, true);
      const end = i + 8 + len + (len & 1);
      if (type !== "EXIF" && type !== "XMP ") {
        const c = b.slice(i, end);
        if (type === "VP8X") c[8] &= ~(0x08 | 0x04); // drapeaux EXIF et XMP
        chunks.push(c);
      }
      i = end;
    }
    const size = 4 + chunks.reduce((a, c) => a + c.length, 0);
    const head = new Uint8Array(12);
    head.set(b.slice(0, 4));
    new DataView(head.buffer).setUint32(4, size, true);
    head.set(b.slice(8, 12), 8);
    return { blob: new Blob([head, ...chunks] as BlobPart[], { type: "image/webp" }), ext: "webp" };
  }
  // HEIC, TIFF : réencodage (les métadonnées ne suivent pas).
  const r = await decode(file, kind);
  return { blob: await encode(r, "jpg", 92), ext: "jpg" };
}

/** Recopie l'EXIF d'un JPEG source dans un JPEG produit (orientation remise à 1, l'image étant déjà tournée). */
async function copyExif(src: Blob, out: Blob): Promise<Blob> {
  const s = new Uint8Array(await src.arrayBuffer());
  const exif = jpegSegments(s).find((g) => g.marker === 0xe1 && String.fromCharCode(...s.slice(g.start + 4, g.start + 8)) === "Exif");
  if (!exif) return out;
  const seg = s.slice(exif.start, exif.end);
  resetOrientation(seg);
  const o = new Uint8Array(await out.arrayBuffer());
  const app0 = jpegSegments(o).find((g) => g.marker === 0xe0);
  const at = app0 ? app0.end : 2;
  return new Blob([o.slice(0, at), seg, o.slice(at)] as BlobPart[], { type: "image/jpeg" });
}

function resetOrientation(seg: Uint8Array) {
  const t = 10; // début de l'en-tête TIFF dans le segment APP1
  const le = seg[t] === 0x49;
  const v = new DataView(seg.buffer, seg.byteOffset);
  const u16 = (p: number) => v.getUint16(p, le);
  const ifd = t + v.getUint32(t + 4, le);
  if (ifd + 2 > seg.length) return;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > seg.length) return;
    if (u16(e) === 0x0112) { v.setUint16(e + 8, 1, le); return; }
  }
}

export async function readMetadata(file: Blob): Promise<{ fields: Record<string, unknown>; gps?: { latitude: number; longitude: number } }> {
  const exifr: any = await import("exifr");
  const fields = (await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false, translateValues: true, reviveValues: true }).catch(() => null)) ?? {};
  const gps = await exifr.gps(file).catch(() => null);
  return { fields, gps: gps && Number.isFinite(gps.latitude) ? gps : undefined };
}

export { baseName };
