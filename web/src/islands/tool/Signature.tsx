import { useEffect, useRef, useState } from "preact/hooks";
import type { T } from "../../lib/i18n";
import { Icon, Segmented } from "../ui";
import { usePdfThumbs } from "./PdfPages";

export interface SignatureValue { png?: Uint8Array; aspect: number; place: { page: number; x: number; y: number; w: number; aspect: number }; date?: string }

/** Signature dessinée, tapée ou importée, puis placée d'un clic sur la page. */
export function Signature({ file, t, lang, value, onChange }: { file: File; t: T; lang: string; value: SignatureValue | undefined; onChange: (v: SignatureValue) => void }) {
  const [mode, setMode] = useState<"draw" | "type" | "import">("draw");
  const [typed, setTyped] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [withDate, setWithDate] = useState(false);
  const [page, setPage] = useState(0);
  const [place, setPlace] = useState({ x: 0.55, y: 0.78, w: 0.3 });
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const { thumbs, count } = usePdfThumbs(file, 420);

  const emit = async (c: HTMLCanvasElement | null, p = place, pg = page, d = withDate) => {
    let png = value?.png, aspect = value?.aspect ?? 3;
    if (c) {
      const trimmed = trim(c);
      if (!trimmed) return;
      png = new Uint8Array(await (await new Promise<Blob>((r) => trimmed.toBlob((b) => r(b!), "image/png"))).arrayBuffer());
      aspect = trimmed.width / trimmed.height;
      setPreview(trimmed.toDataURL());
    }
    if (!png) return;
    const date = d ? new Intl.DateTimeFormat(lang, { dateStyle: "long" }).format(new Date()) : undefined;
    onChange({ png, aspect, place: { page: pg, ...p, aspect }, date });
  };

  useEffect(() => {
    const c = canvas.current;
    if (!c || mode !== "draw") return;
    const g = c.getContext("2d")!;
    g.lineWidth = 3; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#0B2466";
    const pos = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return [((e.clientX - r.left) * c.width) / r.width, ((e.clientY - r.top) * c.height) / r.height]; };
    const down = (e: PointerEvent) => { drawing.current = true; c.setPointerCapture(e.pointerId); const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); };
    const move = (e: PointerEvent) => { if (!drawing.current) return; const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); };
    const up = () => { if (drawing.current) { drawing.current = false; emit(c); } };
    c.addEventListener("pointerdown", down); c.addEventListener("pointermove", move); c.addEventListener("pointerup", up);
    return () => { c.removeEventListener("pointerdown", down); c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", up); };
  }, [mode]);

  const renderTyped = (s: string) => {
    setTyped(s);
    const c = document.createElement("canvas");
    c.width = 900; c.height = 220;
    const g = c.getContext("2d")!;
    g.fillStyle = "#0B2466";
    g.font = "italic 600 120px 'Segoe Script','Brush Script MT','Snell Roundhand',cursive";
    g.textBaseline = "middle";
    g.fillText(s, 20, 110);
    if (s.trim()) emit(c);
  };

  const importFile = async (f: File) => {
    const bmp = await createImageBitmap(f);
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    c.getContext("2d")!.drawImage(bmp, 0, 0);
    emit(c);
  };

  const clear = () => {
    const c = canvas.current;
    c?.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    setPreview(null);
  };

  const onPageClick = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const p = { ...place, x: Math.min(1 - place.w, Math.max(0, (e.clientX - r.left) / r.width - place.w / 2)), y: Math.max(0, (e.clientY - r.top) / r.height - 0.03) };
    setPlace(p);
    emit(null, p);
  };

  return (
    <div class="space-y-4">
      <div>
        <span class="label">{t("sign.title")}</span>
        <Segmented name={t("sign.title")} value={mode} onChange={setMode} options={[{ value: "draw", label: t("sign.draw") }, { value: "type", label: t("sign.type") }, { value: "import", label: t("sign.import") }]} />
      </div>
      {mode === "draw" && (
        <div>
          <canvas ref={canvas} width={900} height={300} class="w-full h-36 rounded-2xl border border-dashed border-primary bg-white touch-none" aria-label={t("sign.draw")} />
          <button type="button" class="btn-ghost text-label-md mt-1" onClick={clear}>{t("sign.clear")}</button>
        </div>
      )}
      {mode === "type" && <input class="field text-2xl italic" placeholder={t("sign.typeHere")} value={typed} onInput={(e) => renderTyped(e.currentTarget.value)} />}
      {mode === "import" && <input type="file" accept="image/png,image/jpeg,image/webp" class="field" onChange={(e) => e.currentTarget.files?.[0] && importFile(e.currentTarget.files[0])} />}
      <label class="flex items-center gap-2 text-body-md"><input type="checkbox" class="size-5 accent-[var(--color-primary)]" checked={withDate} onChange={(e) => { setWithDate(e.currentTarget.checked); emit(null, place, page, e.currentTarget.checked); }} />{t("sign.date")}</label>
      {count > 0 && (
        <div class="space-y-2">
          <div class="flex flex-wrap items-center gap-3">
            <label class="text-label-md text-muted" for="sig-page">{t("sign.page")}</label>
            <select id="sig-page" class="field w-24" value={page} onChange={(e) => { const p = Number(e.currentTarget.value); setPage(p); emit(null, place, p); }}>
              {Array.from({ length: count }, (_, i) => <option value={i}>{i + 1}</option>)}
            </select>
            <label class="text-label-md text-muted" for="sig-size">{t("sign.size")}</label>
            <input id="sig-size" type="range" min={10} max={60} value={Math.round(place.w * 100)} class="accent-[var(--color-primary)]" onInput={(e) => { const p = { ...place, w: Number(e.currentTarget.value) / 100 }; setPlace(p); emit(null, p); }} />
          </div>
          <p class="text-label-md text-muted">{t("sign.place")}</p>
          <div class="relative mx-auto max-w-sm cursor-crosshair rounded-xl border border-outline overflow-hidden bg-white" onClick={onPageClick}>
            {thumbs[page] ? <img src={thumbs[page]} alt={t("common.page", { n: page + 1 })} class="w-full" /> : <div class="aspect-[3/4] animate-pulse bg-surface-low" />}
            {preview && <img src={preview} alt="" class="absolute pointer-events-none" style={{ left: `${place.x * 100}%`, top: `${place.y * 100}%`, width: `${place.w * 100}%` }} />}
          </div>
        </div>
      )}
      {!preview && <p class="text-label-sm text-muted flex items-center gap-1"><Icon name="draw" class="size-4" />{t("sign.title")}</p>}
    </div>
  );
}

/** Recadre la signature sur ses traits. */
function trim(c: HTMLCanvasElement): HTMLCanvasElement | null {
  const g = c.getContext("2d")!;
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const pad = 6;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + pad * 2; out.height = y1 - y0 + pad * 2;
  out.getContext("2d")!.drawImage(c, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
