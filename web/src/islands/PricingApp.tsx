import { useEffect, useMemo, useState } from "preact/hooks";
import { makeT, type Dict } from "../../../packages/i18n/src/index.ts";
import { CONFIG } from "../lib/config";
import { fetchMe, session, type Me } from "../lib/api";
import { langInfo, localePath, type LangCode } from "../lib/i18n";
import { LoginModal } from "./Modals";
import { Icon } from "./ui";

type PlanId = "yearly" | "monthly" | "lifetime";
const DEFAULT_PRICES: Record<PlanId, number> = { yearly: 29.99, monthly: 3.99, lifetime: 59.99 };
const RC_PACKAGE: Record<PlanId, string> = { yearly: "$rc_annual", monthly: "$rc_monthly", lifetime: "$rc_lifetime" };

/** Offre Premium sur le web : RevenueCat Web Billing (Stripe), même droit « premium » que sur Android. */
export default function PricingApp({ lang, strings }: { lang: LangCode; strings: Dict }) {
  const t = useMemo(() => makeT(strings, strings), [strings]);
  const [plan, setPlan] = useState<PlanId>("yearly");
  const [me, setMe] = useState<Me | null>(session.me);
  const [prices, setPrices] = useState<Record<PlanId, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [login, setLogin] = useState(false);
  const fmt = (n: number) => new Intl.NumberFormat(langInfo(lang).bcp47, { style: "currency", currency: "EUR" }).format(n);

  useEffect(() => { fetchMe().then(setMe).catch(() => {}); return session.subscribe(setMe); }, []);
  useEffect(() => {
    if (!CONFIG.revenueCatWebKey || !me || me.kind !== "google") return;
    (async () => {
      try {
        const { Purchases } = await import("@revenuecat/purchases-js");
        const p = Purchases.isConfigured() ? Purchases.getSharedInstance() : Purchases.configure({ apiKey: CONFIG.revenueCatWebKey, appUserId: me.id });
        const off = (await p.getOfferings()).current;
        if (!off) return;
        const get = (id: PlanId) => off.availablePackages.find((x) => x.identifier === RC_PACKAGE[id])?.webBillingProduct.currentPrice.formattedPrice;
        setPrices({ yearly: get("yearly") ?? fmt(DEFAULT_PRICES.yearly), monthly: get("monthly") ?? fmt(DEFAULT_PRICES.monthly), lifetime: get("lifetime") ?? fmt(DEFAULT_PRICES.lifetime) });
      } catch { /* prix par défaut */ }
    })();
  }, [me?.id]);

  const price = (id: PlanId) => prices?.[id] ?? fmt(DEFAULT_PRICES[id]);
  const paid = me && (me.plan === "premium" || me.plan === "lifetime");

  const buy = async () => {
    setMsg(null);
    if (!me || me.kind !== "google") { setLogin(true); return; }
    if (!CONFIG.revenueCatWebKey) { setMsg(t("premium.unavailable")); return; }
    setBusy(true);
    try {
      const { Purchases } = await import("@revenuecat/purchases-js");
      const p = Purchases.isConfigured() ? Purchases.getSharedInstance() : Purchases.configure({ apiKey: CONFIG.revenueCatWebKey, appUserId: me.id });
      const off = (await p.getOfferings()).current;
      const pkg = off?.availablePackages.find((x) => x.identifier === RC_PACKAGE[plan]);
      if (!pkg) throw new Error("no package");
      await p.purchase({ rcPackage: pkg, selectedLocale: lang });
      // Le droit arrive par webhook RevenueCat → API ; on relit le compte.
      for (let i = 0; i < 10; i++) { const m = await fetchMe(); if (m && m.plan !== "free" && m.plan !== "guest") break; await new Promise((r) => setTimeout(r, 1500)); }
    } catch (e: any) {
      if (e?.errorCode !== 1) setMsg(t("premium.unavailable")); // 1 = annulé par l'utilisateur
    } finally { setBusy(false); }
  };

  const card = (id: PlanId, title: string, note: string, right: string, badge?: string) => (
    <label class={`flex items-center gap-3 rounded-3xl border p-5 cursor-pointer transition-colors ${plan === id ? "border-2 border-primary bg-primary-container" : "border-outline bg-surface hover:bg-surface-low"}`}>
      <input type="radio" name="plan" class="sr-only" checked={plan === id} onChange={() => setPlan(id)} />
      <span class="flex-1">
        <span class="flex items-center gap-2 font-display text-title-lg">{title}{badge && <span class="rounded-full bg-primary text-on-primary px-2 py-0.5 text-label-sm">{badge}</span>}</span>
        <span class="block text-label-md text-muted">{note}</span>
      </span>
      <span class="font-display text-title-lg text-end">{right}</span>
    </label>
  );

  if (paid) return <div class="card p-6 text-center"><Icon name="workspace_premium" class="size-10 text-accent mx-auto" /><p class="mt-3 font-display text-title-lg">{t("premium.active")}</p></div>;

  return (
    <div class="space-y-3">
      <LoginModal open={login} onClose={() => setLogin(false)} onDone={() => { setLogin(false); fetchMe().then(setMe); }} t={t} lang={lang} />
      {card("yearly", t("premium.yearly"), t("premium.yearlyNote", { price: fmt(DEFAULT_PRICES.yearly / 12) }), t("premium.perYear", { price: price("yearly") }), "−37 %")}
      {card("monthly", t("premium.monthly"), t("premium.monthlyNote"), t("premium.perMonth", { price: price("monthly") }))}
      {card("lifetime", t("premium.lifetime"), t("premium.lifetimeNote"), price("lifetime"))}
      {(!me || me.kind !== "google") && <p class="text-label-md text-muted">{t("premium.signInFirst")}</p>}
      {msg && <p role="alert" class="rounded-2xl bg-danger-bg text-danger-ink p-3 text-body-md">{msg}</p>}
      <button type="button" class="btn-primary w-full text-title-md !py-4" disabled={busy} onClick={buy}>{t("premium.continue")}</button>
      <p class="text-center text-label-md text-muted"><a class="underline" href={localePath(lang, "/legal/terms/")}>{t("premium.terms")}</a></p>
    </div>
  );
}
