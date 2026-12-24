// Génère src/lib/icons.ts : uniquement les icônes Material Symbols utilisées (catalogue + interface).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);
const root = join(dirname(require.resolve("@material-symbols/svg-400/package.json")), "outlined");
const catalog = JSON.parse(readFileSync(new URL("../../packages/catalog/tools.json", import.meta.url)));
const ui = `home grid_view history settings search upload_file photo_camera translate workspace_premium arrow_back arrow_forward close
star check_circle download share open_in_new chevron_right verified_user mobile cloud_upload add_photo_alternate delete lock
play_circle cloud_sync add drag_indicator rotate_left rotate_right content_copy check error info keyboard_arrow_down menu dark_mode light_mode
logout login account_circle qr_code_scanner android cloud_done schedule folder link map draw keyboard upload image picture_as_pdf refresh
select_all deselect description movie graphic_eq folder_zip background_replace gavel cookie mail shield_lock bolt devices language wand_stars ink_highlighter approval text_fields`.split(/\s+/);
const FILLED = new Set(["star", "check_circle", "home", "grid_view", "history", "settings", "play_circle", "verified_user", "error", "info"]);
const names = [...new Set([...ui, ...catalog.tools.map((t) => t.icon).filter(Boolean)])].sort();
const out = {};
for (const n of names) {
  const svg = readFileSync(join(root, `${n}.svg`), "utf8");
  out[n] = [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join(" ");
  const fill = join(root, `${n}-fill.svg`);
  if (FILLED.has(n)) try { out[`${n}-fill`] = [...readFileSync(fill, "utf8").matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join(" "); } catch {}
}
writeFileSync(new URL("../src/lib/icons.ts", import.meta.url),
  `// Généré par scripts/icons.mjs : ne pas modifier à la main.\n// Material Symbols Outlined (Apache 2.0), viewBox 0 -960 960 960.\nexport const ICONS: Record<string, string> = ${JSON.stringify(out, null, 0)};\n`);
console.log(`${Object.keys(out).length} icônes`);
