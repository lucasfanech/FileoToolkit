import { useEffect, useRef, useState } from "preact/hooks";
import type { Zone } from "../../engines/image";
import type { Sniffed } from "../../engines/sniff";
import type { T } from "../../lib/i18n";
import { Icon } from "../ui";
import { at } from "./PageStage";

/** Zones à masquer, tracées sur l'image. */
export function Redact({ file, kind, t, zones, onChange, effect }: { file: File; kind: Sniffed | null; t: T; zones: Zone[]; onChange: (z: Zone[]) => void; effect: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Zone | null>(null);
  useEffect(() => {
    let alive = true, made: string | null = null;
    setUrl(null); setError(false);
    (async () => {
      const I = await import("../../engines/image");
      let r = await I.decode(file, kind);
      const k = Math.min(1, 1400 / Math.max(r.width, r.height));
      if (k < 1) r = I.resizeRaster(r, r.width * k, r.height * k);
      made = URL.createObjectURL(await I.encode(r, "jpg", 85));
      if (alive) setUrl(made);
    })().catch(() => alive && setError(true));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [file]);
  const zone = (e: PointerEvent): Zone => {
    const p = at(e, box.current!), s = from.current!;
    return { x: Math.min(p.x, s.x), y: Math.min(p.y, s.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) };
  };
  if (error) return <p role="alert" class="rounded-2xl bg-danger-bg text-danger-ink p-3 text-body-md">{t("errors.unprocessable_file")}</p>;
  const look = effect === "black" ? "bg-black" : "backdrop-blur-md bg-white/20";
  return (
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-3">
        <p class="text-label-md text-muted">{t("redact.hint")}</p>
        {zones.length > 0 && <button type="button" class="btn-ghost text-label-md shrink-0" onClick={() => onChange([])}><Icon name="delete" />{t("sign.clear")}</button>}
      </div>
      <div ref={box} dir="ltr" data-testid="stage" class="relative mx-auto w-fit max-w-full select-none overflow-hidden rounded-xl border border-outline touch-none cursor-crosshair"
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button") || !box.current) return; box.current.setPointerCapture(e.pointerId); from.current = at(e, box.current); }}
        onPointerMove={(e) => from.current && setDraft(zone(e))}
        onPointerUp={(e) => { if (!from.current) return; const z = zone(e); from.current = null; setDraft(null); if (z.w > 0.005 && z.h > 0.005) onChange([...zones, z]); }}
        onPointerCancel={() => { from.current = null; setDraft(null); }}>
        {url ? <img src={url} alt="" class="block max-h-[70vh] max-w-full" draggable={false} /> : <div class="h-72 w-72 animate-pulse bg-surface-low" />}
        {[...zones, ...(draft ? [draft] : [])].map((z, i) => (
          <div class={`absolute border-2 border-primary ${look}`} style={{ left: `${z.x * 100}%`, top: `${z.y * 100}%`, width: `${z.w * 100}%`, height: `${z.h * 100}%` }}>
            {i < zones.length && <button type="button" class="absolute end-0 top-0 rounded-bl-lg bg-primary p-0.5 text-on-primary" aria-label={t("common.remove")} onClick={() => onChange(zones.filter((_, j) => j !== i))}><Icon name="close" class="size-4" /></button>}
          </div>
        ))}
      </div>
    </div>
  );
}
