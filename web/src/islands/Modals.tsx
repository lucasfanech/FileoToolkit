import { useEffect, useRef, useState } from "preact/hooks";
import { renderGoogleButton, signInGoogle, signInGuest, turnstileToken, session } from "../lib/api";
import { CONFIG, playStoreUrl } from "../lib/config";
import { localePath, langInfo, type LangCode, type T } from "../lib/i18n";
import { Icon, Modal } from "./ui";
import { EmailAuth } from "./EmailAuth";
import { emailAuthAvailable } from "../lib/firebase";
import { watchRewarded, webRewardAvailable } from "../lib/rewarded";

/** Bouton « Débloquer 1 tâche serveur » : vidéo Ad Manager, puis +1 crédit (24 h). Masqué sans bloc configuré, sans session ou en Premium. */
export function RewardButton({ t, label, onRewarded, class: cls = "" }: { t: T; label?: string; onRewarded?: () => void; class?: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const me = session.me;
  if (!webRewardAvailable() || !me || !me.ads) return null;
  const go = async () => {
    setBusy(true); setMsg(null);
    try {
      await watchRewarded();
      setMsg({ ok: true, text: t("settings.credits", { n: session.me?.quotas.rewardCredits ?? 1 }) });
      onRewarded?.();
    } catch (e: any) {
      const code = e?.code === "reward_limit" || e?.code === "reward_unavailable" ? e.code : e?.code === "network" ? "network" : "reward_closed";
      setMsg({ ok: false, text: t(`errors.${code}`) });
    } finally { setBusy(false); }
  };
  return (
    <div class={cls}>
      <button type="button" class="btn-outline w-full inline-flex items-center justify-center gap-2" disabled={busy} onClick={go} data-testid="reward">
        <Icon name="play_circle" class="size-5" />{busy ? t("modal.reward.wait") : (label ?? t("settings.unlockServer"))}
      </button>
      {msg && <p class={`text-label-md mt-2 text-center ${msg.ok ? "text-muted" : "text-danger-ink"}`} role="status">{msg.text}</p>}
    </div>
  );
}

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

/** Quota serveur atteint : vidéo récompensée (si Ad Manager est configuré), connexion Google ou Premium. */
export function QuotaModal({ open, onClose, onSignIn, onRewarded, t, lang }: { open: boolean; onClose: () => void; onSignIn: () => void; onRewarded?: () => void; t: T; lang: LangCode }) {
  const me = session.me;
  const used = me?.quotas.serverJobs.used ?? 1, max = me?.quotas.serverJobs.limit ?? 1;
  return (
    <Modal open={open} onClose={onClose} title={t("modal.reward.title")} label={t("common.close")}>
      <div class="flex gap-3 items-center mb-4">
        <span class="rounded-2xl bg-accent-container text-accent p-3"><Icon name="play_circle" class="size-7" /></span>
        <p class="text-label-md text-muted">{t("modal.reward.sub", { used, max })}</p>
      </div>
      {webRewardAvailable() ? <RewardButton t={t} label={t("modal.reward.watch")} onRewarded={onRewarded} class="mb-3" /> : <p class="text-body-md mb-4">{t("modal.reward.webNote")}</p>}
      <div class="grid gap-3 sm:grid-cols-2">
        {me?.kind !== "google" && <button type="button" class="btn-primary" onClick={onSignIn}>{t("settings.signIn")}</button>}
        <a class="btn !bg-accent-container !text-on-accent-container px-5 py-3" href={localePath(lang, "/pricing/")}>{t("modal.reward.premium")}</a>
      </div>
    </Modal>
  );
}

/** Fonction IA : Premium, une vidéo récompensée sur le web (si configurée), ou l'app Android. */
export function AiModal({ open, onClose, onRewarded, t, lang }: { open: boolean; onClose: () => void; onRewarded?: () => void; t: T; lang: LangCode }) {
  const video = webRewardAvailable() && !!session.me?.ads;
  return (
    <Modal open={open} onClose={onClose} title={t("modal.ai.title")} label={t("common.close")}>
      <p class="text-body-md text-muted mb-5">{t(video ? "modal.ai.webSubVideo" : "modal.ai.webSub")}</p>
      {video && <RewardButton t={t} label={t("modal.reward.watch")} onRewarded={onRewarded} class="mb-3" />}
      <div class="grid gap-3 sm:grid-cols-2">
        <a class="btn-primary" href={localePath(lang, "/pricing/")}>{t("modal.reward.premium")}</a>
        <a class="btn-outline" href={playStoreUrl(lang, "ai-modal")} rel="noopener">{t("tool.getApp")}</a>
      </div>
    </Modal>
  );
}
