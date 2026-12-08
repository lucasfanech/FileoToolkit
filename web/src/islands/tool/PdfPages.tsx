import { useEffect, useRef, useState } from "preact/hooks";
import type { T } from "../../lib/i18n";
import { Icon } from "../ui";

/** Vignettes des pages d'un PDF, rendues progressivement. */
export function usePdfThumbs(file: File | undefined, width = 150) {
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    setThumbs([]); setError(null);
    (async () => {
      try {
        const R = await import("../../engines/pdfrender");
        const buf = await file.arrayBuffer();
        const n = await R.pageCount(buf);
        if (!alive) return;
        setCount(n);
        const acc: string[] = [];
        await R.thumbnails(buf, width, (i, url) => { acc[i] = url; if (alive) setThumbs([...acc]); });
      } catch (e: any) {
        if (alive) setError(e?.code ?? "unprocessable_file");
      }
    })();
    return () => { alive = false; };
  }, [file]);
  return { thumbs, count, error };
}

/** Sélection visuelle de pages (extraire ou supprimer). */
export function PageSelect({ file, t, selected, onChange }: { file: File; t: T; selected: number[]; onChange: (s: number[]) => void }) {
  const { thumbs, count } = usePdfThumbs(file);
  const toggle = (i: number) => onChange(selected.includes(i) ? selected.filter((x) => x !== i) : [...selected, i].sort((a, b) => a - b));
  return (
    <div>
      <div class="flex items-center justify-between mb-2">
        <p class="text-label-md text-muted">{t("tool.selectPages")} · {t("tool.selectedPages", { n: selected.length })}</p>
        <div class="flex gap-1">
          <button type="button" class="btn-ghost text-label-md" onClick={() => onChange(Array.from({ length: count }, (_, i) => i))}><Icon name="select_all" />{count}</button>
          <button type="button" class="btn-ghost text-label-md" onClick={() => onChange([])} aria-label="0"><Icon name="deselect" /></button>
        </div>
      </div>
      <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
        {Array.from({ length: count }, (_, i) => {
          const on = selected.includes(i);
          return (
            <button type="button" aria-pressed={on} onClick={() => toggle(i)} class={`relative rounded-2xl border-2 p-1.5 bg-surface transition-colors ${on ? "border-primary" : "border-outline hover:border-primary/50"}`}>
              {thumbs[i] ? <img src={thumbs[i]} alt={t("common.page", { n: i + 1 })} class="w-full rounded-lg aspect-[3/4] object-contain bg-white" /> : <div class="w-full aspect-[3/4] rounded-lg bg-surface-low animate-pulse" />}
              <span class="mt-1 block text-label-sm text-muted">{i + 1}</span>
              {on && <span class="absolute top-2 end-2 rounded-full bg-primary text-on-primary p-0.5"><Icon name="check" class="size-4" /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface PageOrder { index: number; rotate: number }

/** Réorganiser (glisser ou flèches) et pivoter les pages. */
export function Organize({ file, t, order, onChange }: { file: File; t: T; order: PageOrder[]; onChange: (o: PageOrder[]) => void }) {
  const { thumbs, count } = usePdfThumbs(file);
  const drag = useRef<number | null>(null);
  useEffect(() => {
    if (count && order.length !== count) onChange(Array.from({ length: count }, (_, i) => ({ index: i, rotate: 0 })));
  }, [count]);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };
  const rotate = (pos: number, d: number) => onChange(order.map((o, i) => (i === pos ? { ...o, rotate: (o.rotate + d + 360) % 360 } : o)));
  return (
    <div>
      <p class="text-label-md text-muted mb-2">{t("tool.dragToReorder")}</p>
      <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
        {order.map((o, pos) => (
          <div draggable class="rounded-2xl border border-outline bg-surface p-1.5 cursor-grab active:cursor-grabbing"
            onDragStart={() => (drag.current = pos)} onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); if (drag.current !== null) move(drag.current, pos); drag.current = null; }}>
            <div class="aspect-[3/4] flex items-center justify-center overflow-hidden rounded-lg bg-white">
              {thumbs[o.index] ? <img src={thumbs[o.index]} alt={t("common.page", { n: o.index + 1 })} class="max-w-full max-h-full transition-transform" style={{ transform: `rotate(${o.rotate}deg)` }} /> : <div class="size-full bg-surface-low animate-pulse" />}
            </div>
            <div class="mt-1 flex items-center justify-between">
              <button type="button" class="rounded-full p-1 hover:bg-surface-low" onClick={() => rotate(pos, -90)} aria-label={t("tool.rotateLeft")}><Icon name="rotate_left" class="size-4" /></button>
              <span class="text-label-sm text-muted">{o.index + 1}</span>
              <button type="button" class="rounded-full p-1 hover:bg-surface-low" onClick={() => rotate(pos, 90)} aria-label={t("tool.rotateRight")}><Icon name="rotate_right" class="size-4" /></button>
            </div>
            <div class="flex justify-between sm:hidden">
              <button type="button" class="p-1" onClick={() => move(pos, pos - 1)} aria-label="←"><Icon name="arrow_back" class="size-4 flip-rtl" /></button>
              <button type="button" class="p-1" onClick={() => move(pos, pos + 1)} aria-label="→"><Icon name="arrow_forward" class="size-4 flip-rtl" /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
