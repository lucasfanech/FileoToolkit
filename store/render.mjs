#!/usr/bin/env node
// Visuels Play Store de Fileo à partir des captures brutes (store/raw/<appareil>/<langue>/).
// Style propre à Fileo (moderne, épuré) ; même arborescence de sortie que le skill store-screenshots :
//   store/play/<langue>/<phone|tablet>/<n>-<clé>.jpg, store/play/<langue>/feature-graphic.jpg, store/play/icon-512.png
//
//   node store/render.mjs [store/mockups.config.json] [filtre: phone-fr | tablet-fr | feature-fr]
// Nécessite Playwright (Chromium).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
// Playwright installé dans le projet ou globalement (NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright');

const cwd = process.cwd();
const C = JSON.parse(readFileSync(resolve(cwd, process.argv[2] || 'store/mockups.config.json'), 'utf8'));
const only = process.argv[3];
const P = (p) => resolve(cwd, p);
const url = (p) => 'file://' + P(p);
const T = C.theme;
const RAW = C.raw, OUT = P(C.out);

const DEV = {
  phone: { w: 1080, h: 1920, frameW: 780, top: 470, title: 104, sub: 36, radius: 84, bezel: 18, chip: 34, ...C.devices.phone },
  tablet: { w: 1440, h: 2560, frameW: 1120, top: 620, title: 132, sub: 46, radius: 64, bezel: 22, chip: 44, ...C.devices.tablet },
};
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
// Polices : celles de l'app, puis des polices de secours pour les écritures qu'elles ne couvrent pas
// (cyrillique via Inter, arabe/ourdou, devanagari, bengali, chinois, japonais). Les Noto sont téléchargées
// dans store/.fonts par store/fetch-fonts.sh (non versionnées) ; absentes, Chromium choisit seul.
const FALLBACK = { arabic: 'NotoSansArabic', deva: 'NotoSansDevanagari', beng: 'NotoSansBengali', sc: 'NotoSansSC', jp: 'NotoSansJP' };
const fontFaces = `@font-face{font-family:D;src:url('${url(C.fonts.display)}');font-weight:200 800}
@font-face{font-family:B;src:url('${url(C.fonts.body)}');font-weight:100 900}
${C.fonts.cyrillic ? `@font-face{font-family:CY;src:url('${url(C.fonts.cyrillic)}')}` : ''}
${Object.entries(FALLBACK).filter(([, f]) => existsSync(P(`store/.fonts/${f}.ttf`))).map(([k, f]) => `@font-face{font-family:F_${k};src:url('${url(`store/.fonts/${f}.ttf`)}');font-weight:100 900}`).join('\n')}`;
const fontsFor = (lang) => {
  const cjk = lang === 'ja' ? 'F_jp,F_sc' : 'F_sc,F_jp';
  const tail = `F_arabic,F_deva,F_beng,${cjk},sans-serif`;
  return `${fontFaces}\n:root{--fd:D,CY,${tail};--fb:B,CY,${tail}}`;
};

function bg(i) {
  // Alterne deux ambiances : cobalt profond et fond clair crème (comme l'app).
  const dark = i % 2 === 0;
  return dark
    ? { css: `radial-gradient(900px 700px at 85% 8%, ${T.glow}66, transparent 70%), radial-gradient(700px 600px at 0% 100%, ${T.accent}44, transparent 70%), linear-gradient(160deg, ${T.bg1}, ${T.bg2} 55%, ${T.bg3})`, title: '#FFFFFF', accent: T.accentOnDark, sub: 'rgba(255,255,255,.16)', subInk: '#FFFFFF', subBorder: 'rgba(255,255,255,.35)', dots: 'rgba(255,255,255,.10)' }
    : { css: `radial-gradient(900px 700px at 100% 0%, ${T.primarySoft}, transparent 70%), radial-gradient(800px 700px at 0% 100%, ${T.accentSoft}, transparent 70%), ${T.cream}`, title: T.ink, accent: T.primary, sub: '#FFFFFF', subInk: T.ink, subBorder: T.outline, dots: 'rgba(37,88,217,.10)' };
}

