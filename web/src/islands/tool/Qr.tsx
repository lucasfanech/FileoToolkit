import { useEffect, useRef, useState } from "preact/hooks";
import type { T } from "../../lib/i18n";
import { Icon, download } from "../ui";
import type { QrType, QrStyle } from "../../engines/qr";

const FIELDS: Record<QrType, string[]> = {
  url: ["url"], text: ["text"], wifi: ["ssid", "password", "security", "hidden"], vcard: ["firstName", "lastName", "phone", "email", "company", "website"],
  email: ["email", "subject", "message"], sms: ["phone", "message"], phone: ["phone"], geo: ["lat", "lng"], event: ["title", "location", "start", "end"],
};
const TYPES = Object.keys(FIELDS) as QrType[];

export function QrGenerator({ t }: { t: T }) {
  const [type, setType] = useState<QrType>("url");
  const [f, setF] = useState<Record<string, string>>({ url: "https://fileo.alpinecode.tech", security: "WPA" });
  const [style, setStyle] = useState<QrStyle>({ color: "#0B2466", background: "#FFFFFF", dots: "rounded", size: 280 });
  const [frame, setFrame] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const Q = await import("../../engines/qr");
      const qr = await Q.makeQr(Q.payload(type, f), style);
      if (!alive || !box.current) return;
      box.current.innerHTML = "";
      qr.append(box.current);
    })();
    return () => { alive = false; };
  }, [type, f, style]);

  const exportAs = async (fmt: "png" | "svg" | "pdf") => {
    setBusy(true);
    try {
      const Q = await import("../../engines/qr");
      let blob = await Q.exportQr(Q.payload(type, f), style, fmt);
      if (frame && fmt === "png") blob = await addFrame(blob, t("qr.frame.text"), style.color);
      download(blob, `qrcode.${fmt}`);
    } finally { setBusy(false); }
  };

  const input = (k: string) => {
    if (k === "security") return (
      <select class="field" value={f.security ?? "WPA"} onChange={(e) => setF({ ...f, security: e.currentTarget.value })}>
        <option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="nopass">—</option>
      </select>
    );
    if (k === "hidden") return <input type="checkbox" class="size-5 accent-[var(--color-primary)]" checked={f.hidden === "true"} onChange={(e) => setF({ ...f, hidden: String(e.currentTarget.checked) })} />;
    const type_ = k === "email" ? "email" : k === "phone" ? "tel" : k === "url" || k === "website" ? "url" : k === "start" || k === "end" ? "datetime-local" : k === "lat" || k === "lng" ? "number" : "text";
    if (k === "text" || k === "message") return <textarea class="field min-h-24" value={f[k] ?? ""} onInput={(e) => setF({ ...f, [k]: e.currentTarget.value })} />;
    return <input type={type_} step="any" class="field" value={f[k] ?? ""} onInput={(e) => setF({ ...f, [k]: e.currentTarget.value })} />;
  };

  return (
    <div class="grid gap-6 md:grid-cols-[1fr_auto]">
      <div class="space-y-5">
        <div>
          <span class="label">{t("qr.content")}</span>
          <div class="flex flex-wrap gap-2">
            {TYPES.map((ty) => <button type="button" class={`chip ${ty === type ? "chip-on" : ""}`} aria-pressed={ty === type} onClick={() => setType(ty)}>{t(`qr.type.${ty}`)}</button>)}
          </div>
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          {FIELDS[type].map((k) => (
            <label class={`block ${k === "text" || k === "message" || k === "url" ? "sm:col-span-2" : ""}`}>
              <span class="label">{t(`qr.f.${k}`)}</span>
              {input(k)}
            </label>
          ))}
        </div>
        <fieldset class="space-y-3">
          <legend class="font-display text-title-md mb-1">{t("qr.style")}</legend>
          <div class="flex flex-wrap gap-4 items-center">
            <label class="flex items-center gap-2 text-body-md">{t("qr.color")}<input type="color" value={style.color} onInput={(e) => setStyle({ ...style, color: e.currentTarget.value })} class="h-9 w-12 rounded-lg border border-outline" /></label>
            <label class="flex items-center gap-2 text-body-md">{t("qr.background")}<input type="color" value={style.background} onInput={(e) => setStyle({ ...style, background: e.currentTarget.value })} class="h-9 w-12 rounded-lg border border-outline" /></label>
          </div>
          <div class="flex flex-wrap gap-2" role="radiogroup" aria-label={t("qr.dots")}>
            {(["square", "rounded", "dots"] as const).map((d) => <button type="button" role="radio" aria-checked={style.dots === d} class={`chip ${style.dots === d ? "chip-on" : ""}`} onClick={() => setStyle({ ...style, dots: d })}>{t(`qr.dots.${d}`)}</button>)}
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <label class="btn-outline !py-2 cursor-pointer text-label-md"><Icon name="add_photo_alternate" />{t("qr.logo.add")}
              <input type="file" accept="image/*" class="sr-only" onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (!file) return;
                const url = await new Promise<string>((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(file); });
                setStyle({ ...style, logo: url });
              }} />
            </label>
            {style.logo && <button type="button" class="btn-ghost text-label-md" onClick={() => setStyle({ ...style, logo: undefined })}>{t("common.remove")}</button>}
            <label class="flex items-center gap-2 text-body-md"><input type="checkbox" class="size-5 accent-[var(--color-primary)]" checked={frame} onChange={(e) => setFrame(e.currentTarget.checked)} />{t("qr.frame")}</label>
          </div>
        </fieldset>
      </div>
      <div class="flex flex-col items-center gap-3">
        <div class={`rounded-3xl p-4 ${frame ? "border-4" : "border border-outline"} bg-white`} style={frame ? { borderColor: style.color } : undefined}>
          <div ref={box} class="size-[280px]" aria-label={t("tools.qr.generate.name")} role="img" />
          {frame && <p class="text-center font-display font-bold mt-2" style={{ color: style.color }}>{t("qr.frame.text")}</p>}
        </div>
        <span class="label">{t("qr.export")}</span>
        <div class="flex gap-2">
          {(["png", "svg", "pdf"] as const).map((fmt) => <button type="button" class={fmt === "png" ? "btn-primary !py-2" : "btn-outline !py-2"} disabled={busy} onClick={() => exportAs(fmt)}><Icon name="download" />{fmt.toUpperCase()}</button>)}
        </div>
      </div>
    </div>
  );
}

