/**
 * Outils PDF ajoutés en V2, dans le navigateur : texte, métadonnées, formulaires, annotations, OCR.
 * pdf-lib écrit les pages ; pdf.js lit et affiche ; tesseract.js reconnaît le texte des scans.
 */
import {
  BlendMode, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFRawStream, PDFStream, PDFTextField,
  StandardFonts, TextAlignment, concatTransformationMatrix, degrees, drawObject, popGraphicsState, pushGraphicsState, rgb, type PDFField, type PDFImage, type PDFPage,
} from "pdf-lib";
import type { LangCode } from "../lib/i18n";
import { loadPdf } from "./pdf";
import { ToolError, type Progress } from "./types";

/* ---------- Repère de la page affichée ---------- */

/** Rectangle en fraction de la page telle qu'on la voit (rotation comprise), origine en haut à gauche. */
export interface Box { x: number; y: number; w: number; h: number }

function pageView(page: PDFPage) {
  const c = page.getCropBox();
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  const swap = rotation === 90 || rotation === 270;
  return { ...c, rotation, W: swap ? c.height : c.width, H: swap ? c.width : c.height };
}

/** Point affiché (u vers la droite, v vers le haut) → coordonnées internes de la page. */
function toUser(v: ReturnType<typeof pageView>, u: number, up: number): { x: number; y: number } {
  switch (v.rotation) {
    case 90: return { x: v.x + v.width - up, y: v.y + u };
    case 180: return { x: v.x + v.width - u, y: v.y + v.height - up };
    case 270: return { x: v.x + up, y: v.y + v.height - u };
    default: return { x: v.x + u, y: v.y + up };
  }
}

/** Image posée droite pour le lecteur, même sur une page pivotée. */
export function placeImage(page: PDFPage, img: PDFImage, box: Box, opacity = 1) {
  const v = pageView(page);
  const p = toUser(v, box.x * v.W, v.H - (box.y + box.h) * v.H);
  page.drawImage(img, { ...p, width: box.w * v.W, height: box.h * v.H, rotate: degrees(v.rotation), opacity });
}

/** Hauteur (en fraction de page) d'une image de rapport largeur/hauteur `aspect` et de largeur `w`. */
export function heightFor(page: PDFPage, w: number, aspect: number): number {
  const v = pageView(page);
  return (w * v.W) / aspect / v.H;
}

/** Les polices standard d'un PDF n'écrivent que l'alphabet latin occidental (WinAnsi). */
export const isWinAnsi = (s: string) => /^[\n\x20-\x7e\u00a0-\u00ff€‘’“”–—…•]*$/.test(s);

/** Texte rendu en image par le navigateur : toutes les écritures (arabe, hindi, chinois…) sont possibles. */
export async function textPng(text: string, o: { size: number; color: string; maxWidth?: number; bold?: boolean }): Promise<{ png: Uint8Array; width: number; height: number }> {
  const k = 4; // 288 dpi
  const font = `${o.bold ? "700 " : ""}${o.size * k}px Helvetica, Arial, "Noto Sans", sans-serif`;
  const c = document.createElement("canvas");
  let g = c.getContext("2d")!;
  g.font = font;
  const lines = text.split("\n");
  const width = Math.max(1, ...lines.map((l) => g.measureText(l).width));
  const line = o.size * k * 1.25;
  c.width = Math.ceil(width + 2 * k);
  c.height = Math.ceil(line * lines.length + o.size * k * 0.2);
  g = c.getContext("2d")!;
  g.font = font;
  g.fillStyle = o.color;
  g.textBaseline = "alphabetic";
  const rtl = /[\u0590-\u08ff]/.test(text);
  g.direction = rtl ? "rtl" : "ltr";
  g.textAlign = rtl ? "right" : "left";
  lines.forEach((l, i) => g.fillText(l, rtl ? c.width - k : k, line * i + o.size * k));
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new ToolError("generic"))), "image/png"));
  return { png: new Uint8Array(await blob.arrayBuffer()), width: c.width / k, height: c.height / k };
}

/* ---------- Annotations ---------- */

export type Mark =
  | { id: number; type: "highlight"; page: number; box: Box; color: string }
  | { id: number; type: "text"; page: number; box: Box; text: string; size: number; color: string }
  | { id: number; type: "image"; page: number; box: Box; png: Uint8Array; url: string; aspect: number; opacity: number; allPages: boolean };

