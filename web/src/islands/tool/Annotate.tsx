import { useRef, useState } from "preact/hooks";
import type { Mark } from "../../engines/pdftools";
import type { T } from "../../lib/i18n";
import { Icon } from "../ui";
import { PageStage, at, pickPng } from "./PageStage";

type Tool = "highlight" | "text" | "stamp" | "logo";
const COLORS = { ink: ["#111827", "#1d4ed8", "#c81e1e", "#15803d"], highlight: ["#ffe14d", "#86efac", "#93c5fd", "#f9a8d4"] };
const STAMPS = ["paid", "certified", "approved", "draft", "confidential"] as const;
let nextId = 1;

/** Annoter : surligner en glissant, poser du texte, un tampon ou un logo d'un toucher, puis déplacer. */
export function Annotate({ file, t, marks, onChange }: { file: File; t: T; marks: Mark[]; onChange: (m: Mark[]) => void }) {
  const [tool, setTool] = useState<Tool>("highlight");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [ink, setInk] = useState(COLORS.ink[0]);
  const [hi, setHi] = useState(COLORS.highlight[0]);
  const [stamp, setStamp] = useState(t("annot.stamp.paid"));
  const [logo, setLogo] = useState<{ png: Uint8Array; url: string; aspect: number } | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const [pageWidth, setPageWidth] = useState(595);
  const drag = useRef<{ id: number; x: number; y: number; draw: boolean; start: { x: number; y: number }; moved: boolean } | null>(null);
  const live = useRef(marks);
  live.current = marks;
  const set = (m: Mark[]) => { live.current = m; onChange(m); };
  const patch = (id: number, p: Partial<Mark>) => set(live.current.map((m) => (m.id === id ? ({ ...m, ...p } as Mark) : m)));
  const current = marks.find((m) => m.id === selected) ?? null;
  const ratio = () => { const r = stage.current!.getBoundingClientRect(); return r.width / r.height; };

  const down = async (e: PointerEvent) => {
    if (!stage.current || e.button > 0) return;
    const p = at(e, stage.current);
    const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-mark]");
    if (hit) {
      const m = live.current.find((x) => x.id === Number(hit.dataset.mark))!;
      setSelected(m.id);
      stage.current.setPointerCapture(e.pointerId);
      drag.current = { id: m.id, x: p.x - m.box.x, y: p.y - m.box.y, draw: false, start: p, moved: false };
      return;
    }
    if (tool === "highlight") {
      const id = nextId++;
      stage.current.setPointerCapture(e.pointerId);
      set([...live.current, { id, type: "highlight", page, box: { ...p, w: 0, h: 0 }, color: hi }]);
      drag.current = { id, x: 0, y: 0, draw: true, start: p, moved: false };
      setSelected(id);
      return;
    }
    // Un élément est déjà sélectionné : toucher à côté le désélectionne, sans en poser un autre.
    if (selected !== null) { setSelected(null); return; }
    if (tool === "text") {
      const id = nextId++;
      set([...live.current, { id, type: "text", page, box: { x: p.x, y: p.y, w: 0.3, h: 0.05 }, text: "", size: 14, color: ink }]);
      setSelected(id);
      return;
    }
    let img = logo;
    if (tool === "stamp") {
      if (!stamp.trim()) return;
      const { stampPng } = await import("../../engines/pdftools");
      img = await stampPng(stamp, ink === COLORS.ink[0] ? COLORS.ink[2] : ink);
    }
    if (!img) return;
    const w = 0.28, h = (w / img.aspect) * ratio(), id = nextId++;
    set([...live.current, { id, type: "image", page, ...img, box: { x: Math.min(1 - w, Math.max(0, p.x - w / 2)), y: Math.min(1 - h, Math.max(0, p.y - h / 2)), w, h }, opacity: 1, allPages: false }]);
    setSelected(id);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !stage.current) return;
    const p = at(e, stage.current), m = live.current.find((x) => x.id === d.id);
    if (!m) return;
    d.moved = true;
    patch(d.id, { box: d.draw
      ? { x: Math.min(p.x, d.start.x), y: Math.min(p.y, d.start.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) }
      : { ...m.box, x: Math.min(1 - Math.min(m.box.w, 1), Math.max(0, p.x - d.x)), y: Math.min(0.99, Math.max(0, p.y - d.y)) } });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.draw) return;
    const m = live.current.find((x) => x.id === d.id);
    if (m && (m.box.w < 0.008 || m.box.h < 0.004)) { set(live.current.filter((x) => x.id !== d.id)); setSelected(null); }
  };
  const remove = () => { set(live.current.filter((m) => m.id !== selected)); setSelected(null); };
  const choose = (k: Tool) => { setTool(k); setSelected(null); };

  const swatches = (list: string[], value: string, on: (c: string) => void) => (
    <div class="flex gap-2" role="radiogroup" aria-label={t("annot.color")}>
      {list.map((c) => <button type="button" role="radio" aria-checked={c === value} aria-label={c} class={`size-8 rounded-full border-2 ${c === value ? "border-primary ring-2 ring-primary/40" : "border-outline"}`} style={{ background: c }} onClick={() => on(c)} />)}
    </div>
  );
  const size = (min: number, max: number, value: number, on: (n: number) => void) => (
    <label class="flex items-center gap-2 text-label-md text-muted">{t("opt.size")}
      <input type="range" min={min} max={max} value={value} class="accent-[var(--color-primary)]" onInput={(e) => on(Number(e.currentTarget.value))} />
    </label>
  );

  return (
    <div class="space-y-4">
      <div class="card p-3 sm:p-4 space-y-3">
        <div class="flex flex-wrap gap-2" role="radiogroup" aria-label={t("tools.pdf.annotate.name")}>
          {([["highlight", "ink_highlighter"], ["text", "text_fields"], ["stamp", "approval"], ["logo", "image"]] as const).map(([k, icon]) => (
            <button type="button" role="radio" aria-checked={tool === k} class={`chip ${tool === k ? "chip-on" : ""}`} onClick={() => choose(k)}><Icon name={icon} class="size-4" />{t(`annot.${k}`)}</button>
          ))}
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
          {current ? (
            <>
              {current.type === "text" && <textarea class="field min-h-20 w-full" dir="auto" placeholder={t("annot.yourText")} value={current.text} autofocus onInput={(e) => patch(current.id, { text: e.currentTarget.value })} data-testid="annot-text" />}
              {current.type === "highlight" && swatches(COLORS.highlight, current.color, (c) => { setHi(c); patch(current.id, { color: c }); })}
              {current.type === "text" && <>{swatches(COLORS.ink, current.color, (c) => { setInk(c); patch(current.id, { color: c }); })}{size(8, 48, current.size, (n) => patch(current.id, { size: n }))}</>}
              {current.type === "image" && (
                <>
                  {size(5, 100, Math.round(current.box.w * 100), (n) => { const w = n / 100; patch(current.id, { box: { ...current.box, w, h: (w / current.aspect) * ratio(), x: Math.min(current.box.x, 1 - w) } }); })}
                  <label class="flex items-center gap-2 text-label-md text-muted">{t("opt.opacity")}<input type="range" min={10} max={100} value={current.opacity * 100} class="accent-[var(--color-primary)]" onInput={(e) => patch(current.id, { opacity: Number(e.currentTarget.value) / 100 })} /></label>
                  <label class="flex items-center gap-2 text-body-md"><input type="checkbox" class="size-5 accent-[var(--color-primary)]" checked={current.allPages} onChange={(e) => patch(current.id, { allPages: e.currentTarget.checked })} />{t("annot.allPages")}</label>
                </>
              )}
              <button type="button" class="btn-ghost text-label-md ms-auto" onClick={remove}><Icon name="delete" />{t("common.remove")}</button>
            </>
          ) : tool === "highlight" ? swatches(COLORS.highlight, hi, setHi)
            : tool === "text" ? swatches(COLORS.ink, ink, setInk)
            : tool === "stamp" ? (
              <div class="w-full space-y-3">
                <div class="flex flex-wrap gap-2">{STAMPS.map((s) => { const v = t(`annot.stamp.${s}`); return <button type="button" class={`chip ${stamp === v ? "chip-on" : ""}`} onClick={() => setStamp(v)}>{v}</button>; })}</div>
                <input class="field" dir="auto" maxLength={40} aria-label={t("annot.stampText")} placeholder={t("annot.stampText")} value={stamp} onInput={(e) => setStamp(e.currentTarget.value)} />
              </div>
            ) : (
              <div class="flex items-center gap-3">
                <input type="file" accept="image/*,.heic" class="field" aria-label={t("annot.logo")} onChange={async (e) => { const f = e.currentTarget.files?.[0]; if (f) setLogo(await pickPng(f).catch(() => null)); }} data-testid="logo" />
                {logo && <img src={logo.url} alt="" class="h-12 rounded border border-outline" />}
              </div>
            )}
        </div>
        <p class="text-label-md text-muted">{t(tool === "highlight" ? "annot.hintDrag" : "annot.hintTap")}</p>
      </div>
      <PageStage file={file} t={t} page={page} onPage={(p) => { setPage(p); setSelected(null); }} onReady={(el, w) => { stage.current = el; setPageWidth(w); }} cursor="crosshair" onPointerDown={down} onPointerMove={move} onPointerUp={up}>
        {marks.filter((m) => m.page === page || (m.type === "image" && m.allPages)).map((m) => {
          const on = m.id === selected;
          const style = { left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%`, cursor: "move" };
          const ring = on ? "outline outline-2 outline-dashed outline-primary outline-offset-2" : "";
          if (m.type === "highlight") return <div data-mark={m.id} class={`absolute mix-blend-multiply ${ring}`} style={{ ...style, width: `${m.box.w * 100}%`, height: `${m.box.h * 100}%`, background: m.color, opacity: 0.55 }} />;
          // Taille en points rapportée à la largeur de la page : l'aperçu a les proportions du résultat.
          if (m.type === "text") return <div data-mark={m.id} dir="auto" class={`absolute whitespace-pre leading-[1.25] ${ring}`} style={{ ...style, color: m.color, fontFamily: "Helvetica, Arial, sans-serif", fontSize: `${(m.size / pageWidth) * 100}cqw` }}>{m.text || t("annot.yourText")}</div>;
          return <img data-mark={m.id} src={m.url} alt="" draggable={false} class={`absolute ${ring}`} style={{ ...style, width: `${m.box.w * 100}%`, opacity: m.opacity }} />;
        })}
      </PageStage>
    </div>
  );
}
