import { useEffect, useRef, useState } from "preact/hooks";
import type { Initials, SignPlace } from "../../engines/pdftools";
import type { T } from "../../lib/i18n";
import { Icon, Segmented } from "../ui";
import { usePdfThumbs } from "./PdfPages";

export interface SignatureValue { png?: Uint8Array; aspect: number; place: SignPlace; date?: string; initials?: Initials }
interface Drawn { png: Uint8Array; aspect: number; url: string }

/** Signatures gardées sur cet appareil (localStorage) : elles ne partent jamais vers un serveur. */
const STORE = "fileo.signatures";
const MAX_SAVED = 6;
function readSaved(): string[] {
  try { const v = JSON.parse(localStorage.getItem(STORE) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.startsWith("data:image/png")) : []; } catch { return []; }
}
function writeSaved(v: string[]) { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch { /* stockage plein ou refusé */ } }

async function fromUrl(url: string): Promise<Drawn> {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob);
  const aspect = bmp.width / bmp.height;
  bmp.close();
  return { png: new Uint8Array(await blob.arrayBuffer()), aspect, url };
}

/** Signature dessinée, tapée ou importée, puis placée d'un clic sur la page. Paraphe facultatif sur toutes les pages. */
export function Signature({ file, t, lang, value, onChange }: { file: File; t: T; lang: string; value: SignatureValue | undefined; onChange: (v: SignatureValue) => void }) {
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [saved, setSaved] = useState<string[]>(readSaved);
  const [withDate, setWithDate] = useState(false);
  const [page, setPage] = useState(0);
  const [place, setPlace] = useState({ x: 0.55, y: 0.78, w: 0.3 });
  const [withInitials, setWithInitials] = useState(false);
  const [initials, setInitials] = useState<Drawn | null>(null);
  const [corner, setCorner] = useState<Initials["corner"]>("bottom-right");
  const { thumbs, count } = usePdfThumbs(file, 420);

  useEffect(() => {
    const aspect = drawn?.aspect ?? 3;
    onChange({
      png: drawn?.png, aspect, place: { page, ...place, aspect },
      date: withDate ? new Intl.DateTimeFormat(lang, { dateStyle: "long" }).format(new Date()) : undefined,
      initials: withInitials && initials ? { png: initials.png, aspect: initials.aspect, corner, skipSigned: true } : undefined,
    });
  }, [drawn, page, place, withDate, withInitials, initials, corner]);

  const keep = (v: string[]) => { setSaved(v); writeSaved(v); };
  const onPageClick = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPlace({ ...place, x: Math.min(1 - place.w, Math.max(0, (e.clientX - r.left) / r.width - place.w / 2)), y: Math.max(0, (e.clientY - r.top) / r.height - 0.03) });
  };
  const savedRow = (pick: (d: Drawn) => void) => saved.length > 0 && (
    <div>
      <span class="label">{t("sign.saved")}</span>
      <div class="flex flex-wrap gap-2">
        {saved.map((url, i) => (
          <span class="relative" key={url}>
            <button type="button" class="h-14 rounded-xl border border-outline bg-white p-1.5 hover:border-primary" aria-label={`${t("sign.saved")} ${i + 1}`} data-testid="saved-signature" onClick={async () => pick(await fromUrl(url))}><img src={url} alt="" class="h-full max-w-28 object-contain" /></button>
            <button type="button" class="absolute -end-1.5 -top-1.5 rounded-full bg-surface-high p-0.5" aria-label={t("common.remove")} onClick={() => keep(saved.filter((x) => x !== url))}><Icon name="close" class="size-3.5" /></button>
          </span>
        ))}
      </div>
    </div>
  );
  const canSave = (d: Drawn | null) => d && !saved.includes(d.url) && (
    <button type="button" class="btn-ghost text-label-md" onClick={() => keep([d.url, ...saved].slice(0, MAX_SAVED))} data-testid="save-signature"><Icon name="add" />{t("sign.save")}</button>
  );

  return (
    <div class="space-y-4">
      {savedRow(setDrawn)}
      <Pad t={t} label={t("sign.title")} placeholder={t("sign.typeHere")} onDrawn={setDrawn} />
      {canSave(drawn)}
      <label class="flex items-center gap-2 text-body-md"><input type="checkbox" class="size-5 accent-[var(--color-primary)]" checked={withDate} onChange={(e) => setWithDate(e.currentTarget.checked)} />{t("sign.date")}</label>
      {count > 0 && (
        <div class="space-y-2">
          <div class="flex flex-wrap items-center gap-3">
            <label class="text-label-md text-muted" for="sig-page">{t("sign.page")}</label>
            <select id="sig-page" class="field w-24" value={page} onChange={(e) => setPage(Number(e.currentTarget.value))}>
              {Array.from({ length: count }, (_, i) => <option value={i}>{i + 1}</option>)}
            </select>
            <label class="text-label-md text-muted" for="sig-size">{t("sign.size")}</label>
            <input id="sig-size" type="range" min={10} max={60} value={Math.round(place.w * 100)} class="accent-[var(--color-primary)]" onInput={(e) => setPlace({ ...place, w: Number(e.currentTarget.value) / 100 })} />
          </div>
          <p class="text-label-md text-muted">{t("sign.place")}</p>
          <div class="relative mx-auto max-w-sm cursor-crosshair rounded-xl border border-outline overflow-hidden bg-white" dir="ltr" onClick={onPageClick}>
            {thumbs[page] ? <img src={thumbs[page]} alt={t("common.page", { n: page + 1 })} class="w-full" /> : <div class="aspect-[3/4] animate-pulse bg-surface-low" />}
            {drawn && <img src={drawn.url} alt="" class="absolute pointer-events-none" style={{ left: `${place.x * 100}%`, top: `${place.y * 100}%`, width: `${place.w * 100}%` }} />}
          </div>
        </div>
      )}
      {(count > 1 || withInitials) && (
        <div class="rounded-2xl border border-outline p-3 space-y-3">
          <label class="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" class="size-5 mt-0.5 accent-[var(--color-primary)]" checked={withInitials} onChange={(e) => setWithInitials(e.currentTarget.checked)} data-testid="initials" />
            <span><span class="block text-body-md font-semibold">{t("sign.initials")}</span><span class="block text-label-sm text-muted">{t("sign.initialsHint")}</span></span>
          </label>
          {withInitials && (
            <>
              {savedRow(setInitials)}
              <Pad t={t} label={t("sign.yourInitials")} placeholder={t("sign.yourInitials")} onDrawn={setInitials} start="type" />
              {canSave(initials)}
              <div>
                <span class="label">{t("opt.position")}</span>
                <Segmented name={t("opt.position")} value={corner} onChange={setCorner} options={(["bottom-left", "bottom-center", "bottom-right"] as const).map((v) => ({ value: v, label: t(`optv.position.${v}`) }))} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Zone de saisie : dessiner, taper ou importer. */
function Pad({ t, label, placeholder, onDrawn, start = "draw" }: { t: T; label: string; placeholder: string; onDrawn: (d: Drawn | null) => void; start?: "draw" | "type" }) {
  const [mode, setMode] = useState<"draw" | "type" | "import">(start);
  const [typed, setTyped] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  const emit = async (c: HTMLCanvasElement) => {
    const trimmed = trim(c);
    if (!trimmed) return onDrawn(null);
    const blob = await new Promise<Blob>((r) => trimmed.toBlob((b) => r(b!), "image/png"));
    onDrawn({ png: new Uint8Array(await blob.arrayBuffer()), aspect: trimmed.width / trimmed.height, url: trimmed.toDataURL() });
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
    const font = "italic 600 120px 'Segoe Script','Brush Script MT','Snell Roundhand',cursive";
    c.getContext("2d")!.font = font;
    c.width = Math.max(200, Math.ceil(c.getContext("2d")!.measureText(s).width) + 80); c.height = 260;
    const g = c.getContext("2d")!;
    g.fillStyle = "#0B2466";
    g.font = font;
    g.textBaseline = "middle";
    g.fillText(s, 40, 130);
    emit(c);
  };

  const importFile = async (f: File) => {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    emit(c);
  };

  const clear = () => {
    const c = canvas.current;
    c?.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    onDrawn(null);
  };

  return (
    <div class="space-y-3">
      <div>
        <span class="label">{label}</span>
        <Segmented name={label} value={mode} onChange={setMode} options={[{ value: "draw", label: t("sign.draw") }, { value: "type", label: t("sign.type") }, { value: "import", label: t("sign.import") }]} />
      </div>
      {mode === "draw" && (
        <div>
          <canvas ref={canvas} width={900} height={300} class="w-full h-36 rounded-2xl border border-dashed border-primary bg-white touch-none" aria-label={t("sign.draw")} />
          <button type="button" class="btn-ghost text-label-md mt-1" onClick={clear}>{t("sign.clear")}</button>
        </div>
      )}
      {mode === "type" && <input class="field text-2xl italic" placeholder={placeholder} value={typed} onInput={(e) => renderTyped(e.currentTarget.value)} />}
      {mode === "import" && <input type="file" accept="image/png,image/jpeg,image/webp" class="field" onChange={(e) => e.currentTarget.files?.[0] && importFile(e.currentTarget.files[0])} />}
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
