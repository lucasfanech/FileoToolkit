import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { makeT, type Dict } from "../../../../packages/i18n/src/index.ts";
import { ALL_VISIBLE, acceptFor, findWebTool, toolUrl, type Tool } from "../../lib/catalog";
import { CONFIG } from "../../lib/config";
import { formatBytes, localePath, type LangCode } from "../../lib/i18n";
import { ApiError, deleteJob, fetchMe, runAi, runServerJob, session, type JobView } from "../../lib/api";
import { putHandoff, takeHandoff } from "../../lib/handoff";
import { accepts, baseName, sniff, type Sniffed } from "../../engines/sniff";
import { ToolError, type OutFile, type Opts } from "../../engines/types";
import { Badge, Icon, Progress, download } from "../ui";
import { AiModal, LoginModal, QuotaModal } from "../Modals";
import { Options, defaults } from "./Options";
import { Organize, PageSelect, type PageOrder } from "./PdfPages";
import { Signature, type SignatureValue } from "./Signature";
import { QrGenerator, QrScanner } from "./Qr";
import { FileInfoView, MetadataView } from "./Info";
import { Annotate } from "./Annotate";
import { FormFill } from "./FormFill";
import { MetaPanel } from "./MetaPanel";
import { pickPng } from "./PageStage";
import { Redact } from "./Redact";
import { documentTargets } from "../../../../packages/catalog/src/index.ts";

interface Props { toolId: string; lang: LangCode; strings: Dict; preset?: Opts; accept?: string }
type Phase = "select" | "ready" | "processing" | "done" | "error";
interface Item { file: File; kind: Sniffed | null }

const MEDIA = /^(video|audio)\./;
const REORDER = new Set(["pdf.merge", "pdf.from-images", "archive.zip", "image.combine", "video.merge", "audio.merge"]);
/** Outils qui n'ont de sens qu'à partir de deux fichiers. */
const NEEDS_TWO = new Set(["pdf.merge", "image.combine", "video.merge", "audio.merge"]);
const SPEECH = new Set(["ai.transcribe", "ai.subtitles", "ai.summarize-audio"]);
const SRT = "application/x-subrip";
const isVideo = (x: Item) => !!x.kind?.mime.startsWith("video/");
const AUTO_INFO = new Set(["image.metadata", "file.info", "qr.scan"]);
/** Longueur de texte prise en compte par outil IA (alignée sur l'API). */
const TEXT_LIMIT: Record<string, number> = { "ai.summarize": 60_000, "ai.ask": 60_000, "ai.extract-data": 60_000, "ai.translate": 30_000, "ai.rewrite": 30_000 };
type Stage = "local" | "engine" | "upload" | "queued" | "running" | "extract" | "audio" | "ai";