const hex = (c: string) => rgb(parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255);

export async function annotate(bytes: ArrayBuffer, marks: Mark[]): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  let font: Awaited<ReturnType<typeof doc.embedFont>> | null = null;
  // Le surlignage d'abord : le texte et les tampons restent au-dessus.
  const order = [...marks].sort((a, b) => Number(b.type === "highlight") - Number(a.type === "highlight"));
  for (const m of order) {
    const page = pages[m.page];
    if (!page) continue;
    const v = pageView(page);
    if (m.type === "highlight") {
      const p = toUser(v, m.box.x * v.W, v.H - (m.box.y + m.box.h) * v.H);
      page.drawRectangle({ ...p, width: m.box.w * v.W, height: m.box.h * v.H, rotate: degrees(v.rotation), color: hex(m.color), opacity: 0.45, blendMode: BlendMode.Multiply });
    } else if (m.type === "text") {
      if (!m.text.trim()) continue;
      const top = v.H - m.box.y * v.H;
      if (isWinAnsi(m.text)) {
        font ??= await doc.embedFont(StandardFonts.Helvetica);
        m.text.split("\n").forEach((line, i) => {
          const p = toUser(v, m.box.x * v.W, top - m.size * (1 + 1.25 * i));
          page.drawText(line, { ...p, size: m.size, font: font!, color: hex(m.color), rotate: degrees(v.rotation) });
        });
      } else {
        const t = await textPng(m.text, m);
        const img = await doc.embedPng(t.png);
        placeImage(page, img, { x: m.box.x, y: m.box.y, w: t.width / v.W, h: t.height / v.H });
      }
    } else {
      const img = await doc.embedPng(m.png);
      for (const target of m.allPages ? pages : [page]) placeImage(target, img, { ...m.box, h: heightFor(target, m.box.w, m.aspect) }, m.opacity);
    }
  }
  return doc.save({ useObjectStreams: true });
}

/** Tampon encadré, dans la langue et l'écriture de l'utilisateur. */
export async function stampPng(text: string, color: string): Promise<{ png: Uint8Array; url: string; aspect: number }> {
  const c = document.createElement("canvas");
  let g = c.getContext("2d")!;
  const font = `800 96px "Plus Jakarta Sans Variable", Helvetica, Arial, sans-serif`;
  const label = text.trim().toLocaleUpperCase();
  g.font = font;
  const w = Math.ceil(g.measureText(label).width) + 120, h = 190;
  const angle = -0.06;
  c.width = Math.ceil(w * Math.cos(angle) + h * Math.abs(Math.sin(angle))) + 8;
  c.height = Math.ceil(h * Math.cos(angle) + w * Math.abs(Math.sin(angle))) + 8;
  g = c.getContext("2d")!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate(angle);
  g.strokeStyle = g.fillStyle = color;
  g.lineWidth = 12;
  g.beginPath();
  g.roundRect(-w / 2 + 6, -h / 2 + 6, w - 12, h - 12, 26);
  g.stroke();
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, 0, 6);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new ToolError("generic"))), "image/png"));
  return { png: new Uint8Array(await blob.arrayBuffer()), url: c.toDataURL(), aspect: c.width / c.height };
}

/** Logo en filigrane sur toutes les pages. */
export async function watermarkImage(bytes: ArrayBuffer, png: Uint8Array, aspect: number, o: { opacity: number; position: string; scale: number }): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const img = await doc.embedPng(png);
  for (const page of doc.getPages()) {
    let w = o.scale / 100, h = heightFor(page, w, aspect);
    if (h > 0.96) { w *= 0.96 / h; h = 0.96; }
    const y = o.position === "top" ? 0.03 : o.position === "bottom" ? 0.97 - h : (1 - h) / 2;
    placeImage(page, img, { x: (1 - w) / 2, y, w, h }, o.opacity / 100);
  }
  return doc.save({ useObjectStreams: true });
}

/* ---------- Signature et paraphe ---------- */

export interface SignPlace { page: number; x: number; y: number; w: number; aspect: number }
export interface Initials { png: Uint8Array; aspect: number; corner: "bottom-right" | "bottom-left" | "bottom-center"; skipSigned: boolean }

