/**
 * Langues de Fileo Toolkit : les 15 langues les plus parlées dans le monde
 * (locuteurs natifs et seconds, Ethnologue 2025), hors pidgin nigérian sans
 * forme écrite standard, remplacé par le turc et le vietnamien.
 * Même liste pour le site et l'app Android.
 */
export interface Lang {
  code: LangCode;
  /** Nom dans la langue elle-même. */
  native: string;
  /** Nom anglais, pour les outils et le référencement. */
  english: string;
  dir: "ltr" | "rtl";
  /** Balise BCP 47 utilisée par hreflang et Intl. */
  bcp47: string;
}

export type LangCode =
  | "en" | "zh" | "hi" | "es" | "fr" | "ar" | "bn" | "pt"
  | "ru" | "ur" | "id" | "de" | "ja" | "tr" | "vi";

export const LANGS: Lang[] = [
  { code: "en", native: "English", english: "English", dir: "ltr", bcp47: "en" },
  { code: "zh", native: "中文", english: "Chinese", dir: "ltr", bcp47: "zh-Hans" },
  { code: "hi", native: "हिन्दी", english: "Hindi", dir: "ltr", bcp47: "hi" },
  { code: "es", native: "Español", english: "Spanish", dir: "ltr", bcp47: "es" },
  { code: "fr", native: "Français", english: "French", dir: "ltr", bcp47: "fr" },
  { code: "ar", native: "العربية", english: "Arabic", dir: "rtl", bcp47: "ar" },
  { code: "bn", native: "বাংলা", english: "Bengali", dir: "ltr", bcp47: "bn" },
  { code: "pt", native: "Português", english: "Portuguese", dir: "ltr", bcp47: "pt" },
  { code: "ru", native: "Русский", english: "Russian", dir: "ltr", bcp47: "ru" },
  { code: "ur", native: "اردو", english: "Urdu", dir: "rtl", bcp47: "ur" },
  { code: "id", native: "Bahasa Indonesia", english: "Indonesian", dir: "ltr", bcp47: "id" },
  { code: "de", native: "Deutsch", english: "German", dir: "ltr", bcp47: "de" },
  { code: "ja", native: "日本語", english: "Japanese", dir: "ltr", bcp47: "ja" },
  { code: "tr", native: "Türkçe", english: "Turkish", dir: "ltr", bcp47: "tr" },
  { code: "vi", native: "Tiếng Việt", english: "Vietnamese", dir: "ltr", bcp47: "vi" },
];

export const DEFAULT_LANG: LangCode = "en";
export const LANG_CODES = LANGS.map((l) => l.code);

export type Dict = Record<string, string>;

export function isLang(x: unknown): x is LangCode {
  return typeof x === "string" && (LANG_CODES as string[]).includes(x);
}

/** Remplace {nom} par params.nom. */
export function format(s: string, params?: Record<string, string | number>): string {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

/** Traducteur avec repli sur l'anglais, puis sur la clé. */
export function makeT(dict: Dict, fallback: Dict) {
  return (key: string, params?: Record<string, string | number>) =>
    format(dict[key] ?? fallback[key] ?? key, params);
}

/** Choisit la meilleure langue parmi celles du navigateur ou du système. */
export function pickLang(preferred: readonly string[]): LangCode {
  for (const p of preferred) {
    const base = p.toLowerCase().split(/[-_]/)[0];
    if (isLang(base)) return base;
  }
  return DEFAULT_LANG;
}