function screenHtml(dev, lang, s, i) {
  const fonts = fontsFor(lang);
  const d = DEV[dev], [l1, l2, sub] = C.copy[lang][s.key], chips = dev === 'tablet' ? (C.copy[lang].chips?.[s.key]) || [] : []; // téléphone : rien ne masque l'écran
  const b = bg(i);
  const capH = d.captureH - d.crop, innerW = d.frameW - d.bezel * 2, innerH = Math.round(innerW * capH / d.captureW);
  const fit = (t, base) => Math.min(base, Math.floor(base * 15 / Math.max(15, [...t].length)));
  const chipPos = dev === 'phone'
    ? [{ l: 28, t: d.top + 300 }, { r: 28, t: d.top + 700 }, { l: 40, t: d.top + 1100 }]
    : [{ l: 40, t: d.top + 360 }, { r: 40, t: d.top + 860 }, { l: 60, t: d.top + 1360 }];
  // Zones masquées (ex. encart promo maison) : [x, y, w, h, couleur] en pixels de capture.
  const k = innerW / d.captureW;
  const masks = ((s.mask && s.mask[dev]) || []).map(([x, y, w, h, c]) =>
    `<div style="position:absolute;left:${x * k}px;top:${y * k}px;width:${w * k}px;height:${h * k}px;background:${c}"></div>`).join('');
  const chipHtml = chips.map((c, k) => {
    const p = chipPos[k % chipPos.length], side = p.l !== undefined ? `left:${p.l}px` : `right:${p.r}px`;
    return `<div class="chip" style="${side};top:${p.t}px;transform:rotate(${k % 2 ? 3 : -3}deg)"><span class="dot" style="background:${[T.primary, T.accent, T.local][k % 3]}"></span>${esc(c)}</div>`;
  }).join('');
  return `<!doctype html><meta charset="utf-8"><style>${fonts}
*{box-sizing:border-box;margin:0}
body{width:${d.w}px;height:${d.h}px;position:relative;overflow:hidden;background:${b.css};font-family:var(--fb)}
.grid{position:absolute;inset:0;background-image:radial-gradient(${b.dots} 2px,transparent 2.5px);background-size:44px 44px;-webkit-mask-image:linear-gradient(#000,transparent 45%)}
.cap{position:absolute;top:${Math.round(d.h * .05)}px;left:70px;right:70px;text-align:center;display:flex;flex-direction:column;align-items:center}
.t{font-family:var(--fd);font-weight:800;font-variation-settings:'wght' 800;letter-spacing:-.025em;line-height:1.02;color:${b.title}}
.t1{font-size:${fit(l1, d.title)}px}.t2{font-size:${fit(l2 || '', d.title)}px;color:${b.accent}}
.sub{margin-top:${Math.round(d.sub * .9)}px;font-size:${d.sub}px;font-weight:600;font-variation-settings:'wght' 600;color:${b.subInk};background:${b.sub};border:2px solid ${b.subBorder};border-radius:999px;padding:${Math.round(d.sub * .42)}px ${Math.round(d.sub * .95)}px;box-shadow:0 10px 30px rgba(10,20,60,.12)}
.frame{position:absolute;left:50%;top:${d.top}px;width:${d.frameW}px;padding:${d.bezel}px;background:#0E1322;border-radius:${d.radius}px;transform:translateX(-50%);
 box-shadow:0 60px 120px rgba(8,18,60,.35),0 0 0 3px rgba(255,255,255,.18) inset}
.screen{position:relative;width:${innerW}px;height:${innerH}px;border-radius:${d.radius - d.bezel}px;overflow:hidden;background:url('${url(`${RAW}/${dev}/${lang}/${s.file}`)}') top/100% auto no-repeat}
.chip{position:absolute;z-index:2;display:flex;align-items:center;gap:${Math.round(d.chip * .45)}px;font-size:${d.chip}px;font-weight:700;font-variation-settings:'wght' 700;color:${T.ink};background:#fff;border-radius:${Math.round(d.chip * .7)}px;padding:${Math.round(d.chip * .5)}px ${Math.round(d.chip * .75)}px;box-shadow:0 18px 40px rgba(10,20,60,.22)}
.dot{width:${Math.round(d.chip * .55)}px;height:${Math.round(d.chip * .55)}px;border-radius:50%}
</style><div class="grid"></div>
<div class="frame"><div class="screen">${masks}</div></div>${chipHtml}
<div class="cap"><div class="t t1">${esc(l1)}</div>${l2 ? `<div class="t t2">${esc(l2)}</div>` : ''}${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>`;
}