export async function sign(bytes: ArrayBuffer, png: Uint8Array | undefined, place: SignPlace, date?: string, initials?: Initials): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  const signed = Math.min(place.page, pages.length - 1);
  const dated = date ? await textPng(date, { size: 9, color: "#33333f" }) : undefined;
  const dateImg = dated && (await doc.embedPng(dated.png));
  if (png) {
    const page = pages[signed];
    const h = heightFor(page, place.w, place.aspect);
    placeImage(page, await doc.embedPng(png), { x: place.x, y: place.y, w: place.w, h });
    if (dated && dateImg) {
      const v = pageView(page);
      placeImage(page, dateImg, { x: place.x, y: place.y + h + 3 / v.H, w: dated.width / v.W, h: dated.height / v.H });
    }
  }
  if (initials) {
    const img = await doc.embedPng(initials.png);
    pages.forEach((page, i) => {
      if (initials.skipSigned && png && i === signed) return;
      const v = pageView(page);
      // Hauteur d'un paraphe manuscrit : environ 9 mm, sans dépasser 18 % de la largeur.
      const w = Math.min(0.18, (26 * initials.aspect) / v.W), h = heightFor(page, w, initials.aspect);
      const mx = 24 / v.W, my = 20 / v.H;
      const x = initials.corner === "bottom-left" ? mx : initials.corner === "bottom-center" ? (1 - w) / 2 : 1 - mx - w;
      placeImage(page, img, { x, y: 1 - my - h, w, h });
      // Sans signature, la date accompagne le paraphe, juste au-dessus.
      if (!png && dated && dateImg) {
        const dw = dated.width / v.W, dh = dated.height / v.H;
        const dx = initials.corner === "bottom-left" ? mx : initials.corner === "bottom-center" ? (1 - dw) / 2 : 1 - mx - dw;
        placeImage(page, dateImg, { x: dx, y: 1 - my - h - dh - 3 / v.H, w: dw, h: dh });
      }
    });
  }
  return doc.save({ useObjectStreams: true });
}

/* ---------- Métadonnées ---------- */

export interface PdfMeta { title: string; author: string; subject: string; keywords: string; creator: string; producer: string; created?: Date; modified?: Date }

export async function readMeta(bytes: ArrayBuffer): Promise<PdfMeta> {
  const d = await loadPdf(bytes);
  const s = (f: () => string | undefined) => { try { return f() ?? ""; } catch { return ""; } };
  const t = (f: () => Date | undefined) => { try { const v = f(); return v && !Number.isNaN(v.getTime()) ? v : undefined; } catch { return undefined; } };
  return {
    title: s(() => d.getTitle()), author: s(() => d.getAuthor()), subject: s(() => d.getSubject()), keywords: s(() => d.getKeywords()),
    creator: s(() => d.getCreator()), producer: s(() => d.getProducer()), created: t(() => d.getCreationDate()), modified: t(() => d.getModificationDate()),
  };
}

/**
 * Réécrit les métadonnées, ou les efface toutes. Le paquet XMP (qui répète titre, auteur et logiciel) est retiré
 * dans les deux cas ; qpdf réécrit ensuite le fichier pour qu'aucune ancienne version n'y reste.
 */
export async function writeMeta(bytes: ArrayBuffer, action: "edit" | "erase", m: { title: string; author: string; subject: string; keywords: string }): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const { context } = doc;
  const METADATA = PDFName.of("Metadata"), PIECE = PDFName.of("PieceInfo"), MODIFIED = PDFName.of("LastModified");
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : null;
    if (!dict) continue;
    if (obj instanceof PDFRawStream && dict.get(PDFName.of("Type")) === METADATA) { context.delete(ref); continue; }
    dict.delete(METADATA);
    if (action === "erase") { dict.delete(PIECE); dict.delete(MODIFIED); }
  }
  if (action === "erase") context.trailerInfo.Info = undefined;
  else {
    doc.setTitle(m.title); doc.setAuthor(m.author); doc.setSubject(m.subject); doc.setKeywords(m.keywords ? [m.keywords] : []);
    doc.setModificationDate(new Date());
  }
  const { rewrite } = await import("./qpdf");
  return rewrite(await doc.save({ useObjectStreams: true }));
}

/* ---------- Formulaires ---------- */

export type FormValue = string | boolean;
export interface FormWidget { page: number; box: Box; /** Valeur portée par ce bouton radio. */ choice?: string }
export interface FormFieldInfo {
  name: string; kind: "text" | "multiline" | "check" | "radio" | "select"; value: FormValue; options?: string[]; maxLength?: number; readOnly: boolean; widgets: FormWidget[];
}

