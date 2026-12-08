import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGS, format, makeT, pickLang } from "../src/index.js";

const load = (c: string) => JSON.parse(readFileSync(new URL(`../locales/${c}.json`, import.meta.url), "utf8"));
const en = load("en");
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

describe("langues", () => {
  it("compte 15 langues dont 2 de droite à gauche", () => {
    expect(LANGS).toHaveLength(15);
    expect(LANGS.filter((l) => l.dir === "rtl").map((l) => l.code)).toEqual(["ar", "ur"]);
  });

  for (const l of LANGS) {
    it(`${l.code} : toutes les clés, mêmes paramètres, aucun texte vide`, () => {
      const d = load(l.code);
      expect(Object.keys(d).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) {
        expect(params(d[k]), `${l.code} ${k}`).toBe(params(en[k]));
        expect(d[k].trim().length, `${l.code} ${k}`).toBeGreaterThan(0);
      }
    });
  }

  it("remplace les paramètres et retombe sur l'anglais", () => {
    expect(format("{n} pages", { n: 3 })).toBe("3 pages");
    const t = makeT({ a: "A" }, { a: "x", b: "B {n}" });
    expect(t("a")).toBe("A");
    expect(t("b", { n: 2 })).toBe("B 2");
    expect(t("zzz")).toBe("zzz");
  });

  it("choisit la langue du navigateur", () => {
    expect(pickLang(["fr-FR", "en"])).toBe("fr");
    expect(pickLang(["pt-BR"])).toBe("pt");
    expect(pickLang(["it-IT"])).toBe("en");
  });
});
