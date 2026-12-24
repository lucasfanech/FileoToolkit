import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { T } from "../../lib/i18n";
import { Icon } from "../ui";

/** Une page de PDF affichée en grand, avec navigation. Les éléments posés dessus se placent en pourcentage. */
export function PageStage({ file, t, page, onPage, children, onReady, ...drag }: {
  file: File; t: T; page: number; onPage: (p: number) => void; children?: ComponentChildren; /** Appelé quand la page est affichée, avec sa largeur en points. */ onReady?: (el: HTMLDivElement, widthPt: number) => void;
  onPointerDown?: (e: PointerEvent) => void; onPointerMove?: (e: PointerEvent) => void; onPointerUp?: (e: PointerEvent) => void; cursor?: string;
}) {
  const [doc, setDoc] = useState<any>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const widthPt = useRef(595);
  useEffect(() => {
    let alive = true, opened: any = null;
    setDoc(null); setError(null); setUrl(null);
    (async () => {
      const R = await import("../../engines/pdfrender");
      opened = await R.openPdf(await file.arrayBuffer());
      alive ? setDoc(opened) : opened.loadingTask.destroy();
    })().catch((e) => alive && setError(e?.code ?? "unprocessable_file"));
    return () => { alive = false; opened?.loadingTask.destroy().catch(() => {}); };
  }, [file]);
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    setUrl(null);
    (async () => {
      const R = await import("../../engines/pdfrender");
      const c = await R.renderPage(doc, page, { width: 1100 });
      const width = (await doc.getPage(page + 1)).getViewport({ scale: 1 }).width;
      if (alive) { widthPt.current = width; setUrl(c.toDataURL("image/jpeg", 0.85)); }
    })().catch(() => alive && setError("unprocessable_file"));
    return () => { alive = false; };
  }, [doc, page]);
  useEffect(() => { if (url && box.current) onReady?.(box.current, widthPt.current); }, [url]);

  if (error) return <p role="alert" class="rounded-2xl bg-danger-bg text-danger-ink p-3 text-body-md">{t(`errors.${error}`)}</p>;
  const count = doc?.numPages ?? 0;
  return (
    <div class="space-y-3">
      {count > 1 && (
        <div class="flex items-center justify-center gap-2">
          <button type="button" class="rounded-full p-2 hover:bg-surface-low disabled:opacity-40" disabled={page === 0} onClick={() => onPage(page - 1)} aria-label="←"><Icon name="arrow_back" class="flip-rtl" /></button>
          <span class="text-label-md text-muted tabular-nums" data-testid="page-count">{page + 1} / {count}</span>
          <button type="button" class="rounded-full p-2 hover:bg-surface-low disabled:opacity-40" disabled={page >= count - 1} onClick={() => onPage(page + 1)} aria-label="→"><Icon name="arrow_forward" class="flip-rtl" /></button>
        </div>
      )}
      <div ref={box} dir="ltr" data-testid="stage" class="relative mx-auto max-w-2xl select-none overflow-hidden rounded-xl border border-outline bg-white [container-type:inline-size]"
        style={{ touchAction: drag.onPointerDown ? "none" : undefined, cursor: drag.cursor }}
        onPointerDown={drag.onPointerDown} onPointerMove={drag.onPointerMove} onPointerUp={drag.onPointerUp} onPointerCancel={drag.onPointerUp}>
        {url ? <img src={url} alt={t("common.page", { n: page + 1 })} class="block w-full" draggable={false} /> : <div class="aspect-[3/4] animate-pulse bg-surface-low" />}
        {url && children}
      </div>
    </div>
  );
}

/** Position du pointeur en fraction de l'élément, bornée à ses bords. */
export function at(e: PointerEvent | MouseEvent, el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  const c = (v: number) => Math.min(1, Math.max(0, v));
  return { x: c((e.clientX - r.left) / r.width), y: c((e.clientY - r.top) / r.height) };
}

/** Image choisie par l'utilisateur, ramenée à un PNG de taille raisonnable. */
export async function pickPng(f: File, max = 1600): Promise<{ png: Uint8Array; url: string; aspect: number }> {
  const [{ decode, resizeRaster, encode }, { sniff }] = await Promise.all([import("../../engines/image"), import("../../engines/sniff")]);
  let r = await decode(f, await sniff(f));
  const k = Math.min(1, max / Math.max(r.width, r.height));
  if (k < 1) r = resizeRaster(r, r.width * k, r.height * k);
  const blob = await encode(r, "png");
  const url = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(blob); });
  return { png: new Uint8Array(await blob.arrayBuffer()), url, aspect: r.width / r.height };
}