export async function readForm(bytes: ArrayBuffer): Promise<FormFieldInfo[]> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  const out: FormFieldInfo[] = [];
  for (const f of doc.getForm().getFields()) {
    const info = describe(f);
    if (!info) continue;
    const widgets: FormWidget[] = f.acroField.getWidgets().flatMap((w, i) => {
      // /P est facultatif : à défaut, on cherche la page qui liste cette annotation.
      const ref = w.P();
      let page = pages.findIndex((p) => p.ref === ref);
      if (page < 0) {
        const own = doc.context.getObjectRef(w.dict);
        page = pages.findIndex((p) => { const a = p.node.Annots(); return !!a && !!own && a.asArray().includes(own); });
      }
      if (page < 0) return [];
      const r = w.getRectangle(), v = pageView(pages[page]);
      const corners = [[r.x, r.y], [r.x + r.width, r.y + r.height]].map(([x, y]) => fromUser(v, x, y));
      const u0 = Math.min(corners[0].u, corners[1].u), u1 = Math.max(corners[0].u, corners[1].u);
      const t0 = Math.min(corners[0].t, corners[1].t), t1 = Math.max(corners[0].t, corners[1].t);
      return [{ page, box: { x: u0 / v.W, y: t0 / v.H, w: (u1 - u0) / v.W, h: (t1 - t0) / v.H }, choice: info.kind === "radio" ? info.options?.[i] : undefined }];
    });
    if (widgets.length) out.push({ ...info, name: f.getName(), readOnly: f.isReadOnly(), widgets });
  }
  return out;
}

/** Inverse de toUser, avec la distance au bord haut. */
function fromUser(v: ReturnType<typeof pageView>, x: number, y: number): { u: number; t: number } {
  const a = x - v.x, b = y - v.y;
  switch (v.rotation) {
    case 90: return { u: b, t: v.H - (v.width - a) };
    case 180: return { u: v.width - a, t: v.H - (v.height - b) };
    case 270: return { u: v.height - b, t: v.H - a };
    default: return { u: a, t: v.H - b };
  }
}

function describe(f: PDFField): Pick<FormFieldInfo, "kind" | "value" | "options" | "maxLength"> | null {
  if (f instanceof PDFTextField) {
    let value = "";
    try { value = f.getText() ?? ""; } catch { /* texte enrichi : on repart d'un champ vide */ }
    return { kind: f.isMultiline() ? "multiline" : "text", value, maxLength: f.getMaxLength() };
  }
  if (f instanceof PDFCheckBox) return { kind: "check", value: f.isChecked() };
  if (f instanceof PDFRadioGroup) return { kind: "radio", value: f.getSelected() ?? "", options: f.getOptions() };
  if (f instanceof PDFDropdown || f instanceof PDFOptionList) return { kind: "select", value: f.getSelected()[0] ?? "", options: f.getOptions() };
  return null;
}

export async function fillForm(bytes: ArrayBuffer, values: Record<string, FormValue>, flatten: boolean): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const f of form.getFields()) {
    const name = f.getName();
    if (!(name in values) || f.isReadOnly()) continue;
    const v = values[name];
    if (f instanceof PDFTextField) {
      const text = String(v);
      if (f.isRichFormatted()) f.disableRichFormatting();
      f.setText(text || undefined);
      if (isWinAnsi(text)) f.updateAppearances(font);
      else await imageAppearance(doc, f, text);
    } else if (f instanceof PDFCheckBox) v ? f.check() : f.uncheck();
    else if (f instanceof PDFRadioGroup) { if (v) f.select(String(v)); else if (f.isOffToggleable()) f.clear(); }
    else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
      if (v) f.select(String(v)); else f.clear();
      if (isWinAnsi(String(v))) f.updateAppearances(font);
      else await imageAppearance(doc, f, String(v));
    }
  }
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  if (!flatten) return out;
  const { flatten: flat } = await import("./qpdf");
  return flat(out);
}