function featureHtml(lang) {
  const fonts = fontsFor(lang);
  const [a, b] = C.copy[lang].feature, shot = C.feature.screen;
  const img = `${RAW}/phone/${lang}/${shot}`;
  return `<!doctype html><meta charset="utf-8"><style>${fonts}
*{box-sizing:border-box;margin:0}
body{width:1024px;height:500px;position:relative;overflow:hidden;font-family:var(--fb);
 background:radial-gradient(500px 400px at 85% 20%, ${T.glow}66, transparent 70%),radial-gradient(400px 300px at 10% 110%, ${T.accent}55, transparent 70%),linear-gradient(150deg, ${T.bg1}, ${T.bg2} 60%, ${T.bg3})}
.grid{position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.10) 2px,transparent 2.5px);background-size:32px 32px}
.txt{position:absolute;left:60px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center}
.brand{display:flex;align-items:center;gap:18px}
.brand img{width:84px;height:84px;border-radius:22px;background:#fff;box-shadow:0 10px 30px rgba(0,0,0,.2)}
.name{font-family:var(--fd);font-weight:800;font-variation-settings:'wght' 800;font-size:58px;color:#fff;letter-spacing:-.02em}
.l1{margin-top:24px;font-family:var(--fd);font-weight:800;font-variation-settings:'wght' 800;font-size:34px;line-height:1.12;color:#fff;letter-spacing:-.015em}
.l1 em{font-style:normal;color:${T.accentOnDark}}
.l2{margin-top:18px;font-size:22px;font-weight:600;font-variation-settings:'wght' 600;color:#fff;opacity:.9}
.ph{position:absolute;right:70px;top:46px;width:300px;padding:10px;background:#0E1322;border-radius:40px;transform:rotate(-6deg);box-shadow:0 40px 80px rgba(0,0,0,.35)}
.ph div{height:620px;border-radius:31px;background:url('${url(img)}') top/100% auto no-repeat}
</style><div class="grid"></div><div class="ph"><div></div></div>
<div class="txt"><div class="brand"><img src="${url(C.icon)}"><span class="name">${esc(C.name)}</span></div>
<div class="l1">${a}</div><div class="l2">${esc(b)}</div></div>`;
}

const browser = await chromium.launch();
let n = 0;
async function shoot(html, w, h, out, type = 'jpeg') {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  // Page écrite sur disque : une page file:// peut charger les polices et captures locales.
  const tmp = join(tmpdir(), `fileo-mockup-${process.pid}-${n}.html`);
  writeFileSync(tmp, html);
  await page.goto('file://' + tmp, { waitUntil: 'load' });
  rmSync(tmp);
  await page.evaluate(() => document.fonts.ready);
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, type, ...(type === 'jpeg' ? { quality: 92 } : {}) });
  await page.close(); n++;
}
for (const lang of C.languages) {
  for (const dev of C.devicesToRender) {
    if (only && only !== `${dev}-${lang}`) continue;
    let k = 0;
    for (const [i, s] of C.screens.entries()) {
      if (!existsSync(P(`${RAW}/${dev}/${lang}/${s.file}`))) continue;
      k++;
      await shoot(screenHtml(dev, lang, s, i), DEV[dev].w, DEV[dev].h, join(OUT, lang, dev, `${k}-${s.key}.jpg`));
    }
  }
  if ((!only || only === `feature-${lang}`) && existsSync(P(`${RAW}/phone/${lang}/${C.feature.screen}`)))
    await shoot(featureHtml(lang), 1024, 500, join(OUT, lang, 'feature-graphic.jpg'));
}
if (!only) {
  // Icône 512 : logo sur fond opaque (Play refuse la transparence).
  // Logo à 64 % sur fond blanc : entier même si la boutique découpe l'icône en cercle.
  const html = `<!doctype html><style>*{margin:0}body{width:512px;height:512px;background:#fff;display:grid;place-items:center}</style><img src="${url(C.icon)}" style="width:${Math.round(512 * 0.64 * 512 / 425)}px;height:${Math.round(512 * 0.64 * 512 / 425)}px">`;
  await shoot(html, 512, 512, join(OUT, 'icon-512.png'), 'png');
}
await browser.close();
console.log(`${n} visuels écrits dans ${OUT}`);
