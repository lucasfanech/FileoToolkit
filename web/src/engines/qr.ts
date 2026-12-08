/** QR codes : génération stylée (qr-code-styling, MIT) et lecture (jsQR, Apache 2.0). */
import { PDFDocument } from "pdf-lib";

export type QrType = "url" | "text" | "wifi" | "vcard" | "email" | "sms" | "phone" | "geo" | "event";
const esc = (s: string) => s.replace(/([\;,:"])/g, "\\$1");
const ical = (d: string) => d.replace(/[-:]/g, "").replace(/\.\d+/, "").slice(0, 15) + (d.length > 10 ? "00" : "");

/** Contenu normalisé selon le type (formats lus par les appareils photo Android et iOS). */
export function payload(type: QrType, f: Record<string, string>): string {
  switch (type) {
    case "url": {
      const u = (f.url ?? "").trim();
      return u && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? `https://${u}` : u;
    }
    case "text": return f.text ?? "";
    case "wifi": return `WIFI:T:${f.security || "WPA"};S:${esc(f.ssid ?? "")};${f.security === "nopass" ? "" : `P:${esc(f.password ?? "")};`}${f.hidden === "true" ? "H:true;" : ""};`;
    case "vcard": return ["BEGIN:VCARD", "VERSION:3.0", `N:${f.lastName ?? ""};${f.firstName ?? ""}`, `FN:${[f.firstName, f.lastName].filter(Boolean).join(" ")}`,
      f.company ? `ORG:${f.company}` : "", f.phone ? `TEL:${f.phone}` : "", f.email ? `EMAIL:${f.email}` : "", f.website ? `URL:${f.website}` : "", "END:VCARD"].filter(Boolean).join("\n");
    case "email": return `mailto:${f.email ?? ""}?subject=${encodeURIComponent(f.subject ?? "")}&body=${encodeURIComponent(f.message ?? "")}`;
    case "sms": return `SMSTO:${f.phone ?? ""}:${f.message ?? ""}`;
    case "phone": return `tel:${(f.phone ?? "").replace(/\s/g, "")}`;
    case "geo": return `geo:${f.lat ?? 0},${f.lng ?? 0}`;
    case "event": return ["BEGIN:VEVENT", `SUMMARY:${f.title ?? ""}`, f.location ? `LOCATION:${f.location}` : "", f.start ? `DTSTART:${ical(f.start)}` : "", f.end ? `DTEND:${ical(f.end)}` : "", "END:VEVENT"].filter(Boolean).join("\n");
  }
}

export interface QrStyle { color: string; background: string; dots: "square" | "rounded" | "dots"; logo?: string; size: number }

export async function makeQr(data: string, s: QrStyle) {
  const QRCodeStyling = (await import("qr-code-styling")).default;
  return new QRCodeStyling({
    width: s.size, height: s.size, type: "canvas", data: data || " ", margin: Math.round(s.size / 25),
    qrOptions: { errorCorrectionLevel: s.logo ? "H" : "M" },
    dotsOptions: { color: s.color, type: s.dots === "dots" ? "dots" : s.dots === "rounded" ? "rounded" : "square" },
    cornersSquareOptions: { color: s.color, type: s.dots === "square" ? "square" : "extra-rounded" },
    cornersDotOptions: { color: s.color, type: s.dots === "square" ? "square" : "dot" },
    backgroundOptions: { color: s.background },
    image: s.logo,
    imageOptions: { margin: 6, imageSize: 0.3, hideBackgroundDots: true, crossOrigin: "anonymous" },
  });
}

export async function exportQr(data: string, s: QrStyle, format: "png" | "svg" | "pdf"): Promise<Blob> {
  if (format === "svg") {
    const QRCodeStyling = (await import("qr-code-styling")).default;
    const q = new QRCodeStyling({ ...(await makeQr(data, s))._options, type: "svg" } as any);
    return (await q.getRawData("svg")) as Blob;
  }
  const big = await makeQr(data, { ...s, size: 1200 });
  const png = (await big.getRawData("png")) as Blob;
  if (format === "png") return png;
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const img = await doc.embedPng(new Uint8Array(await png.arrayBuffer()));
  const w = 340;
  page.drawImage(img, { x: (595.28 - w) / 2, y: (841.89 - w) / 2, width: w, height: w });
  return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
}

/** Lit un QR code dans une image (BarcodeDetector natif si présent, sinon jsQR). */
export async function scanImage(source: ImageBitmapSource | Blob): Promise<string | null> {
  const bmp = source instanceof Blob ? await createImageBitmap(source) : await createImageBitmap(source as ImageBitmapSource);
  try {
    const BD = (globalThis as any).BarcodeDetector;
    if (BD) {
      try {
        const det = new BD({ formats: ["qr_code"] });
        const r = await det.detect(bmp);
        if (r?.[0]?.rawValue) return r[0].rawValue;
      } catch { /* repli jsQR */ }
    }
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0, w, h);
    const id = g.getImageData(0, 0, w, h);
    const jsQR = (await import("jsqr")).default;
    return jsQR(id.data, w, h, { inversionAttempts: "attemptBoth" })?.data ?? null;
  } finally {
    bmp.close();
  }
}