/** Apparence d'un champ dont le texte sort de l'alphabet latin : image du texte, la vraie valeur restant dans le champ. */
async function imageAppearance(doc: PDFDocument, f: PDFTextField | PDFDropdown | PDFOptionList, text: string) {
  for (const w of f.acroField.getWidgets()) {
    const { width, height } = w.getRectangle();
    const multi = f instanceof PDFTextField && f.isMultiline();
    let size = multi ? 11 : Math.min(14, Math.max(6, height * 0.6));
    let t = await textPng(text, { size, color: "#000000" });
    if (t.width > width - 4) { size = Math.max(4, (size * (width - 4)) / t.width); t = await textPng(text, { size, color: "#000000" }); }
    const img = await doc.embedPng(t.png);
    await img.embed();
    const right = /[\u0590-\u08ff]/.test(text) || (f instanceof PDFTextField && f.getAlignment() === TextAlignment.Right);
    const x = right ? width - 2 - t.width : 2, y = multi ? height - 2 - t.height : (height - t.height) / 2;
    const { context } = doc;
    const stream = context.formXObject(
      [pushGraphicsState(), concatTransformationMatrix(t.width, 0, 0, t.height, x, y), drawObject("Im"), popGraphicsState()],
      { BBox: context.obj([0, 0, width, height]), Resources: context.obj({ XObject: { Im: img.ref } }) },
    );
    w.setNormalAppearance(context.register(stream));
  }
}
/* ---------- OCR d'un PDF scanné ---------- */

const MIN_TEXT = 15;

/** Pages (base 0) sans texte exploitable : celles d'un scan. */
export async function pagesWithoutText(bytes: ArrayBuffer): Promise<{ scanned: number[]; total: number }> {
  const { openPdf } = await import("./pdfrender");
  const doc = await openPdf(bytes);
  const scanned: number[] = [];
  const total = doc.numPages;
  for (let i = 1; i <= total; i++) {
    const page = await doc.getPage(i);
    const c = await page.getTextContent();
    const n = (c.items as { str?: string }[]).reduce((a, it) => a + (it.str ?? "").replace(/\s/g, "").length, 0);
    if (n < MIN_TEXT) scanned.push(i - 1);
    page.cleanup();
  }
  await doc.loadingTask.destroy().catch(() => {});
  return { scanned, total };
}

/**
 * Reconnaît le texte des pages scannées. `layer` : PDF avec une couche de texte invisible posée sur le scan,
 * qui reste identique à l'œil. Sinon, seulement le texte.
 */
export async function ocrPdf(bytes: ArrayBuffer, lang: LangCode, layer: boolean, onProgress?: Progress): Promise<{ pdf?: Uint8Array; text: string }> {
  const [{ createWorker }, { ocrLangs, tidy }, R] = await Promise.all([import("tesseract.js"), import("./ai"), import("./pdfrender")]);
  const { scanned } = await pagesWithoutText(bytes);
  if (!scanned.length) throw new ToolError("already_text");
  const out = layer ? await loadPdf(bytes) : null;
  const src = await R.openPdf(bytes);
  onProgress?.(0, "engine");
  let done = 0;
  const worker = await createWorker(ocrLangs(lang), 1, {
    logger: (m: { status: string; progress: number }) => { if (m.status === "recognizing text") onProgress?.((done + m.progress) / scanned.length, `${done + 1}/${scanned.length}`); },
  });
  const texts: string[] = [];
  try {
    for (const i of scanned) {
      const base = (await src.getPage(i + 1)).getViewport({ scale: 1 });
      // 200 dpi, sans dépasser 3000 px : au-delà, l'OCR ralentit sans lire mieux.
      const canvas = await R.renderPage(src, i, { scale: Math.min(200 / 72, 3000 / Math.max(base.width, base.height)) });
      const { data } = await worker.recognize(canvas, { pdfTextOnly: true } as never, { text: true, pdf: layer } as never);
      canvas.width = canvas.height = 0;
      const text = tidy(data.text);
      texts.push(text);
      if (out && text && data.pdf) {
        const [page] = await out.embedPdf(new Uint8Array(data.pdf));
        const target = out.getPage(i), v = pageView(target);
        const p = toUser(v, 0, 0);
        target.drawPage(page, { ...p, width: v.W, height: v.H, rotate: degrees(v.rotation) });
      }
      onProgress?.(++done / scanned.length, `${done}/${scanned.length}`);
    }
  } finally {
    await worker.terminate().catch(() => {});
    await src.loadingTask.destroy().catch(() => {});
  }
  if (!texts.some(Boolean)) throw new ToolError("ocr_empty");
  return { pdf: out ? await out.save({ useObjectStreams: true }) : undefined, text: texts.filter(Boolean).join("\n\n") };
}