export default function ToolApp({ toolId, lang, strings, preset, accept }: Props) {
  const t = useMemo(() => makeT(strings, strings), [strings]);
  const tool = findWebTool(toolId)!;
  const [items, setItems] = useState<Item[]>([]);
  const [phase, setPhase] = useState<Phase>("select");
  // Outils IA : langue du résumé et langue cible = langue de l'interface par défaut.
  const [opts, setOpts] = useState<Opts>(() => defaults(tool, { ...(tool.id === "ai.translate" ? { target: lang } : {}), ...(tool.options.lang ? { lang } : {}), ...(preset ?? {}) }));
  const [extra, setExtra] = useState<Record<string, any>>({ target2mb: true });
  const [useServer, setUseServer] = useState(tool.execution === "server");
  const [progress, setProgress] = useState({ ratio: 0, label: "", stage: "local" as Stage, queue: 0 });
  const [outputs, setOutputs] = useState<OutFile[]>([]);
  const [resultText, setResultText] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<{ code: string; params?: Record<string, string | number> } | null>(null);
  const [modal, setModal] = useState<null | "login" | "quota" | "ai">(null);
  const [dragOver, setDragOver] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const maxFiles = Math.max(1, tool.inputs.maxFiles);
  const multiple = maxFiles > 1;
  const isServer = tool.execution === "server" || (tool.execution === "local_or_server" && useServer);
  /** Outil IA sans fichier envoyé : texte ou son préparé ici, puis POST /v1/ai/run. */
  const aiServer = tool.engine === "workers-ai";

  useEffect(() => {
    takeHandoff().then((files) => files.length && addFiles(files));
    if (session.token) fetchMe().catch(() => {});
  }, []);

  const addFiles = async (list: FileList | File[]) => {
    const arr = [...list];
    const sniffed = await Promise.all(arr.map(async (file) => ({ file, kind: await sniff(file) })));
    const ok = sniffed.filter((x) => accepts(tool.inputs.mime, x.kind));
    if (!ok.length) { setError({ code: "unsupported" }); setPhase(items.length ? "ready" : "select"); return; }
    const next = multiple ? [...items, ...ok].slice(0, maxFiles) : [ok[0]];
    if (multiple && items.length + ok.length > maxFiles) setError({ code: "tooManyFiles", params: { n: maxFiles } });
    else setError(null);
    const tooBig = next.find((x) => x.file.size > CONFIG.localMaxMb * 1024 * 1024 && !isServer);
    if (tooBig && MEDIA.test(tool.id) && tool.execution === "local_or_server") setUseServer(true);
    setItems(next);
    setPhase("ready");
    setOutputs([]);
    if (tool.id === "document.convert") {
      const to = documentTargets(next[0].kind!.mime);
      setOpts((o) => (to.includes(String(o.to)) ? o : { ...o, to: to[0] }));
    }
    setExtra((e) => ({ ...e, marks: [], zones: [], form: {}, fields: undefined, order: undefined }));
    if (tool.id === "pdf.pages") setExtra((e) => ({ ...e, pages: [] }));
  };

  const reset = () => { setItems([]); setOutputs([]); setResultText(null); setTruncated(false); setPhase("select"); setError(null); setJob(null); setDeleted(false); };

  const canRun = () => {
    if (!items.length) return false;
    if (tool.id === "pdf.protect") return !!opts.password && extra.confirm === opts.password;
    if (tool.id === "pdf.pages") return (extra.pages ?? []).length > 0;
    if (tool.id === "pdf.sign") return !!extra.signature?.png || !!extra.signature?.initials;
    if (tool.id === "pdf.annotate") return (extra.marks ?? []).some((m: any) => m.type !== "text" || m.text.trim());
    if (tool.id === "pdf.fill-form") return (extra.fields ?? 0) > 0;
    if (tool.id === "pdf.watermark" && opts.kind === "image") return !!extra.logo;
    if (tool.id === "image.redact") return (extra.zones ?? []).length > 0;
    if (tool.id === "ai.ask") return !!String(opts.question ?? "").trim();
    if (tool.id === "video.burn-subtitles") return items.some(isVideo);
    if (NEEDS_TWO.has(tool.id)) return items.length > 1;
    return true;
  };

  const remember = () => {
    try {
      const k = "fileo.recent";
      const r = JSON.parse(localStorage.getItem(k) ?? "[]").filter((x: string) => x !== tool.id);
      localStorage.setItem(k, JSON.stringify([tool.id, ...r].slice(0, 8)));
    } catch {}
  };

  const run = async () => {
    if (!canRun()) return;
    setError(null);
    const ctl = new AbortController();
    abort.current = ctl;
    const tooBig = items.find((x) => x.file.size > (session.me && !session.me.ads ? CONFIG.premiumLocalMaxMb : CONFIG.localMaxMb) * 1024 * 1024);
    if (!isServer && tooBig) { setError({ code: "tooLargeLocal", params: { max: CONFIG.localMaxMb } }); return; }
    if (isServer && !session.token) { setModal("login"); return; }
    setPhase("processing");
    setProgress({ ratio: 0, label: "", stage: aiServer ? (SPEECH.has(tool.id) ? "audio" : "extract") : isServer ? "upload" : "local", queue: 0 });
    setResultText(null);
    setTruncated(false);
    try {
      let outs: OutFile[];
      let text: string | null = null;
      const localProgress = (ratio: number, label?: string) =>
        setProgress((p) => ({ ...p, ratio, label: label === "engine" ? t("processing.loadingEngine") : label ?? p.label, stage: label === "engine" ? "engine" : "local" }));
      if (tool.id === "ai.ocr") {
        const A = await import("../../engines/ai");
        const pages = await A.ocr(items.map((x) => x.file), items.map((x) => x.kind), lang, localProgress);
        if (!pages.some((p) => p.text)) throw new ToolError("ocr_empty");
        text = pages.length === 1 ? pages[0].text : pages.map((p) => `--- ${p.name} ---\n${p.text}`).join("\n\n");
        outs = [A.textFile(`${baseName(items[0].file.name)}${pages.length > 1 ? "_all" : ""}.txt`, text)];
      } else if (aiServer) {
        const A = await import("../../engines/ai");
        const it = items[0];
        const base = baseName(it.file.name);
        const step = (stage: Stage, from: number, span: number) => (ratio: number, label?: string) =>
          setProgress((p) => ({ ...p, ratio: from + ratio * span, label: label === "engine" ? t("processing.loadingEngine") : "", stage }));
        const serverOpts: Record<string, unknown> = {};
        for (const k of Object.keys(tool.options)) if (k in opts) serverOpts[k] = opts[k];
        if (tool.id === "ai.subtitles" || tool.id === "ai.summarize-audio") {
          const audio = await A.speechAudio(it.file, step("audio", 0, 0.4));
          if (ctl.signal.aborted) return;
          step("ai", 0.45, 0)(0);
          const r = await runAi(tool.id, { options: serverOpts, audio }, ctl.signal);
          text = r.text;
          if (tool.id === "ai.summarize-audio") outs = [A.textFile(`${base}_summary.txt`, r.text), A.textFile(`${base}.txt`, r.transcript ?? "")];
          else {
            const srt = A.textFile(`${base}${opts.target === "none" ? "" : `_${opts.target}`}.srt`, r.srt ?? "", SRT);
            outs = [srt];
            if (opts.output === "track" && isVideo(it)) {
              const M = await import("../../engines/media");
              const v = await M.addSubtitleTrack(it.file, srt.blob, false, step("local", 0.6, 0.4));
              outs = [{ name: `${base}_subtitles.${v.ext}`, blob: v.blob }, srt];
            }
          }
        } else if (tool.id === "ai.transcribe") {
          const audio = await A.speechAudio(it.file, step("audio", 0, 0.4));
          if (ctl.signal.aborted) return;
          step("ai", 0.45, 0)(0);
          const r = await runAi(tool.id, { audio }, ctl.signal);
          text = r.text;
          outs = [A.textFile(`${base}.txt`, r.text), A.textFile(`${base}.srt`, r.srt ?? "", "application/x-subrip")];
        } else {
          const max = tool.id === "ai.translate" || tool.id === "ai.rewrite" ? A.TRANSLATE_MAX_CHARS : A.SUMMARY_MAX_CHARS;
          // Une facture est souvent une photo ou un scan : lecture du texte ici même, avant l'envoi.
          const src = await (tool.id === "ai.extract-data" ? A.extractOrRead : A.extractText)(it.file, it.kind, max, step("extract", 0, 0.3), lang);
          setTruncated(src.truncated);
          step("ai", 0.35, 0)(0);
          const r = await runAi(tool.id, { options: serverOpts, text: src.text }, ctl.signal);
          text = r.text;
          if (tool.id === "ai.extract-data") {
            // BOM : Excel lit alors le CSV en UTF-8.
            outs = [A.textFile(`${base}.csv`, `\ufeff${r.csv ?? ""}`, "text/csv"), A.textFile(`${base}.json`, r.text, "application/json")];
          } else if (tool.id === "ai.translate" && it.kind?.mime === SRT) {
            outs = [A.textFile(`${base}_${opts.target}.srt`, r.text, SRT)];
          } else {
            const suffix = { "ai.translate": String(opts.target), "ai.ask": "answer", "ai.rewrite": "edited" }[tool.id] ?? "summary";
            outs = [A.textFile(`${base}_${suffix}.txt`, r.text)];
          }
        }
        fetchMe().catch(() => {});
      } else if (isServer) {
        const it = items.find(isVideo) ?? items[0];
        const serverOpts: Record<string, unknown> = {};
        for (const k of Object.keys(tool.options)) if (k in opts) serverOpts[k] = opts[k];
        let file = it.file, mime = it.kind?.mime ?? it.file.type;
        if (tool.id === "video.burn-subtitles") {
          // Un seul fichier part au serveur : la piste de sous-titres est d'abord ajoutée à la vidéo, ici.
          const M = await import("../../engines/media");
          const srt = items.find((x) => x.kind?.mime === SRT);
          if (srt) {
            const v = await M.addSubtitleTrack(it.file, srt.file, true, localProgress);
            mime = "video/x-matroska";
            file = new File([v.blob], `${baseName(it.file.name)}.mkv`, { type: mime });
          } else if (!(await M.hasSubtitles(it.file, localProgress))) throw new ToolError("no_subtitles");
          if (ctl.signal.aborted) return;
        }
        const { job: j, blob } = await runServerJob(tool.id, file, mime, serverOpts, (u) => {
          setProgress({ ratio: u.phase === "upload" ? u.progress : u.progress / 100, label: "", stage: u.phase, queue: u.queuePosition ?? 0 });
        }, ctl.signal);
        setJob(j);
        const ext = tool.output.ext === "auto" ? (String(opts.to ?? "") || (j.download?.mime.split("/")[1] ?? "bin")) : tool.output.ext;
        outs = [{ name: `${baseName(it.file.name)}.${ext}`, blob }];
        fetchMe().catch(() => {});
      } else {
        const { runLocal } = await import("../../engines/run");
        outs = await runLocal(tool.id, {
          files: items.map((x) => x.file), kinds: items.map((x) => x.kind), options: opts,
          extra: { ...extra, order: extra.order as PageOrder[] | undefined, signature: extra.signature as SignatureValue | undefined },
          labels: { page: t("common.page"), before: t("combine.before"), after: t("combine.after") }, lang,
        }, localProgress);
      }
      if (ctl.signal.aborted) return;
      setOutputs(outs);
      setResultText(text);
      setPhase("done");
      remember();
    } catch (e: any) {
      if (e?.name === "AbortError" || ctl.signal.aborted) { setPhase("ready"); return; }
      const code = e instanceof ToolError ? e.code : "generic";
      if (code === "server_daily_limit") { setModal("quota"); setPhase("ready"); return; }
      if (code === "reward_required") { setModal("ai"); setPhase("ready"); return; }
      if (code === "premium_required") { location.href = localePath(lang, "/pricing/"); return; }
      if (code === "archive_password") { setError({ code: "archive_password" }); setPhase("ready"); return; }
      console.error(e);
      setError({ code: code.startsWith("images_budget") ? "images_budget" : code, params: code === "file_too_large" ? { max: session.me && !session.me.ads ? 500 : 100 } : e?.params });
      setPhase("error");
    }
  };

  const cancel = () => { abort.current?.abort(); setPhase("ready"); };

  // ---------- Rendu ----------

  const where = tool.execution === "server" ? "server" : "local";
  const notice = aiServer ? t(SPEECH.has(tool.id) ? "tool.aiAudio" : "tool.ai") : isServer ? t("tool.server") : tool.execution === "local_or_server" ? t("tool.localOrServer") : t("tool.localWeb");
  const textLimit = TEXT_LIMIT[tool.id];
  const aiHint = tool.id === "ai.ocr" || tool.id === "pdf.ocr" ? t("ai.ocrNote")
    : textLimit ? t("ai.textLimit", { n: textLimit.toLocaleString(lang) })
    : SPEECH.has(tool.id) ? t("ai.audioLimit")
    : tool.id === "video.burn-subtitles" ? t("burn.hint")
    : tool.id === "document.convert" && opts.to === "csv" ? t("doc.csvHint")
    : tool.id === "pdf.metadata" && opts.action === "erase" ? t("meta.eraseHint") : null;
  const stageText = (s: Stage) =>
    s === "upload" ? t("processing.uploading") : s === "queued" ? t("processing.waiting") : s === "engine" ? t("processing.loadingEngine")
      : s === "extract" ? t("processing.extracting") : s === "audio" ? t("processing.audio") : s === "ai" ? t("processing.ai")
      : isServer ? t("processing.uploaded") : t("processing.offline");

  if (tool.id === "qr.generate") {
    return <div class="card p-5 sm:p-6"><LocalNotice text={t("tool.localWeb")} /><QrGenerator t={t} /></div>;
  }

  const drop = (
    <div
      class={`rounded-3xl border-2 border-dashed p-8 sm:p-10 text-center transition-colors ${dragOver ? "border-primary bg-primary-container" : "border-primary/60 bg-primary-container/60"}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); e.dataTransfer?.files && addFiles(e.dataTransfer.files); }}
    >
      <span class="mx-auto mb-3 flex size-14 items-center justify-center rounded-2xl bg-primary text-on-primary"><Icon name="cloud_upload" class="size-7" /></span>
      <p class="font-display text-title-lg text-on-primary-container">{multiple ? t("tool.dropHere") : t("tool.dropHereOne")}</p>
      <p class="text-body-md text-muted mt-1">{multiple ? `${t("tool.maxFiles", { n: maxFiles })} · ` : ""}{t("tool.maxSize", { n: isServer ? 100 : CONFIG.localMaxMb })}</p>
      <button type="button" class="btn-primary mt-4" onClick={() => inputRef.current?.click()}>{multiple ? t("tool.choose") : t("tool.chooseOne")}</button>
      <input ref={inputRef} type="file" class="sr-only" multiple={multiple} accept={accept ?? acceptFor(tool)} onChange={(e) => { e.currentTarget.files && addFiles(e.currentTarget.files); e.currentTarget.value = ""; }} data-testid="file-input" />
    </div>
  );

  return (
    <div class="space-y-5">
      <LoginModal open={modal === "login"} onClose={() => setModal(null)} onDone={() => { setModal(null); run(); }} t={t} lang={lang} />
      <QuotaModal open={modal === "quota"} onClose={() => setModal(null)} onSignIn={() => setModal("login")} onRewarded={() => { setModal(null); run(); }} t={t} lang={lang} />
      <AiModal open={modal === "ai"} onClose={() => setModal(null)} onRewarded={() => { setModal(null); run(); }} t={t} lang={lang} />

      {phase === "select" && (
        <>
          {drop}
          {tool.id === "video.burn-subtitles" && <p class="text-center text-label-md text-muted">{t("burn.hint")}</p>}
          {tool.id === "ai.rewrite" && <PasteText t={t} onText={(s) => addFiles([new File([s], "text.txt", { type: "text/plain" })])} />}
          {tool.id === "qr.scan" && <QrScanner t={t} files={[]} />}
          {error && <ErrorBox t={t} error={error} />}
        </>
      )}

      {(phase === "ready" || phase === "error") && (
        <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div class="space-y-4 min-w-0">
            <FileList items={items} t={t} lang={lang} reorder={REORDER.has(tool.id)} onChange={setItems} onAdd={multiple && items.length < maxFiles ? () => inputRef.current?.click() : undefined} onChangeFile={() => inputRef.current?.click()} />
            <input ref={inputRef} type="file" class="sr-only" multiple={multiple} accept={accept ?? acceptFor(tool)} onChange={(e) => { e.currentTarget.files && addFiles(e.currentTarget.files); e.currentTarget.value = ""; }} data-testid="file-input" />
            {tool.id === "pdf.pages" && items[0] && <PageSelect file={items[0].file} t={t} selected={extra.pages ?? []} onChange={(p) => setExtra({ ...extra, pages: p })} />}
            {tool.id === "pdf.organize" && items[0] && <Organize file={items[0].file} t={t} order={extra.order ?? []} onChange={(o) => setExtra({ ...extra, order: o })} />}
            {tool.id === "pdf.annotate" && items[0] && <Annotate file={items[0].file} t={t} marks={extra.marks ?? []} onChange={(m) => setExtra((e) => ({ ...e, marks: m }))} />}
            {tool.id === "pdf.fill-form" && items[0] && <FormFill file={items[0].file} t={t} values={extra.form ?? {}} onChange={(v) => setExtra((e) => ({ ...e, form: v }))} onFields={(n) => setExtra((e) => ({ ...e, fields: n }))} />}
            {tool.id === "pdf.metadata" && items[0] && <MetaPanel file={items[0].file} t={t} lang={lang} onLoaded={(m) => setOpts((o) => ({ ...o, ...m }))} />}
            {tool.id === "image.redact" && items[0] && <Redact file={items[0].file} kind={items[0].kind} t={t} zones={extra.zones ?? []} effect={String(opts.effect)} onChange={(z) => setExtra((e) => ({ ...e, zones: z }))} />}
            {tool.id === "image.metadata" && items[0] && <MetadataView file={items[0].file} t={t} lang={lang} />}
            {tool.id === "file.info" && items[0] && <FileInfoView file={items[0].file} t={t} lang={lang} />}
            {tool.id === "qr.scan" && <QrScanner t={t} files={items.map((x) => x.file)} />}
          </div>
          {!AUTO_INFO.has(tool.id) && (
            <div class="card p-5 space-y-5 self-start lg:sticky lg:top-24">
              <div class={isServer ? "rounded-2xl bg-server-bg text-server-ink p-3 text-label-md flex gap-2" : "rounded-2xl bg-local-bg text-local-ink p-3 text-label-md flex gap-2"}>
                <Icon name={isServer ? "cloud_sync" : "verified_user"} class="size-4 mt-0.5" />{notice}
              </div>
              {tool.id === "pdf.sign" && items[0] && <Signature file={items[0].file} t={t} lang={lang} value={extra.signature} onChange={(s) => setExtra((e) => ({ ...e, signature: s }))} />}
              {tool.id === "pdf.watermark" && opts.kind === "image" && (
                <div>
                  <label class="label" for="logo">{t("annot.logo")}</label>
                  <input id="logo" type="file" accept="image/*,.heic" class="field" data-testid="logo" onChange={async (e) => { const f = e.currentTarget.files?.[0]; if (f) { const logo = await pickPng(f).catch(() => null); setExtra((x) => ({ ...x, logo })); if (!logo) setError({ code: "unsupported" }); } }} />
                  {extra.logo && <img src={extra.logo.url} alt="" class="mt-2 h-16 rounded border border-outline" />}
                </div>
              )}
              {Object.keys(tool.options).length > 0 && (
                <Options only={tool.id === "document.convert" && items[0]?.kind ? { to: documentTargets(items[0].kind.mime) } : tool.id === "ai.subtitles" && items[0] && !isVideo(items[0]) ? { output: ["srt"] } : undefined} tool={tool} t={t} value={opts} onChange={setOpts} extra={extra} setExtra={setExtra}
                  estimate={tool.id === "pdf.compress" && items[0] ? (lv) => formatBytes(items[0].file.size * ({ low: 0.7, recommended: 0.35, extreme: 0.15 } as Record<string, number>)[lv], lang) : undefined} />
              )}
              {tool.execution === "local_or_server" && (
                <label class="flex items-start gap-3 cursor-pointer rounded-2xl border border-outline p-3">
                  <input type="checkbox" class="size-5 mt-0.5 accent-[var(--color-primary)]" checked={useServer} onChange={(e) => setUseServer(e.currentTarget.checked)} />
                  <span><span class="block text-body-md font-semibold">{t("tool.useServer")}</span><span class="block text-label-sm text-muted">{t("tool.useServerHint")}</span></span>
                </label>
              )}
              {aiHint && <p class="text-label-md text-muted">{aiHint}</p>}
              {error && <ErrorBox t={t} error={error} />}
              <button type="button" class="btn-primary w-full text-title-md" disabled={!canRun()} onClick={run} data-testid="run">
                <Icon name={tool.icon ?? "bolt"} />{t(`tools.${tool.id}.name`)}
              </button>
            </div>
          )}
        </div>
      )}

      {phase === "processing" && (
        <div class="mx-auto max-w-lg space-y-4" aria-live="polite">
          <div class={`card p-6 ${isServer ? "bg-surface-low" : ""}`}>
            <div class="flex items-center justify-between mb-4">
              {isServer ? <Badge kind="server"><Icon name="cloud_sync" class="size-3.5" />{t("badge.server")}</Badge> : <Badge kind="local"><Icon name="mobile" class="size-3.5" />{t("processing.local")}</Badge>}
              {!isServer || progress.stage !== "queued" ? <span class="font-display text-headline-md text-primary">{Math.round(progress.ratio * 100)} %</span> : <span class="text-label-md text-server-ink font-semibold">{t("processing.queue", { n: progress.queue })}</span>}
            </div>
            <h2 class="font-display text-title-lg break-words">{t(`tools.${tool.id}.name`)}</h2>
            <p class="text-label-md text-muted mb-4 break-words">{items.length > 1 ? t("common.files", { n: items.length }) : items[0]?.file.name}{progress.label ? ` · ${progress.label}` : ""}</p>
            <Progress value={progress.ratio} tone={isServer ? "accent" : "primary"} />
            <div class="mt-3 flex justify-between text-label-md text-muted">
              <span>{stageText(progress.stage)}</span>
              {isServer && !aiServer && session.me && <span>{t("processing.quota", { left: Math.max(0, session.me.quotas.serverJobs.limit - session.me.quotas.serverJobs.used), max: session.me.quotas.serverJobs.limit })}</span>}
            </div>
            {isServer && <p class="mt-3 text-label-md text-muted">{aiServer ? notice : t("processing.server")}</p>}
          </div>
          <button type="button" class="btn-outline w-full" onClick={cancel}>{t("processing.cancel")}</button>
        </div>
      )}

      {phase === "done" && (
        <Result t={t} lang={lang} tool={tool} items={items} outputs={outputs} server={isServer} job={job} deleted={deleted} text={resultText} truncated={truncated}
          onDelete={async () => { if (job) { await deleteJob(job.id).catch(() => {}); setDeleted(true); } }} onAgain={reset} onMore={tool.id === "ai.ask" ? () => { setOpts((o) => ({ ...o, question: "" })); setPhase("ready"); } : undefined} />
      )}

      {phase === "error" && error && items.length === 0 && <ErrorBox t={t} error={error} />}
    </div>
  );
}

/** Coller un texte plutôt que choisir un fichier. */
function PasteText({ t, onText }: { t: ReturnType<typeof makeT>; onText: (s: string) => void }) {
  const [s, setS] = useState("");
  return (
    <div class="card p-4 space-y-3">
      <label class="label" for="paste">{t("rewrite.paste")}</label>
      <textarea id="paste" dir="auto" rows={6} maxLength={30_000} class="field" value={s} onInput={(e) => setS(e.currentTarget.value)} />
      <button type="button" class="btn-primary" disabled={!s.trim()} onClick={() => onText(s)} data-testid="use-text">{t("rewrite.use")}</button>
    </div>
  );
}

function LocalNotice({ text }: { text: string }) {
  return <div class="rounded-2xl bg-local-bg text-local-ink p-3 text-label-md flex gap-2 mb-5"><Icon name="verified_user" class="size-4 mt-0.5" />{text}</div>;
}

function ErrorBox({ t, error }: { t: ReturnType<typeof makeT>; error: { code: string; params?: Record<string, string | number> } }) {
  const key = error.code === "archive_password" ? "archive.needPassword" : `errors.${error.code}`;
  const msg = t(key, error.params);
  return <p role="alert" class="rounded-2xl bg-danger-bg text-danger-ink p-3 text-body-md flex gap-2"><Icon name="error" class="mt-0.5" />{msg === key ? t("errors.generic") : msg}</p>;
}

function FileList({ items, t, lang, reorder, onChange, onAdd, onChangeFile }: { items: Item[]; t: ReturnType<typeof makeT>; lang: LangCode; reorder: boolean; onChange: (i: Item[]) => void; onAdd?: () => void; onChangeFile: () => void }) {
  const drag = useRef<number | null>(null);
  const move = (a: number, b: number) => { if (b < 0 || b >= items.length) return; const n = [...items]; const [x] = n.splice(a, 1); n.splice(b, 0, x); onChange(n); };
  return (
    <div class="card divide-y divide-outline overflow-hidden">
      {items.map((it, i) => (
        <div class="flex items-center gap-3 p-3 sm:p-4" draggable={reorder} onDragStart={() => (drag.current = i)} onDragOver={(e) => reorder && e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (drag.current !== null) move(drag.current, i); drag.current = null; }}>
          {reorder && items.length > 1 && <Icon name="drag_indicator" class="text-muted cursor-grab" />}
          <span class="flex size-11 items-center justify-center rounded-2xl bg-accent-container text-accent shrink-0"><Icon name={iconFor(it.kind)} /></span>
          <div class="min-w-0 flex-1">
            <p class="font-display text-title-md truncate">{it.file.name}</p>
            <p class="text-label-md text-muted">{it.kind ? it.kind.ext.toUpperCase() : "?"} · {formatBytes(it.file.size, lang)}</p>
          </div>
          {reorder && items.length > 1 && (
            <div class="flex flex-col">
              <button type="button" class="p-0.5" aria-label="↑" onClick={() => move(i, i - 1)}><Icon name="keyboard_arrow_down" class="size-4 rotate-180" /></button>
              <button type="button" class="p-0.5" aria-label="↓" onClick={() => move(i, i + 1)}><Icon name="keyboard_arrow_down" class="size-4" /></button>
            </div>
          )}
          {items.length > 1
            ? <button type="button" class="rounded-full p-2 hover:bg-surface-low" aria-label={t("common.remove")} onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon name="close" /></button>
            : <button type="button" class="btn-ghost text-label-md" onClick={onChangeFile}>{t("common.change")}</button>}
        </div>
      ))}
      {onAdd && <button type="button" class="w-full p-3 text-primary font-semibold flex items-center justify-center gap-2 hover:bg-surface-low" onClick={onAdd}><Icon name="add" />{t("tool.addMore")}</button>}
    </div>
  );
}

function iconFor(k: Sniffed | null): string {
  const m = k?.mime ?? "";
  if (m === "application/pdf") return "picture_as_pdf";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "movie";
  if (m.startsWith("audio/")) return "graphic_eq";
  if (/zip|rar|7z|tar|gzip/.test(m)) return "folder_zip";
  return "description";
}

function Result({ t, lang, tool, items, outputs, server, job, deleted, text, truncated, onDelete, onAgain, onMore }: {
  t: ReturnType<typeof makeT>; lang: LangCode; tool: Tool; items: Item[]; outputs: OutFile[]; server: boolean; job: JobView | null; deleted: boolean;
  text: string | null; truncated: boolean; onDelete: () => void; onAgain: () => void; onMore?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (text === null) return;
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* presse-papiers refusé */ }
  };
  const inSize = items.reduce((a, x) => a + x.file.size, 0);
  const outSize = outputs.reduce((a, x) => a + x.blob.size, 0);
  const single = outputs.length === 1;
  const pct = inSize > 0 ? Math.round((1 - outSize / inSize) * 100) : 0;
  const showGain = single && /compress|strip-exif|form-photo/.test(tool.id) && pct > 0;
  const files = outputs.map((o) => new File([o.blob], o.name.split("/").pop()!, { type: o.blob.type }));
  const canShare = typeof navigator !== "undefined" && !!navigator.canShare && navigator.canShare({ files: files.slice(0, 10) });
  const saveAll = async () => {
    if (single) return download(outputs[0].blob, files[0].name);
    const { zipFiles } = await import("../../engines/pdf");
    const items_ = await Promise.all(outputs.map(async (o) => ({ name: o.name, bytes: new Uint8Array(await o.blob.arrayBuffer()) })));
    download(new Blob([zipFiles(items_, 0) as BlobPart], { type: "application/zip" }), `${baseName(items[0]?.file.name ?? "fileo")}.zip`);
  };
  const open = () => { const u = URL.createObjectURL(outputs[0].blob); window.open(u, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(u), 60_000); };
  const outMime = outputs[0]?.blob.type ?? "";
  const chain = single ? ALL_VISIBLE.filter((x) => x.id !== tool.id && x.platforms?.includes("web") && x.inputs.mime.includes(outMime) && (x.execution !== "server" || x.engine === "workers-ai")).slice(0, 4) : [];
  const ads = session.me ? session.me.ads : true;

  return (
    <div class="mx-auto max-w-2xl space-y-5" aria-live="polite">
      <div class="rounded-3xl bg-local-bg text-local-ink p-5 sm:p-6">
        <div class="flex items-center justify-between gap-3">
          <h2 class="font-display text-headline-md flex items-center gap-2"><Icon name="check_circle-fill" class="size-7" />{single ? t("result.ready") : t("result.readyMany", { n: outputs.length })}</h2>
          {showGain && <span class="rounded-full bg-surface text-local-ink px-3 py-1 font-semibold text-label-md">−{pct} %</span>}
        </div>
        {single && <p class="mt-2 font-display text-title-lg text-ink break-words">{files[0].name}</p>}
        <p class="mt-1 text-body-md flex items-center gap-2">
          {showGain && <><span class="line-through opacity-70">{formatBytes(inSize, lang)}</span><Icon name="arrow_forward" class="size-4 flip-rtl" /></>}
          <strong>{formatBytes(outSize, lang)}</strong>
          <span class="ms-auto">{tool.engine === "workers-ai" ? <Badge kind="ai">{t("badge.ai")}</Badge> : server ? <Badge kind="server">{t("result.serverBadge")}</Badge> : <Badge kind="local">{t("result.local")}</Badge>}</span>
        </p>
      </div>
      {text !== null && (
        <div class="card p-4 sm:p-5 space-y-3">
          <div class="flex items-center justify-between gap-3">
            <h3 class="font-display text-title-md">{t("result.text")}</h3>
            <button type="button" class="btn-outline !py-2" onClick={copy} data-testid="copy"><Icon name={copied ? "check" : "content_copy"} />{copied ? t("common.copied") : t("common.copy")}</button>
          </div>
          <pre data-testid="result-text" dir="auto" class="whitespace-pre-wrap break-words font-sans text-body-md max-h-[28rem] overflow-auto">{text}</pre>
          {truncated && <p class="text-label-md text-muted">{t("ai.textLimit", { n: (TEXT_LIMIT[tool.id] ?? 60_000).toLocaleString(lang) })}</p>}
        </div>
      )}
      <div class="grid grid-cols-3 gap-3">
        <button type="button" class="btn-primary flex-col !py-4" onClick={saveAll} data-testid="save"><Icon name="download" />{single ? t("result.save") : t("common.downloadAll")}</button>
        <button type="button" class="btn-outline flex-col !py-4" disabled={!canShare} onClick={() => navigator.share({ files: files.slice(0, 10) }).catch(() => {})}><Icon name="share" />{t("result.share")}</button>
        <button type="button" class="btn-outline flex-col !py-4" disabled={!single} onClick={open}><Icon name="open_in_new" />{t("result.open")}</button>
      </div>
      {!single && (
        <ul class="card divide-y divide-outline max-h-80 overflow-auto">
          {outputs.map((o, i) => (
            <li class="flex items-center gap-3 px-4 py-2.5">
              <span class="min-w-0 flex-1 truncate text-body-md">{o.name}</span>
              <span class="text-label-md text-muted">{formatBytes(o.blob.size, lang)}</span>
              <button type="button" class="rounded-full p-2 hover:bg-surface-low" aria-label={`${t("common.download")} ${o.name}`} onClick={() => download(o.blob, files[i].name)}><Icon name="download" /></button>
            </li>
          ))}
        </ul>
      )}
      {server && job && (
        <div class="flex flex-wrap items-center gap-3 text-label-md text-muted">
          {deleted ? <span>{t("result.deleted")}</span> : <button type="button" class="btn-ghost" onClick={onDelete}><Icon name="delete" />{t("result.deleteNow")}</button>}
        </div>
      )}
      {chain.length > 0 && (
        <div>
          <h3 class="font-display text-title-md mb-2">{t("result.chain")}</h3>
          <div class="card divide-y divide-outline overflow-hidden">
            {chain.map((c) => (
              <button type="button" class="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-low text-start" onClick={async () => { await putHandoff(files); location.href = toolUrl(lang, c); }}>
                <Icon name={c.icon ?? "bolt"} class="text-primary" />
                <span class="flex-1 font-display text-title-md">{t(`tools.${c.id}.name`)}</span>
                <Icon name="chevron_right" class="text-muted flip-rtl" />
              </button>
            ))}
          </div>
        </div>
      )}
      {onMore && <button type="button" class="btn-outline" onClick={onMore} data-testid="ask-again"><Icon name="add" />{t("ai.askAgain")}</button>}
      <button type="button" class="btn-ghost" onClick={onAgain}><Icon name="refresh" />{t("result.again")}</button>
      {ads && (
        <a href={localePath(lang, "/pricing/")} class="flex items-center gap-3 rounded-3xl bg-surface-low border border-outline p-4">
          <span class="flex-1"><span class="block text-label-sm text-muted">{t("result.adLabel")}</span><span class="block text-body-md font-semibold">{t("premium.title")} · {t("premium.headline")}</span></span>
          <span class="rounded-full bg-accent-container text-on-accent-container px-3 py-1 text-label-md font-semibold">{t("result.adSee")}</span>
        </a>
      )}
      {ads && CONFIG.adsenseClient && CONFIG.adsenseSlot && <AdSlot />}
    </div>
  );
}

/**
 * Bannière AdSense sous le résultat, jamais pendant le traitement. Le script adsbygoogle est chargé par la mise en page
 * (Layout.astro) avec la plateforme de consentement de Google (message RGPD), qui décide seule des annonces personnalisées.
 */
function AdSlot() {
  useEffect(() => {
    try { ((window as any).adsbygoogle = (window as any).adsbygoogle || []).push({}); } catch {}
  }, []);
  return <ins class="adsbygoogle block min-h-24" data-ad-client={CONFIG.adsenseClient} data-ad-slot={CONFIG.adsenseSlot} data-ad-format="auto" data-full-width-responsive="true" />;
}
