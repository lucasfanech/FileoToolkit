/**
 * Préparation locale des outils IA : rien ne part du navigateur sans ce traitement.
 * - OCR : tesseract.js (WebAssembly), entièrement local, chargé au premier usage ;
 *   modèles de langue servis par jsDelivr (langue de l'interface + anglais), puis en cache.
 * - Résumé et traduction : extraction du texte (pdf.js, DOCX dézippé, TXT/MD) ; seul le texte est envoyé.
 * - Transcription : son réencodé en MP3 mono 16 kHz 32 kbit/s (ffmpeg.wasm), 10 min au plus.
 */
import type { LangCode } from "../lib/i18n";
import type { Sniffed } from "./sniff";
import { ToolError, type Progress } from "./types";

/** Plafonds alignés sur l'API (backend/api/src/lib/ai.ts). */
export const SUMMARY_MAX_CHARS = 60_000;
export const TRANSLATE_MAX_CHARS = 30_000;
export const AUDIO_MAX_SECONDS = 600;

/* ---------- OCR ---------- */

/** Codes Tesseract des 15 langues de l'interface. */
const TESS: Record<LangCode, string> = {
  en: "eng", zh: "chi_sim", hi: "hin", es: "spa", fr: "fra", ar: "ara", bn: "ben", pt: "por",
  ru: "rus", ur: "urd", id: "ind", de: "deu", ja: "jpn", tr: "tur", vi: "vie",
};

export function ocrLangs(lang: LangCode): string[] {
  const main = TESS[lang] ?? "eng";
  return main === "eng" ? ["eng"] : [main, "eng"];
}

/** Texte de chaque image, dans l'ordre. Les images HEIC passent d'abord par libheif. */
export async function ocr(files: File[], kinds: (Sniffed | null)[], lang: LangCode, onProgress?: Progress): Promise<{ name: string; text: string }[]> {
  const { createWorker } = await import("tesseract.js");
  onProgress?.(0, "engine");
  let current = 0;
  const worker = await createWorker(ocrLangs(lang), 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress?.((current + m.progress) / files.length);
    },
  });
  try {
    const out: { name: string; text: string }[] = [];
    for (let i = 0; i < files.length; i++) {
      current = i;
      const mime = kinds[i]?.mime ?? files[i].type;
      let image: Blob = files[i];
      if (mime === "image/heic" || mime === "image/heif") {
        const I = await import("./image");
        image = await I.encode(await I.decode(files[i], kinds[i]), "png");
      }
      const { data } = await worker.recognize(image);
      out.push({ name: files[i].name, text: tidy(data.text) });
      onProgress?.((i + 1) / files.length, `${i + 1}/${files.length}`);
    }
    return out;
  } finally {
    await worker.terminate().catch(() => {});
  }
}

/** Espaces en trop et lignes vides multiples. */
export function tidy(s: string): string {
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/* ---------- Extraction de texte ---------- */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? _,
  );

/** Texte d'un word/document.xml : runs <w:t>, tabulations, sauts de ligne et fins de paragraphe. */
export function docxXmlToText(xml: string): string {
  let out = "";
  const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const tag = m[0];
    if (m[1] !== undefined) out += decodeXml(m[1]);
    else if (tag.startsWith("<w:tab")) out += "\t";
    else if (tag === "</w:p>") out += "\n";
    else out += "\n";
  }
  return out;
}

async function pdfText(file: File, onProgress?: Progress, max = Infinity): Promise<string> {
  const { openPdf } = await import("./pdfrender");
  const doc = await openPdf(await file.arrayBuffer());
  const parts: string[] = [];
  let length = 0;
  for (let p = 1; p <= doc.numPages && length < max; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let s = "";
    for (const it of content.items as { str?: string; hasEOL?: boolean }[]) {
      if (typeof it.str !== "string") continue;
      s += it.str + (it.hasEOL ? "\n" : "");
    }
    parts.push(s.trim());
    length += s.length;
    page.cleanup();
    onProgress?.(p / doc.numPages);
  }
  await doc.loadingTask.destroy().catch(() => {});
  return parts.join("\n\n");
}

/**
 * Texte d'un document (PDF, DOCX, TXT, MD), coupé à `max` caractères.
 * `truncated` signale qu'une partie a été laissée de côté.
 */
export async function extractText(file: File, kind: Sniffed | null, max: number, onProgress?: Progress): Promise<{ text: string; truncated: boolean }> {
  const mime = kind?.mime ?? file.type;
  let text: string;
  if (mime === "application/pdf") {
    text = await pdfText(file, onProgress, max);
  } else if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const { unzipSync } = await import("fflate");
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => f.name === "word/document.xml" });
    } catch {
      throw new ToolError("unprocessable_file");
    }
    const xml = entries["word/document.xml"];
    if (!xml) throw new ToolError("unprocessable_file");
    text = docxXmlToText(new TextDecoder().decode(xml));
  } else {
    text = new TextDecoder().decode(await file.arrayBuffer()).replace(/^﻿/, "");
  }
  text = tidy(text.replace(/\u0000/g, ""));
  if (!text) throw new ToolError("no_text");
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

/** Comme extractText, mais lit aussi les photos et les PDF scannés (OCR local). */
export async function extractOrRead(file: File, kind: Sniffed | null, max: number, onProgress: Progress | undefined, lang: LangCode): Promise<{ text: string; truncated: boolean }> {
  let text: string;
  if (kind?.mime.startsWith("image/")) {
    text = (await ocr([file], [kind], lang, onProgress))[0].text;
    if (!text) throw new ToolError("ocr_empty");
  } else {
    try {
      return await extractText(file, kind, max, onProgress);
    } catch (e) {
      if (!(e instanceof ToolError) || e.code !== "no_text" || kind?.mime !== "application/pdf") throw e;
    }
    const { ocrPdf } = await import("./pdftools");
    text = (await ocrPdf(await file.arrayBuffer(), lang, false, onProgress)).text;
  }
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

/* ---------- Son pour la transcription ---------- */

/** Base64 d'un Blob sans le préfixe « data:…;base64, ». */
export function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(new ToolError("generic"));
    r.readAsDataURL(b);
  });
}

export async function speechAudio(file: File, onProgress?: Progress): Promise<string> {
  const M = await import("./media");
  const mp3 = await M.speechMp3(file, AUDIO_MAX_SECONDS, onProgress);
  return blobToBase64(mp3);
}

/** Sous-titres et texte prêts à enregistrer. */
export function textFile(name: string, text: string, mime = "text/plain"): { name: string; blob: Blob } {
  return { name, blob: new Blob([text.endsWith("\n") ? text : `${text}\n`], { type: mime }) };
}
