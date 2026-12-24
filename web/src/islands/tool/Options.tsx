import type { Tool } from "../../lib/catalog";
import { LANGS, type T } from "../../lib/i18n";
import type { Opts } from "../../engines/types";
import { Icon, Segmented } from "../ui";

type Spec = Tool["options"][string];

/** Options masquées selon les autres choix, ou rendues par un composant dédié. */
function hidden(toolId: string, o: Opts): string[] {
  switch (toolId) {
    case "pdf.split": return o.mode === "ranges" ? ["every", "sizeMb"] : o.mode === "every" ? ["ranges", "sizeMb"] : ["ranges", "every"];
    case "image.compress": return o.mode === "quality" ? ["targetKb"] : ["quality"];
    case "image.resize": return o.mode === "pixels" ? ["percent", "preset"] : o.mode === "percent" ? ["width", "height", "preset"] : ["width", "height", "percent"];
    case "image.form-photo": return o.preset === "custom" ? [] : ["width", "height"];
    case "image.convert": return ["jpg", "webp", "avif"].includes(String(o.to)) ? (o.to === "jpg" ? [] : ["stripExif"]) : ["quality", "stripExif"];
    case "pdf.pages": return ["pages"];
    case "pdf.compress": return ["level"];
    case "pdf.protect": case "pdf.unlock": case "archive.extract": return ["password"];
    case "qr.generate": return ["type", "format"];
    // Langue du résumé : celle de l'interface.
    case "ai.summarize": case "ai.summarize-audio": case "ai.ask": return ["lang"];
    case "archive.zip": return ["password"];
    case "pdf.metadata": return o.action === "erase" ? ["title", "author", "subject", "keywords"] : [];
    case "pdf.watermark": return o.kind === "image" ? ["text", "size"] : ["scale"];
    case "image.redact": return o.effect === "black" ? ["strength"] : [];
    case "image.combine": return o.layout === "grid" ? [] : ["columns"];
  }
  return [];
}

const has = (t: T, k: string) => t(k) !== k;
const SLIDERS = new Set(["quality", "opacity", "scale", "strength", "focus"]);

export function Options({ tool, t, value, onChange, extra, setExtra, estimate, only }: {
  tool: Tool; t: T; value: Opts; onChange: (o: Opts) => void;
  extra: Record<string, any>; setExtra: (e: Record<string, any>) => void;
  estimate?: (level: string) => string | null;
  /** Valeurs utiles d'une option selon le fichier (formats de sortie d'un document). */
  only?: Record<string, string[]>;
}) {
  const hide = new Set(hidden(tool.id, value));
  const set = (k: string, v: string | number | boolean) => onChange({ ...value, [k]: v });
  const fields = Object.entries(tool.options).filter(([k]) => !hide.has(k));

  return (
    <div class="space-y-5">
      {tool.id === "pdf.compress" && (
        <fieldset class="space-y-3">
          <legend class="font-display text-title-md mb-2">{t("opt.level")}</legend>
          {(["low", "recommended", "extreme"] as const).map((lv) => {
            const on = value.level === lv;
            const est = estimate?.(lv);
            return (
              <label class={`flex items-center gap-3 rounded-3xl border p-4 cursor-pointer transition-colors ${on ? "border-primary border-2 bg-primary-container" : "border-outline bg-surface hover:bg-surface-low"}`}>
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2 font-display text-title-md">
                    {t(`optv.level.${lv}`)}
                    {lv === "recommended" && <span class="rounded-full bg-primary text-on-primary px-2 py-0.5 text-label-sm">{t("opt.balanced")}</span>}
                  </div>
                  <div class="text-label-md text-muted">{t(`optv.level.${lv}.d`)}{est ? ` · ${t("opt.estimated", { size: est })}` : ""}</div>
                </div>
                <input type="radio" name="level" class="size-5 accent-[var(--color-primary)]" checked={on} onChange={() => set("level", lv)} />
              </label>
            );
          })}
          <label class="flex items-center gap-3 rounded-3xl border border-outline bg-surface p-4 cursor-pointer">
            <div class="flex-1">
              <div class="font-display text-title-md">{t("opt.target2mb")}</div>
              <div class="text-label-md text-muted">{t("opt.target2mb.d")}</div>
            </div>
            <input type="checkbox" class="size-5 accent-[var(--color-primary)]" checked={!!extra.target2mb} onChange={(e) => setExtra({ ...extra, target2mb: e.currentTarget.checked })} />
          </label>
        </fieldset>
      )}

      {(tool.id === "pdf.protect" || tool.id === "pdf.unlock" || tool.id === "archive.extract" || tool.id === "archive.zip") && (
        <div class="space-y-3">
          <div>
            <label class="label" for="pw">{t("opt.password")}</label>
            <input id="pw" type="password" autocomplete={tool.id === "pdf.protect" || tool.id === "archive.zip" ? "new-password" : "off"} class="field" value={String(value.password ?? "")} onInput={(e) => set("password", e.currentTarget.value)} />
          </div>
          {tool.id === "pdf.protect" && (
            <div>
              <label class="label" for="pw2">{t("opt.passwordConfirm")}</label>
              <input id="pw2" type="password" autocomplete="new-password" class="field" value={extra.confirm ?? ""} onInput={(e) => setExtra({ ...extra, confirm: e.currentTarget.value })} />
              {extra.confirm && extra.confirm !== value.password && <p class="mt-1 text-label-md text-danger-ink">{t("opt.password.mismatch")}</p>}
            </div>
          )}
          <p class="text-label-md text-muted">{t(tool.id === "pdf.protect" ? "opt.password.protectHint" : tool.id === "pdf.unlock" ? "opt.password.unlockHint" : tool.id === "archive.zip" ? "opt.password.zipHint" : "opt.password.archiveHint")}</p>
        </div>
      )}

      {fields.map(([k, spec]) => <Field key={k} name={k} spec={only?.[k] && spec.type === "enum" ? { ...spec, values: only[k] } : spec} t={t} value={value[k]} onChange={(v) => set(k, v)} toolId={tool.id} />)}
    </div>
  );
}

