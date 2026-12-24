/** Aiguillage outil → moteur local du navigateur. Chaque moteur n'est chargé qu'au premier usage. */
import type { LangCode } from "../lib/i18n";
import type { Sniffed } from "./sniff";
import { baseName } from "./sniff";
import { ToolError, type OutFile, type Opts, type Progress } from "./types";

export interface RunInput {
  files: File[];
  kinds: (Sniffed | null)[];
  options: Opts;
  /** Données propres à certains outils (ordre des pages, sélection, signature). */
  extra?: Record<string, any>;
  labels?: Record<string, string>;
  /** Langue de l'interface, pour l'OCR. */
  lang?: LangCode;
}

const pdf = (b: Uint8Array, name: string): OutFile => ({ name, blob: new Blob([b as BlobPart], { type: "application/pdf" }) });

export async function runLocal(toolId: string, inp: RunInput, onProgress?: Progress): Promise<OutFile[]> {
  const { files, kinds, options: o } = inp;
  const first = files[0];
  const base = first ? baseName(first.name) : "fileo";
  const buf = async () => first.arrayBuffer();
  switch (toolId) {
    case "pdf.merge": {
      const P = await import("./pdf");
      return [pdf(await P.merge(await Promise.all(files.map((f) => f.arrayBuffer())), onProgress), `${base}_merged.pdf`)];
    }
    case "pdf.split": {
      const P = await import("./pdf");
      return P.split(await buf(), base, { mode: String(o.mode), ranges: String(o.ranges), every: Number(o.every), sizeMb: Number(o.sizeMb) }, onProgress);
    }
    case "pdf.pages": {
      const P = await import("./pdf");
      const sel: number[] = inp.extra?.pages ?? [];
      if (!sel.length) throw new ToolError("invalidRanges");
      return [pdf(await P.keepPages(await buf(), sel, o.action === "delete" ? "delete" : "extract"), `${base}_${o.action === "delete" ? "edited" : "extract"}.pdf`)];
    }
    case "pdf.organize": {
      const P = await import("./pdf");
      return [pdf(await P.organize(await buf(), inp.extra?.order ?? []), `${base}_organized.pdf`)];
    }
    case "pdf.compress": {
      const P = await import("./pdf");
      const bytes = await buf();
      const order = ["low", "recommended", "extreme"] as const;
      let i = Math.max(0, order.indexOf(String(o.level) as (typeof order)[number]));
      let out = await P.compress(bytes, order[i], onProgress);
      // « Cibler moins de 2 Mo » : on monte d'un niveau tant que c'est trop gros.
      while (inp.extra?.target2mb && out.length > 2 * 1024 * 1024 && i < order.length - 1) out = await P.compress(bytes, order[++i], onProgress);
      // Jamais plus gros que l'original.
      const best = out.length < bytes.byteLength ? out : new Uint8Array(bytes);
      return [pdf(best, `${base}_compressed.pdf`)];
    }
    case "pdf.to-images": {
      const R = await import("./pdfrender");
      return R.toImages(await buf(), base, { format: String(o.format), dpi: String(o.dpi) }, onProgress);
    }
    case "pdf.from-images": {
      const [I, P] = await Promise.all([import("./image"), import("./pdf")]);
      const imgs = [];
      for (let i = 0; i < files.length; i++) {
        imgs.push(await I.rasterToPdfInput(files[i], kinds[i]));
        onProgress?.(((i + 1) / files.length) * 0.7);
      }
      return [pdf(await P.fromImages(imgs, { pageSize: String(o.pageSize), orientation: String(o.orientation), margin: String(o.margin) }), `${base}.pdf`)];
    }
    case "pdf.protect": {
      const Q = await import("./qpdf");
      const pw = String(o.password ?? "");
      if (!pw) throw new ToolError("noPassword");
      return [pdf(await Q.protect(new Uint8Array(await buf()), pw), `${base}_protected.pdf`)];
    }
    case "pdf.unlock": {
      const Q = await import("./qpdf");
      return [pdf(await Q.unlock(new Uint8Array(await buf()), String(o.password ?? "")), `${base}_unlocked.pdf`)];
    }
    case "pdf.watermark": {
      const P = await import("./pdf");
      if (o.kind === "image") {
        const logo = inp.extra?.logo as { png: Uint8Array; aspect: number } | undefined;
        if (!logo) throw new ToolError("no_image");
        const T = await import("./pdftools");
        return [pdf(await T.watermarkImage(await buf(), logo.png, logo.aspect, { opacity: Number(o.opacity), position: String(o.position), scale: Number(o.scale) }), `${base}_watermark.pdf`)];
      }
      return [pdf(await P.watermark(await buf(), { text: String(o.text), opacity: Number(o.opacity), position: String(o.position), size: Number(o.size) }), `${base}_watermark.pdf`)];
    }
    case "pdf.page-numbers": {
      const P = await import("./pdf");
      return [pdf(await P.pageNumbers(await buf(), { position: String(o.position), style: String(o.style), start: Number(o.start) }, inp.labels?.page ?? "Page {n}"), `${base}_numbered.pdf`)];
    }
    case "pdf.sign": {
      const T = await import("./pdftools");
      const s = inp.extra?.signature;
      if (!s?.png && !s?.initials) throw new ToolError("noSignature");
      return [pdf(await T.sign(await buf(), s.png, s.place, s.date, s.initials), `${base}_signed.pdf`)];
    }
    case "pdf.to-text": {
      const A = await import("./ai");
      const out: OutFile[] = [];
      for (let i = 0; i < files.length; i++) {
        const { text } = await A.extractText(files[i], kinds[i], Infinity, (r) => onProgress?.((i + r) / files.length));
        out.push(A.textFile(`${baseName(files[i].name)}.txt`, text));
      }
      return out;
    }
    case "pdf.flatten": {
      const Q = await import("./qpdf");
      const out: OutFile[] = [];
      for (let i = 0; i < files.length; i++) {
        out.push(pdf(await Q.flatten(new Uint8Array(await files[i].arrayBuffer())), `${baseName(files[i].name)}_flat.pdf`));
        onProgress?.((i + 1) / files.length);
      }
      return out;
    }
    case "pdf.metadata": {
      const T = await import("./pdftools");
      const meta = { title: String(o.title ?? ""), author: String(o.author ?? ""), subject: String(o.subject ?? ""), keywords: String(o.keywords ?? "") };
      return [pdf(await T.writeMeta(await buf(), o.action === "erase" ? "erase" : "edit", meta), `${base}_${o.action === "erase" ? "clean" : "edited"}.pdf`)];
    }
    case "pdf.fill-form": {
      const T = await import("./pdftools");
      return [pdf(await T.fillForm(await buf(), inp.extra?.form ?? {}, !!o.flatten), `${base}_filled.pdf`)];
    }
    case "pdf.annotate": {
      const T = await import("./pdftools");
      return [pdf(await T.annotate(await buf(), inp.extra?.marks ?? []), `${base}_annotated.pdf`)];
    }
    case "pdf.ocr": {
      const T = await import("./pdftools");
      const r = await T.ocrPdf(await buf(), inp.lang ?? "en", true, onProgress);
      return [pdf(r.pdf!, `${base}_ocr.pdf`)];
    }
    case "image.redact": {
      const I = await import("./image");
      const zones = inp.extra?.zones ?? [];
      if (!zones.length) throw new ToolError("no_zone");
      const { blob, ext } = await I.redact(first, kinds[0], zones, { effect: String(o.effect), strength: Number(o.strength) });
      return [{ name: `${base}_hidden.${ext}`, blob }];
    }
    case "image.combine": {
      const I = await import("./image");
      const blob = await I.combine(files.map((file, i) => ({ file, kind: kinds[i] })),
        { layout: String(o.layout), columns: Number(o.columns), gap: Number(o.gap), background: String(o.background), to: String(o.to) },
        [inp.labels?.before ?? "Before", inp.labels?.after ?? "After"], onProgress);
      return [{ name: `${base}_combined.${o.to === "png" ? "png" : "jpg"}`, blob }];
    }
    case "video.merge": {
      const M = await import("./media");
      return [{ name: `${base}_merged.mp4`, blob: await M.mergeVideos(files, onProgress) }];
    }
    case "audio.merge": {
      const M = await import("./media");
      const { blob, ext } = await M.mergeAudio(files, String(o.to), onProgress);
      return [{ name: `${base}_merged.${ext}`, blob }];
    }
    case "image.convert": {
      const I = await import("./image");
      if (o.to === "pdf") {
        const P = await import("./pdf");
        const imgs = [];
        for (let i = 0; i < files.length; i++) imgs.push(await I.rasterToPdfInput(files[i], kinds[i]));
        return [pdf(await P.fromImages(imgs, { pageSize: "fit", orientation: "auto", margin: "none" }), `${base}.pdf`)];
      }
      return I.convertImages(files.map((f, i) => ({ file: f, name: f.name, kind: kinds[i] })), { to: String(o.to), quality: Number(o.quality), stripExif: Boolean(o.stripExif) }, onProgress);
    }
    case "image.compress": case "image.resize": case "image.crop-rotate": case "image.strip-exif": case "image.form-photo": {
      const I = await import("./image");
      const out: OutFile[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i], k = kinds[i], b = baseName(f.name);
        let blob: Blob, ext: string;
        if (toolId === "image.compress") ({ blob, ext } = await I.compressImage(f, k, { mode: String(o.mode), quality: Number(o.quality), targetKb: Number(o.targetKb) }));
        else if (toolId === "image.strip-exif") ({ blob, ext } = await I.stripMetadata(f, k));
        else if (toolId === "image.form-photo") { blob = await I.formPhoto(f, k, { preset: String(o.preset), width: Number(o.width), height: Number(o.height), maxKb: Number(o.maxKb) }); ext = "jpg"; }
        else {
          blob = toolId === "image.resize"
            ? await I.resizeImage(f, k, { mode: String(o.mode), width: Number(o.width), height: Number(o.height), percent: Number(o.percent), preset: String(o.preset) })
            : await I.cropRotate(f, k, { ratio: String(o.ratio), rotate: String(o.rotate), flip: String(o.flip) });
          ext = I.sameFormat(k);
        }
        const suffix = { "image.compress": "compressed", "image.resize": "resized", "image.crop-rotate": "edited", "image.strip-exif": "clean", "image.form-photo": "form" }[toolId];
        out.push({ name: `${b}_${suffix}.${ext}`, blob });
        onProgress?.((i + 1) / files.length, `${i + 1}/${files.length}`);
      }
      return out;
    }
    case "video.compress": case "video.convert": case "video.trim": case "video.extract-audio": case "video.to-gif": case "video.mute":
    case "video.rotate": case "video.speed": case "video.crop": case "audio.normalize": case "audio.speed":
    case "audio.convert": case "audio.compress": case "audio.trim": {
      const M = await import("./media");
      return M.runMedia(toolId, files, o, onProgress);
    }
    case "archive.zip": {
      const A = await import("./archive");
      const bytes = await A.createZip(files, String(o.level), String(o.password ?? ""), onProgress);
      return [{ name: files.length === 1 ? `${base}.zip` : "fileo.zip", blob: new Blob([bytes as BlobPart], { type: "application/zip" }) }];
    }
    case "archive.extract": {
      const A = await import("./archive");
      return A.extract(first, String(o.password ?? ""), onProgress);
    }
  }
  throw new ToolError("unsupported");
}

/** Outils qui produisent une fiche d'informations plutôt qu'un fichier. */
export const INFO_TOOLS = new Set(["image.metadata", "file.info", "qr.scan"]);