async function addFrame(png: Blob, text: string, color: string): Promise<Blob> {
  const bmp = await createImageBitmap(png);
  const pad = Math.round(bmp.width * 0.06), textH = Math.round(bmp.width * 0.14);
  const c = new OffscreenCanvas(bmp.width + pad * 2, bmp.height + pad * 2 + textH);
  const g = c.getContext("2d")!;
  g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#fff"; g.fillRect(pad / 2, pad / 2, c.width - pad, bmp.height + pad);
  g.drawImage(bmp, pad, pad);
  g.fillStyle = "#fff"; g.font = `bold ${Math.round(textH * 0.5)}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, c.width / 2, bmp.height + pad * 1.5 + textH / 2);
  return c.convertToBlob({ type: "image/png" });
}

export function QrScanner({ t, files }: { t: T; files: File[] }) {
  const [result, setResult] = useState<string | null>(null);
  const [none, setNone] = useState(false);
  const [camera, setCamera] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!files[0]) return;
    (async () => {
      const Q = await import("../../engines/qr");
      const r = await Q.scanImage(files[0]).catch(() => null);
      setResult(r); setNone(!r);
    })();
  }, [files[0]]);

  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream | null = null, alive = true;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const Q = await import("../../engines/qr");
        while (alive) {
          const r = video.current && video.current.videoWidth ? await Q.scanImage(video.current).catch(() => null) : null;
          if (r) { setResult(r); setNone(false); setCamera(false); break; }
          await new Promise((res) => setTimeout(res, 250));
        }
      } catch { setCamera(false); }
    })();
    return () => { alive = false; stream?.getTracks().forEach((tr) => tr.stop()); };
  }, [camera]);

  const isUrl = result && /^https?:\/\//i.test(result);
  return (
    <div class="space-y-4">
      {!camera && <button type="button" class="btn-tonal" onClick={() => { setResult(null); setCamera(true); }}><Icon name="photo_camera" />{t("qr.scan.camera")}</button>}
      {camera && <video ref={video} class="w-full max-w-sm rounded-2xl bg-black" muted playsInline />}
      {none && <p class="rounded-2xl bg-danger-bg text-danger-ink p-3 text-body-md">{t("qr.scan.none")}</p>}
      {result && (
        <div class="card p-4 space-y-3">
          <p class="text-label-md text-muted">{t("qr.scan.result")}</p>
          <p class="break-all font-mono text-body-md">{result}</p>
          <div class="flex gap-2">
            <button type="button" class="btn-outline !py-2" onClick={() => navigator.clipboard?.writeText(result)}><Icon name="content_copy" />{t("common.copy")}</button>
            {isUrl && <a class="btn-primary !py-2" href={result} target="_blank" rel="noopener noreferrer nofollow"><Icon name="open_in_new" />{t("qr.scan.openLink")}</a>}
          </div>
        </div>
      )}
    </div>
  );
}
