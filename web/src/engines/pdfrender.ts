/** Rendu des pages PDF (vignettes, PDF en images) : pdf.js, chargé à la demande. */
import type { Progress, OutFile } from "./types";
import { ToolError } from "./types";

let lib: typeof import("pdfjs-dist") | null = null;
async function pdfjs() {
  if (!lib) {
    lib = await import("pdfjs-dist");
    lib.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
  }
  return lib;
}

export async function openPdf(bytes: ArrayBuffer, password?: string) {
  const p = await pdfjs();
  try {
    return await p.getDocument({
      data: new Uint8Array(bytes.slice(0)),
      password,
      wasmUrl: "/vendor/pdfjs/wasm/",
      cMapUrl: "/vendor/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
    }).promise;
  } catch (e: any) {
    if (e?.name === "PasswordException") throw new ToolError(password ? "wrongPassword" : "encrypted");
    throw new ToolError("unprocessable_file");
  }
}

type Doc = Awaited<ReturnType<typeof openPdf>>;

/** Libère le document (l'API a changé entre les versions de pdf.js). */
async function closeDoc(doc: Doc) {
  const d = doc as any;
  try {
    if (typeof d.destroy === "function") await d.destroy();
    else if (d.loadingTask?.destroy) await d.loadingTask.destroy();
    else d.cleanup?.();
  } catch { /* déjà libéré */ }
}

export async function renderPage(doc: Doc, n: number, opts: { width?: number; scale?: number }): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(n + 1);
  const base = page.getViewport({ scale: 1 });
  const scale = opts.width ? opts.width / base.width : opts.scale ?? 1;
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return canvas;
}

export async function thumbnails(bytes: ArrayBuffer, width = 160, onEach?: (i: number, url: string) => void): Promise<{ count: number; urls: string[] }> {
  const doc = await openPdf(bytes);
  const urls: string[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const c = await renderPage(doc, i, { width });
    const url = c.toDataURL("image/jpeg", 0.7);
    urls.push(url);
    onEach?.(i, url);
  }
  const count = doc.numPages;
  await closeDoc(doc);
  return { count, urls };
}

export async function pageCount(bytes: ArrayBuffer): Promise<number> {
  const doc = await openPdf(bytes);
  const n = doc.numPages;
  await closeDoc(doc);
  return n;
}

export async function toImages(bytes: ArrayBuffer, base: string, o: { format: string; dpi: string }, onProgress?: Progress): Promise<OutFile[]> {
  const doc = await openPdf(bytes);
  const scale = parseInt(o.dpi, 10) / 72;
  const type = o.format === "png" ? "image/png" : "image/jpeg";
  const out: OutFile[] = [];
  const pad = String(doc.numPages).length;
  for (let i = 0; i < doc.numPages; i++) {
    const c = await renderPage(doc, i, { scale });
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new ToolError("generic"))), type, 0.92));
    out.push({ name: `${base}_${String(i + 1).padStart(pad, "0")}.${o.format}`, blob });
    c.width = c.height = 0;
    onProgress?.((i + 1) / doc.numPages);
  }
  await closeDoc(doc);
  return out;
}
