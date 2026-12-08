// Copie le catalogue et les traductions partagés dans les assets de l'app Flutter.
import { cpSync, mkdirSync, readdirSync } from "node:fs";
const root = new URL("../", import.meta.url).pathname;
mkdirSync(`${root}app/assets/catalog`, { recursive: true });
mkdirSync(`${root}app/assets/i18n`, { recursive: true });
cpSync(`${root}packages/catalog/tools.json`, `${root}app/assets/catalog/tools.json`);
const files = readdirSync(`${root}packages/i18n/locales`).filter((f) => f.endsWith(".json"));
for (const f of files) cpSync(`${root}packages/i18n/locales/${f}`, `${root}app/assets/i18n/${f}`);
console.log(`catalogue + ${files.length} langues copiés dans app/assets`);
