import type { ComponentChildren, JSX } from "preact";
import { ICONS } from "../lib/icons";

export function Icon({ name, class: cls = "", label }: { name: string; class?: string; label?: string }) {
  const d = ICONS[name] ?? ICONS.description;
  return (
    <svg class={`icon ${cls}`} viewBox="0 -960 960 960" aria-hidden={label ? undefined : "true"} role={label ? "img" : undefined} aria-label={label}>
      <path d={d} />
    </svg>
  );
}

export function Badge({ kind, children }: { kind: "local" | "server" | "ai"; children: ComponentChildren }) {
  return <span class={kind === "local" ? "badge-local" : kind === "server" ? "badge-server" : "badge-ai"}>{children}</span>;
}

export function Progress({ value, tone = "primary" }: { value: number; tone?: "primary" | "accent" }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div class="h-2.5 w-full rounded-full bg-surface-high overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div class={`h-full rounded-full transition-[width] duration-300 ${tone === "accent" ? "bg-accent" : "bg-primary"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Modal({ open, onClose, title, children, label }: { open: boolean; onClose: () => void; title: string; children: ComponentChildren; label: string }) {
  if (!open) return null;
  const onKey = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => e.key === "Escape" && onClose();
  return (
    <div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose} onKeyDown={onKey}>
      <div role="dialog" aria-modal="true" aria-label={title} class="card w-full sm:max-w-md rounded-b-none sm:rounded-3xl p-6 shadow-xl max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <div class="mx-auto mb-3 h-1.5 w-10 rounded-full bg-surface-high sm:hidden" />
        <div class="flex items-start justify-between gap-3 mb-3">
          <h2 class="font-display text-title-lg">{title}</h2>
          <button type="button" class="rounded-full p-1.5 hover:bg-surface-low" onClick={onClose} aria-label={label}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Segmented<V extends string>({ value, options, onChange, name }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void; name: string }) {
  return (
    <div class="flex flex-wrap gap-2" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button type="button" role="radio" aria-checked={o.value === value} class={`chip ${o.value === value ? "chip-on" : ""}`} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
