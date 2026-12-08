// Copie dans public/vendor les moteurs WebAssembly chargés à la demande (jamais au chargement de la page).
import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);
const out = new URL("../public/vendor/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const pkg = (name) => dirname(require.resolve(`${name}/package.json`));
const copies = [
  [join(pkg("libarchive.js"), "dist/worker-bundle.js"), "libarchive/worker-bundle.js"],
  [join(pkg("libarchive.js"), "dist/libarchive.wasm"), "libarchive/libarchive.wasm"],
  [join(pkg("@neslinesli93/qpdf-wasm"), "dist/qpdf.wasm"), "qpdf/qpdf.wasm"],
  [join(pkg("pdfjs-dist"), "build/pdf.worker.min.mjs"), "pdfjs/pdf.worker.min.mjs"],
];
for (const dir of ["wasm", "cmaps", "standard_fonts"]) copies.push([join(pkg("pdfjs-dist"), dir), `pdfjs/${dir}`]);
for (const [from, to] of copies) {
  mkdirSync(dirname(join(out, to)), { recursive: true });
  cpSync(from, join(out, to), { recursive: true });
}
console.log(`moteurs copiés dans public/vendor (${copies.length})`);
