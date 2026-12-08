import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { makeT, type Dict } from "../../../packages/i18n/src/index.ts";
import { ALL_VISIBLE, WEB_TOOLS, toolUrl, type Tool } from "../lib/catalog";
import { type LangCode } from "../lib/i18n";
import { putHandoff } from "../lib/handoff";
import { accepts, sniff, type Sniffed } from "../engines/sniff";
import { Icon } from "./ui";

/** Zone de dépôt de l'accueil : détecte le format et propose les outils compatibles. */
export default function HomeDrop({ lang, strings }: { lang: LangCode; strings: Dict }) {
  const t = useMemo(() => makeT(strings, strings), [strings]);
  const [files, setFiles] = useState<File[]>([]);
  const [kind, setKind] = useState<Sniffed | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (list: FileList | File[]) => {
    const arr = [...list];
    if (!arr.length) return;
    setFiles(arr);
    setKind(await sniff(arr[0]));
  };
  const tools: Tool[] = files.length ? WEB_TOOLS.filter((tl) => tl.inputs.maxFiles > 0 && accepts(tl.inputs.mime, kind) && !tl.inputs.mime.includes("*/*")) : [];
  const generic = files.length ? WEB_TOOLS.filter((tl) => tl.inputs.mime.includes("*/*")) : [];
  const go = async (tl: Tool) => { await putHandoff(tl.inputs.maxFiles > 1 ? files : files.slice(0, 1)); location.href = toolUrl(lang, tl); };

  return (
    <div
      class={`rounded-3xl border-2 border-dashed p-6 sm:p-8 transition-colors ${over ? "border-primary bg-primary-container" : "border-primary bg-primary-container/70"}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); e.dataTransfer && pick(e.dataTransfer.files); }}
    >
      {!files.length ? (
        <div class="text-center">
          <span class="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary text-on-primary"><Icon name="cloud_upload" class="size-7" /></span>
          <p class="font-display text-title-lg text-on-primary-container">{t("web.dropTitle")}</p>
          <p class="text-body-md text-muted mt-1">{t("web.dropSub")}</p>
          <button type="button" class="btn-primary mt-5 text-title-md" onClick={() => input.current?.click()}>{t("web.select")}</button>
        </div>
      ) : (
        <div>
          <div class="flex items-center gap-3 mb-4">
            <span class="flex size-11 items-center justify-center rounded-2xl bg-surface text-accent"><Icon name="description" /></span>
            <div class="min-w-0 flex-1">
              <p class="font-display text-title-md truncate">{files.length > 1 ? t("common.files", { n: files.length }) : files[0].name}</p>
              <p class="text-label-md text-muted">{kind ? `${kind.ext.toUpperCase()} · ${t("file.verified")}` : t("file.unknown")}</p>
            </div>
            <button type="button" class="btn-ghost text-label-md" onClick={() => input.current?.click()}>{t("common.change")}</button>
          </div>
          <p class="font-display text-title-md mb-2">{kind ? t("file.forType", { ext: kind.ext }) : t("file.other")}</p>
          {tools.length === 0 && <p class="text-body-md text-muted mb-2">{t("file.unsupported")}</p>}
          <div class="grid gap-2 sm:grid-cols-2">
            {[...tools, ...generic].map((tl, i) => (
              <button type="button" onClick={() => go(tl)} class={`flex items-center gap-3 rounded-2xl px-4 py-3 text-start ${i === 0 ? "bg-primary text-on-primary" : "bg-surface hover:bg-surface-low"}`}>
                <Icon name={tl.icon ?? "bolt"} />
                <span class="flex-1 min-w-0"><span class="block font-display text-title-md">{t(`tools.${tl.id}.name`)}</span><span class={`block text-label-sm ${i === 0 ? "opacity-90" : "text-muted"}`}>{t(`tools.${tl.id}.desc`)}</span></span>
                <Icon name="chevron_right" class="flip-rtl" />
              </button>
            ))}
          </div>
        </div>
      )}
      <input ref={input} type="file" multiple class="sr-only" onChange={(e) => { e.currentTarget.files && pick(e.currentTarget.files); e.currentTarget.value = ""; }} data-testid="home-input" />
    </div>
  );
}

/** Outils récents (stockés dans ce navigateur). */
export function Recent({ lang, strings }: { lang: LangCode; strings: Dict }) {
  const t = useMemo(() => makeT(strings, strings), [strings]);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => { try { setIds(JSON.parse(localStorage.getItem("fileo.recent") ?? "[]")); } catch {} }, []);
  const tools = ids.map((id) => ALL_VISIBLE.find((x) => x.id === id)).filter(Boolean) as Tool[];
  if (!tools.length) return null;
  return (
    <section class="mt-10">
      <h2 class="font-display text-headline-md mb-3">{t("home.recent")}</h2>
      <div class="flex flex-wrap gap-2">
        {tools.map((tl) => <a href={toolUrl(lang, tl)} class="chip"><Icon name={tl.icon ?? "bolt"} class="size-4" />{t(`tools.${tl.id}.name`)}</a>)}
      </div>
    </section>
  );
}
