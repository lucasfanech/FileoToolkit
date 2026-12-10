import { useEffect, useRef, useState } from "preact/hooks";
import { renderGoogleButton, signInGoogle, signInGuest, turnstileToken, session } from "../lib/api";
import { CONFIG } from "../lib/config";
import { localePath, langInfo, type LangCode, type T } from "../lib/i18n";
import { Icon, Modal } from "./ui";
import { EmailAuth } from "./EmailAuth";
import { emailAuthAvailable } from "../lib/firebase";

/** Connexion requise pour un outil serveur : Google, ou invité (1 par jour, Turnstile). */
export function LoginModal({ open, onClose, onDone, t, lang }: { open: boolean; onClose: () => void; onDone: () => void; t: T; lang: LangCode }) {
  const gBox = useRef<HTMLDivElement>(null);
  const tsBox = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hasGoogle, setHasGoogle] = useState(!!CONFIG.googleClientId);
  useEffect(() => {
    if (!open || !gBox.current) return;
    renderGoogleButton(gBox.current, langInfo(lang).bcp47, async (idToken) => {
      setBusy(true);
      try { await signInGoogle(idToken); onDone(); } catch (e: any) { setErr(e?.code ?? "generic"); } finally { setBusy(false); }
    }).then(setHasGoogle).catch(() => setHasGoogle(false));
  }, [open]);
  const guest = async () => {
    setBusy(true); setErr(null);
    try {
      const token = await turnstileToken(tsBox.current!);
      await signInGuest(token);
      onDone();
    } catch (e: any) { setErr(e?.code ?? "generic"); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={t("modal.login.title")} label={t("common.close")}>
      <p class="text-body-md text-muted mb-5">{t("modal.login.sub")}</p>
      <div class="space-y-3">
        {hasGoogle && <div ref={gBox} class="flex justify-center min-h-11" />}
        {emailAuthAvailable() && (
          <details class="rounded-2xl border border-outline p-3">
            <summary class="cursor-pointer font-semibold text-center">{t("modal.login.email")}</summary>
            <div class="pt-3"><EmailAuth t={t} lang={lang} onDone={onDone} /></div>
          </details>
        )}
        <button type="button" class="btn-outline w-full" disabled={busy} onClick={guest}>{t("modal.login.guest")}</button>
        <div ref={tsBox} class="flex justify-center" />
        {err && <p class="text-label-md text-danger-ink">{t(`errors.${err}`)}</p>}
      </div>
    </Modal>
  );
}

/** Quota serveur atteint. Sur le web, pas de vidéo récompensée : connexion Google ou Premium. */
export function QuotaModal({ open, onClose, onSignIn, t, lang }: { open: boolean; onClose: () => void; onSignIn: () => void; t: T; lang: LangCode }) {
  const me = session.me;
  const used = me?.quotas.serverJobs.used ?? 1, max = me?.quotas.serverJobs.limit ?? 1;
  return (
    <Modal open={open} onClose={onClose} title={t("modal.reward.title")} label={t("common.close")}>
      <div class="flex gap-3 items-center mb-4">
        <span class="rounded-2xl bg-accent-container text-accent p-3"><Icon name="play_circle" class="size-7" /></span>
        <p class="text-label-md text-muted">{t("modal.reward.sub", { used, max })}</p>
      </div>
      <p class="text-body-md mb-4">{t("modal.reward.webNote")}</p>
      <div class="grid gap-3 sm:grid-cols-2">
        {me?.kind !== "google" && <button type="button" class="btn-primary" onClick={onSignIn}>{t("settings.signIn")}</button>}
        <a class="btn !bg-accent-container !text-on-accent-container px-5 py-3" href={localePath(lang, "/pricing/")}>{t("modal.reward.premium")}</a>
      </div>
    </Modal>
  );
}

/** Fonction IA : Premium sur le web, ou l'app Android avec une vidéo. */
export function AiModal({ open, onClose, t, lang }: { open: boolean; onClose: () => void; t: T; lang: LangCode }) {
  return (
    <Modal open={open} onClose={onClose} title={t("modal.ai.title")} label={t("common.close")}>
      <p class="text-body-md text-muted mb-5">{t("modal.ai.webSub")}</p>
      <div class="grid gap-3 sm:grid-cols-2">
        <a class="btn-primary" href={localePath(lang, "/pricing/")}>{t("modal.reward.premium")}</a>
        <a class="btn-outline" href={CONFIG.playStoreUrl || localePath(lang, "/android/")}>{t("tool.getApp")}</a>
      </div>
    </Modal>
  );
}
