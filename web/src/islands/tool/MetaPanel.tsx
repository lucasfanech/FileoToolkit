import { useEffect, useState } from "preact/hooks";
import type { Opts } from "../../engines/types";
import type { PdfMeta } from "../../engines/pdftools";
import type { LangCode, T } from "../../lib/i18n";

/** Métadonnées actuelles du PDF ; elles préremplissent les champs à modifier. */
export function MetaPanel({ file, t, lang, onLoaded }: { file: File; t: T; lang: LangCode; onLoaded: (o: Opts) => void }) {
  const [meta, setMeta] = useState<PdfMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setMeta(null); setError(null);
    (async () => {
      const { readMeta } = await import("../../engines/pdftools");
      const m = await readMeta(await file.arrayBuffer());
      if (!alive) return;
      setMeta(m);
      onLoaded({ title: m.title.slice(0, 300), author: m.author.slice(0, 300), subject: m.subject.slice(0, 300), keywords: m.keywords.slice(0, 500) });
    })().catch((e) => alive && setError(e?.code ?? "unprocessable_file"));
    return () => { alive = false; };
  }, [file]);
  if (error) return <p role="alert" class="rounded-2xl bg-danger-bg text-danger-ink p-3 text-body-md">{t(`errors.${error}`)}</p>;
  if (!meta) return <div class="h-40 animate-pulse rounded-2xl bg-surface-low" />;
  const date = (d?: Date) => (d ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(d) : "");
  const rows: [string, string][] = [
    [t("opt.title"), meta.title], [t("opt.author"), meta.author], [t("opt.subject"), meta.subject], [t("opt.keywords"), meta.keywords],
    [t("meta.creator"), meta.creator], [t("meta.producer"), meta.producer], [t("meta.created"), date(meta.created)], [t("meta.modified"), date(meta.modified)],
  ];
  return (
    <dl class="card divide-y divide-outline" data-testid="meta">
      {rows.map(([k, v]) => <div class="flex gap-4 px-4 py-2.5"><dt class="w-32 shrink-0 text-label-md text-muted">{k}</dt><dd dir="auto" class="min-w-0 flex-1 break-words text-body-md">{v || "–"}</dd></div>)}
    </dl>
  );
}
