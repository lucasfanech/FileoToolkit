// Vérifie que chaque langue a toutes les clés de l'anglais et les mêmes {paramètres}.
import { readFileSync, readdirSync } from "node:fs";
const dir = new URL("../locales/", import.meta.url);
const en = JSON.parse(readFileSync(new URL("en.json", dir)));
const params = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
let bad = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const d = JSON.parse(readFileSync(new URL(f, dir)));
  const missing = Object.keys(en).filter((k) => !(k in d));
  const extra = Object.keys(d).filter((k) => !(k in en));
  const wrong = Object.keys(en).filter((k) => k in d && params(en[k]) !== params(d[k]));
  if (missing.length || extra.length || wrong.length) {
    bad++;
    console.log(`${f}: ${missing.length} manquantes, ${extra.length} en trop, ${wrong.length} paramètres différents`);
    for (const k of [...missing, ...extra, ...wrong].slice(0, 10)) console.log("   ", k);
  }
}
console.log(bad ? `${bad} fichier(s) à corriger` : "Toutes les langues sont complètes.");
process.exit(bad ? 1 : 0);