function Field({ name, spec, t, value, onChange, toolId }: { name: string; spec: Spec; t: T; value: unknown; onChange: (v: string | number | boolean) => void; toolId: string }) {
  const labelKey = toolId === "pdf.page-numbers" && name === "start" ? "opt.startPage" : toolId === "archive.zip" && name === "level" ? "opt.compressionLevel" : `opt.${name}`;
  const label = t(labelKey);
  const hintKey = name === "height" && toolId === "image.resize" ? "opt.height.auto" : (name === "start" || name === "end") && toolId !== "pdf.page-numbers" ? (name === "end" ? "opt.end.hint" : "opt.time.hint") : `opt.${name}.hint`;
  const hint = has(t, hintKey) ? t(hintKey) : null;
  const id = `opt-${name}`;
  if (spec.type === "enum") {
    // Langues : leur nom dans la langue elle-même.
    const native = (v: string) => (name === "target" || name === "lang" ? LANGS.find((l) => l.code === v)?.native : undefined);
    const opts = spec.values.map((v) => ({ value: v, label: native(v) ?? (has(t, `optv.${name}.${v}`) ? t(`optv.${name}.${v}`) : name === "rotate" ? `${v}°` : name === "speed" ? `${v}×` : v.toUpperCase()) }));
    if (opts.length <= 6 && opts.every((o) => o.label.length < 28)) {
      return (
        <div>
          <span class="label">{label}</span>
          <Segmented name={label} value={String(value)} options={opts} onChange={onChange} />
        </div>
      );
    }
    return (
      <div>
        <label class="label" for={id}>{label}</label>
        <select id={id} class="field" value={String(value)} onChange={(e) => onChange(e.currentTarget.value)}>
          {opts.map((o) => <option value={o.value}>{o.label}</option>)}
        </select>
      </div>
    );
  }
  if (spec.type === "bool") {
    return (
      <label class="flex items-center justify-between gap-3 cursor-pointer">
        <span class="text-body-md">{label}</span>
        <input type="checkbox" class="size-5 accent-[var(--color-primary)]" checked={!!value} onChange={(e) => onChange(e.currentTarget.checked)} />
      </label>
    );
  }
  if (spec.type === "int") {
    if (SLIDERS.has(name)) {
      return (
        <div>
          <div class="flex justify-between"><label class="label" for={id}>{label}</label><span class="text-label-md text-primary font-semibold">{String(value)} %</span></div>
          <input id={id} type="range" min={spec.min} max={spec.max} value={Number(value)} class="w-full accent-[var(--color-primary)]" onInput={(e) => onChange(Number(e.currentTarget.value))} />
        </div>
      );
    }
    return (
      <div>
        <label class="label" for={id}>{label}</label>
        <input id={id} type="number" inputMode="numeric" min={spec.min} max={spec.max} class="field" value={Number(value)}
          onInput={(e) => { const n = parseInt(e.currentTarget.value, 10); if (!Number.isNaN(n)) onChange(Math.min(spec.max, Math.max(spec.min, n))); }} />
        {hint && <p class="mt-1 text-label-sm text-muted">{hint}</p>}
      </div>
    );
  }
  if (name === "question") {
    return (
      <div>
        <label class="label" for={id}>{label}</label>
        <textarea id={id} dir="auto" rows={3} maxLength={spec.maxLength} class="field" value={String(value ?? "")} placeholder={hint ?? undefined} onInput={(e) => onChange(e.currentTarget.value)} />
      </div>
    );
  }
  return (
    <div>
      <label class="label" for={id}>{label}</label>
      <input id={id} type="text" maxLength={spec.maxLength} class="field" value={String(value ?? "")} placeholder={hint ?? undefined} onInput={(e) => onChange(e.currentTarget.value)} />
      {hint && name !== "start" && name !== "end" && <p class="mt-1 text-label-sm text-muted">{hint}</p>}
    </div>
  );
}

export function defaults(tool: Tool, preset?: Opts): Opts {
  const o: Opts = {};
  for (const [k, s] of Object.entries(tool.options)) if ("default" in s && s.default !== undefined) o[k] = s.default as string | number | boolean;
  return { ...o, ...(preset ?? {}) };
}

export { Icon };
