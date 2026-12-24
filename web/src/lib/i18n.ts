import { LANGS, DEFAULT_LANG, makeT, type Dict, type LangCode, type Lang } from "../../../packages/i18n/src/index.ts";
export { LANGS, DEFAULT_LANG, type LangCode, type Lang };

const eager = import.meta.glob<Dict>("../../../packages/i18n/locales/*.json", { eager: true, import: "default" });
const key = (c: string) => `../../../packages/i18n/locales/${c}.json`;

/** Côté Astro (build) : dictionnaire complet, synchrone. */
export function dictSync(lang: LangCode): Dict {
  return eager[key(lang)] ?? eager[key(DEFAULT_LANG)];
}
export function tFor(lang: LangCode) {
  return makeT(dictSync(lang), dictSync(DEFAULT_LANG));
}

export type T = ReturnType<typeof makeT>;

export function langInfo(lang: LangCode): Lang {
  return LANGS.find((l) => l.code === lang)!;
}

/** Chemin localisé : l'anglais est à la racine, les autres langues sous /<code>/. */
export function localePath(lang: LangCode, path = "/"): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return lang === DEFAULT_LANG ? p : `/${lang}${p}`;
}

/** Retire le préfixe de langue d'un chemin. */
export function stripLang(pathname: string): { lang: LangCode; rest: string } {
  const m = pathname.match(/^\/([a-z]{2})(\/.*|$)/);
  if (m && LANGS.some((l) => l.code === m[1])) return { lang: m[1] as LangCode, rest: m[2] || "/" };
  return { lang: DEFAULT_LANG, rest: pathname };
}

/** Paramètres de getStaticPaths pour toutes les langues ([...lang]). */
export function langParams() {
  return LANGS.map((l) => ({ params: { lang: l.code === DEFAULT_LANG ? undefined : l.code }, props: { lang: l.code } }));
}

/** Unités de taille propres à certaines langues (o/ko/Mo en français, Б/КБ/МБ en russe). */
const BYTE_UNITS: Partial<Record<LangCode, string[]>> = { fr: ["o", "ko", "Mo", "Go"], ru: ["Б", "КБ", "МБ", "ГБ"] };

export function formatBytes(n: number, lang: LangCode): string {
  const units = BYTE_UNITS[lang] ?? ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat(langInfo(lang).bcp47, { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 }).format(v)} ${units[i]}`;
}

/** Textes utiles aux outils interactifs (îlots) : on n'envoie pas tout le dictionnaire. */
const ISLAND_PREFIXES = ["common.", "badge.", "tool.", "opt.", "optv.", "errors.", "processing.", "result.", "modal.", "sign.", "annot.", "redact.", "form.", "rewrite.", "combine.", "burn.", "doc.", "qr.", "info.", "meta.", "archive.", "tools.", "settings.signIn", "settings.unlockServer", "settings.credits", "file.", "web.drop", "web.select", "home.", "premium.title", "premium.headline", "ai.", "auth."];
export function islandStrings(lang: LangCode, extra: string[] = []): Dict {
  const d = { ...dictSync(DEFAULT_LANG), ...dictSync(lang) };
  const prefixes = [...ISLAND_PREFIXES, ...extra];
  return Object.fromEntries(Object.entries(d).filter(([k]) => prefixes.some((p) => k.startsWith(p))));
}
