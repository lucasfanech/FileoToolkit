import { useEffect, useState } from "preact/hooks";
import { formatBytes, type LangCode, type T } from "../../lib/i18n";
import type { FileInfo } from "../../engines/info";
import { Icon } from "../ui";

const fmtDuration = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};

export function FileInfoView({ file, t, lang }: { file: File; t: T; lang: LangCode }) {
  const [info, setInfo] = useState<FileInfo | null>(null);
  useEffect(() => { import("../../engines/info").then((m) => m.fileInfo(file)).then(setInfo); }, [file]);
  if (!info) return <p class="text-muted">{t("common.loading")}</p>;
  const rows: [string, string][] = [
    [t("info.type"), info.kind ? `${info.kind.ext.toUpperCase()} · ${info.kind.mime}` : t("file.unknown")],
    [t("info.extension"), info.extension ? `.${info.extension}` : "—"],
    [t("info.size"), `${formatBytes(info.size, lang)} (${new Intl.NumberFormat(lang).format(info.size)} B)`],
  ];
  if (info.width && info.height) rows.push([t("info.dimensions"), `${info.width} × ${info.height} px`]);
  if (info.duration) rows.push([t("info.duration"), fmtDuration(info.duration)]);
  if (info.pages) rows.push([t("info.pages"), String(info.pages)]);
  if (info.modified) rows.push([t("info.modified"), new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(info.modified)]);
  return (
    <div class="space-y-3">
      {info.mismatch && <p class="rounded-2xl bg-server-bg text-server-ink p-3 text-body-md flex gap-2"><Icon name="info" />{t("info.mismatch")}</p>}
      <Table rows={rows} />
    </div>
  );
}

export function MetadataView({ file, t, lang }: { file: File; t: T; lang: LangCode }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof import("../../engines/image").readMetadata>> | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { import("../../engines/image").then((m) => m.readMetadata(file)).then(setData); }, [file]);
  if (!data) return <p class="text-muted">{t("common.loading")}</p>;
  const f = data.fields as Record<string, any>;
  const keys = Object.keys(f);
  if (!keys.length && !data.gps) return <p class="text-muted">{t("meta.none")}</p>;
  const show = (v: unknown): string => v instanceof Date ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(v) : Array.isArray(v) ? v.join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v);
  const main: [string, string][] = [];
  if (f.Make || f.Model) main.push([t("meta.camera"), [f.Make, f.Model].filter(Boolean).join(" ")]);
  if (f.DateTimeOriginal) main.push([t("meta.date"), show(f.DateTimeOriginal)]);
  if (data.gps) main.push([t("meta.gps"), `${data.gps.latitude.toFixed(6)}, ${data.gps.longitude.toFixed(6)}`]);
  return (
    <div class="space-y-4">
      {main.length > 0 && <Table rows={main} />}
      {data.gps && (
        <a class="btn-tonal !py-2" target="_blank" rel="noopener noreferrer" href={`https://www.openstreetmap.org/?mlat=${data.gps.latitude}&mlon=${data.gps.longitude}#map=15/${data.gps.latitude}/${data.gps.longitude}`}>
          <Icon name="map" />{t("meta.map")}
        </a>
      )}
      <button type="button" class="btn-ghost text-label-md" onClick={() => setAll(!all)} aria-expanded={all}><Icon name="keyboard_arrow_down" />{t("meta.all")} ({keys.length})</button>
      {all && <Table rows={keys.map((k) => [k, show(f[k])])} />}
    </div>
  );
}

function Table({ rows }: { rows: [string, string][] }) {
  return (
    <dl class="card divide-y divide-outline overflow-hidden">
      {rows.map(([k, v]) => (
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 px-4 py-3">
          <dt class="text-label-md text-muted">{k}</dt>
          <dd class="text-body-md break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
