import { useEffect, useState } from "preact/hooks";
import type { FormFieldInfo, FormValue } from "../../engines/pdftools";
import type { T } from "../../lib/i18n";
import { PageStage } from "./PageStage";

/** Les champs du formulaire, posés à leur place sur la page. */
export function FormFill({ file, t, values, onChange, onFields }: { file: File; t: T; values: Record<string, FormValue>; onChange: (v: Record<string, FormValue>) => void; onFields: (n: number) => void }) {
  const [fields, setFields] = useState<FormFieldInfo[] | null>(null);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setFields(null); setError(null);
    (async () => {
      const { readForm } = await import("../../engines/pdftools");
      const f = await readForm(await file.arrayBuffer());
      if (!alive) return;
      setFields(f);
      onFields(f.length);
      if (!f.length) setError("no_form");
      else {
        setPage(Math.min(...f.flatMap((x) => x.widgets.map((w) => w.page))));
        onChange(Object.fromEntries(f.filter((x) => !x.readOnly).map((x) => [x.name, x.value])));
      }
    })().catch((e) => { if (alive) { setError(e?.code ?? "unprocessable_file"); onFields(0); } });
    return () => { alive = false; };
  }, [file]);
  const set = (name: string, v: FormValue) => onChange({ ...values, [name]: v });
  if (error) return <p role="alert" class="rounded-2xl bg-danger-bg text-danger-ink p-3 text-body-md">{t(`errors.${error}`)}</p>;
  return (
    <div class="space-y-3">
      <p class="text-label-md text-muted">{t("form.hint")}</p>
      <PageStage file={file} t={t} page={page} onPage={setPage}>
        {fields?.flatMap((f) => f.widgets.filter((w) => w.page === page).map((w, i) => {
          const style = { left: `${w.box.x * 100}%`, top: `${w.box.y * 100}%`, width: `${w.box.w * 100}%`, height: `${w.box.h * 100}%`, fontSize: "clamp(8px, 2cqw, 14px)" };
          const cls = "absolute rounded-sm border border-primary/60 bg-white text-black px-0.5 focus:outline-2 focus:outline-primary disabled:bg-gray-200";
          const common = { key: `${f.name}-${i}`, style, disabled: f.readOnly, title: f.name, "aria-label": f.name };
          const v = values[f.name] ?? f.value;
          if (f.kind === "check") return <input {...common} type="checkbox" class="absolute accent-[var(--color-primary)]" checked={!!v} onChange={(e) => set(f.name, e.currentTarget.checked)} />;
          if (f.kind === "radio") return <input {...common} type="radio" name={f.name} class="absolute accent-[var(--color-primary)]" checked={v === w.choice} onChange={() => w.choice && set(f.name, w.choice)} />;
          if (f.kind === "select") return <select {...common} class={cls} value={String(v)} onChange={(e) => set(f.name, e.currentTarget.value)}><option value="" />{f.options?.map((o) => <option value={o}>{o}</option>)}</select>;
          if (f.kind === "multiline") return <textarea {...common} dir="auto" class={`${cls} resize-none`} maxLength={f.maxLength} value={String(v)} onInput={(e) => set(f.name, e.currentTarget.value)} />;
          return <input {...common} type="text" dir="auto" class={cls} maxLength={f.maxLength} value={String(v)} onInput={(e) => set(f.name, e.currentTarget.value)} />;
        }))}
      </PageStage>
    </div>
  );
}
