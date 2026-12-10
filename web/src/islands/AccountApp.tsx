import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { makeT, type Dict } from "../../../packages/i18n/src/index.ts";
import { CONFIG } from "../lib/config";
import { deleteAccount, fetchMe, redeemPromo, renderGoogleButton, session, signInGoogle, signOut, type Me } from "../lib/api";
import { langInfo, localePath, type LangCode } from "../lib/i18n";
import { LoginModal } from "./Modals";
import { Icon } from "./ui";

/** Rouvre le choix publicitaire : message RGPD de Google quand AdSense est actif, sinon notre bandeau. */
function reopenConsent() {
  const fc = (window as any).googlefc;
  if (fc?.showRevocationMessage) { (fc.callbackQueue = fc.callbackQueue || []).push(() => fc.showRevocationMessage()); return; }
  try { localStorage.removeItem("fileo.consent"); } catch {}
  location.reload();
}

export default function AccountApp({ lang, strings }: { lang: LangCode; strings: Dict }) {
  const t = useMemo(() => makeT(strings, strings), [strings]);
  const [me, setMe] = useState<Me | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [login, setLogin] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const gBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchMe().then(setMe).catch(() => {}).finally(() => setLoaded(true));
    return session.subscribe(setMe);
  }, []);
  useEffect(() => {
    if (me?.kind === "google" || !gBox.current || !CONFIG.googleClientId) return;
    renderGoogleButton(gBox.current, langInfo(lang).bcp47, async (tok) => { await signInGoogle(tok).catch(() => setMsg("generic")); }).catch(() => {});
  }, [me?.kind, loaded]);

  const remove = async () => {
    if (!confirm(t("settings.deleteConfirm"))) return;
    try { await deleteAccount(); setMsg("settings.deleted"); } catch (e: any) { setMsg(`errors.${e?.code ?? "generic"}`); }
  };
  const [promo, setPromo] = useState("");
  const applyPromo = async (e: Event) => {
    e.preventDefault();
    if (!promo.trim()) return;
    try { await redeemPromo(promo.trim()); setPromo(""); setMsg("settings.promoOk"); } catch (err: any) { setMsg(`errors.${err?.code ?? "generic"}`); }
  };
  const initials = (me?.email ?? "?").slice(0, 2).toUpperCase();
  const left = me ? Math.max(0, me.quotas.serverJobs.limit - me.quotas.serverJobs.used) : 0;

  return (
    <div class="space-y-6">
      <LoginModal open={login} onClose={() => setLogin(false)} onDone={() => setLogin(false)} t={t} lang={lang} />
      <div class="card p-5 flex items-center gap-4">
        <span class="flex size-12 items-center justify-center rounded-full bg-primary-container text-on-primary-container font-display font-bold">{me ? initials : <Icon name="account_circle" />}</span>
        <div class="flex-1 min-w-0">
          <p class="font-display text-title-lg truncate">{me ? (me.email ?? t("settings.guest")) : t("settings.notSignedIn")}</p>
          {me && <p class="text-label-md text-muted">{t(`plan.${me.plan}`)} · {t("settings.serverToday", { left, max: me.quotas.serverJobs.limit })}</p>}
        </div>
        {me && me.plan !== "premium" && me.plan !== "lifetime" && <a href={localePath(lang, "/pricing/")} class="rounded-full bg-accent-container text-on-accent-container px-3 py-1 text-label-md font-semibold">{t("nav.premium")}</a>}
      </div>
      {(!me || me.kind !== "google") && (
        <div class="space-y-3">
          <div ref={gBox} class="min-h-11" />
          {!CONFIG.googleClientId && !me && <button type="button" class="btn-primary" onClick={() => setLogin(true)}>{t("nav.login")}</button>}
        </div>
      )}
      {me && me.plan !== "premium" && me.plan !== "lifetime" && (
        <form class="card p-4 flex flex-wrap items-center gap-3" onSubmit={applyPromo}>
          <Icon name="workspace_premium" class="text-primary" />
          <label class="flex-1 min-w-48">
            <span class="sr-only">{t("settings.promo")}</span>
            <input class="w-full rounded-full border border-outline bg-surface px-4 py-2 uppercase" value={promo} onInput={(e) => setPromo((e.target as HTMLInputElement).value)} placeholder={t("settings.promo")} autocomplete="off" autocapitalize="characters" spellcheck={false} />
          </label>
          <button type="submit" class="btn-outline px-5 py-2">{t("settings.promoApply")}</button>
        </form>
      )}
      <section>
        <h2 class="text-label-md text-muted uppercase tracking-wide mb-2">{t("settings.appearance")}</h2>
        <div class="card divide-y divide-outline">
          <details class="p-4">
            <summary class="cursor-pointer list-none flex items-center gap-3"><Icon name="translate" class="text-primary" /><span class="flex-1 font-display text-title-md">{t("settings.language")}</span><span class="text-primary font-semibold">{langInfo(lang).native}</span></summary>
            <p class="text-label-md text-muted mt-1">{t("settings.languagesCount", { n: 15 })}</p>
          </details>
        </div>
      </section>
      <section>
        <h2 class="text-label-md text-muted uppercase tracking-wide mb-2">{t("settings.privacy")}</h2>
        <div class="card divide-y divide-outline">
          <button type="button" class="w-full flex items-center gap-3 p-4 text-start" onClick={reopenConsent}>
            <Icon name="cookie" class="text-primary" /><span class="flex-1 font-display text-title-md">{t("settings.adConsent")}</span><Icon name="chevron_right" class="flip-rtl text-muted" />
          </button>
          <a class="flex items-center gap-3 p-4" href={localePath(lang, "/legal/privacy/")}><Icon name="shield_lock" class="text-primary" /><span class="flex-1 font-display text-title-md">{t("settings.privacyPolicy")}</span><Icon name="chevron_right" class="flip-rtl text-muted" /></a>
        </div>
      </section>
      {me && (
        <div class="flex flex-col gap-3">
          <button type="button" class="btn-outline" onClick={() => { signOut(); setMe(null); }}><Icon name="logout" />{t("settings.signOut")}</button>
          <button type="button" class="btn !bg-danger-bg !text-danger-ink px-5 py-4" onClick={remove}><Icon name="delete" />{t("settings.deleteAccount")}</button>
        </div>
      )}
      {msg && <p role="status" class="rounded-2xl bg-surface-low p-3 text-body-md">{t(msg)}</p>}
    </div>
  );
}
