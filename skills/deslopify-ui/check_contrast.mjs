#!/usr/bin/env node
// Перевіряє контраст тексту з фоном за WCAG AA: 4,5:1 для звичайного тексту, 3:1 для великого
// (від 24 px або від 18,7 px жирним). Фон береться з пікселів: сторінка знімається з прозорим текстом, і під
// кожним рядком береться медіанний колір, тож градієнти, картинки й псевдоелементи враховуються. Колір тексту
// враховує прозорість кольору й opacity елемента та предків. Строкатий фон під текстом (фото) дає «!».
//
//   node check_contrast.mjs <url|файл.html> [ще…] [--width 1440] [--hide "<css банерів>"]
//
// Однакові пари «колір тексту + фон + розмір» групуються. Вимкнені елементи пропускаються (WCAG їх не вимагає).
// Код виходу 1, якщо є текст нижче порогу на суцільному фоні.

import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import path from 'node:path';

const opt = { width: 1440, hide: null };
const urls = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--width') opt.width = +argv[++i];
  else if (a === '--hide') opt.hide = argv[++i];
  else if (a === '-h' || a === '--help') { console.log('node check_contrast.mjs <url|file.html>… [--width 1440] [--hide "css"]'); process.exit(0); }
  else urls.push(/^[a-z]+:\/\//i.test(a) ? a : pathToFileURL(path.resolve(a)).href);
}
if (!urls.length) { console.error('Дай хоча б один url або html-файл (--help).'); process.exit(2); }

async function loadChromium() {
  const cwd = process.cwd();
  const dirs = [cwd, path.join(cwd, 'tools'), path.join(cwd, 'scripts'), path.dirname(fileURLToPath(import.meta.url))];
  if (process.env.PLAYWRIGHT_DIR) dirs.unshift(process.env.PLAYWRIGHT_DIR);
  try { dirs.push(execSync('npm root -g', { encoding: 'utf8' }).trim()); } catch {}
  for (const d of dirs) {
    try {
      const file = createRequire(path.join(d, 'noop.js')).resolve('playwright');
      const m = await import(pathToFileURL(file).href);
      return m.chromium || m.default.chromium;
    } catch {}
  }
  console.error('Не знайшов playwright: npm i -D playwright && npx playwright install chromium (або PLAYWRIGHT_DIR).');
  process.exit(2);
}

// ---------- виконується в браузері ----------
function collect() {
  const parse = c => {
    let m = c.match(/rgba?\(([^)]+)\)/);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; }
    m = c.match(/color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)/);
    if (m) return [m[1] * 255, m[2] * 255, m[3] * 255, m[4] !== undefined ? +m[4] : 1];
    return null;
  };
  const desc = el => el.localName + [...el.classList].slice(0, 2).map(c => '.' + c).join('');
  const range = document.createRange();
  const out = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (/^(script|style|noscript|template|svg|option|textarea|input|select)$/i.test(el.localName) || el.closest('svg')) continue;
    const nodes = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim());
    if (!nodes.length) continue;
    if (el.dataset.ccDone || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    if (el.closest(':disabled,[aria-disabled=true],[inert]')) continue;
    const cs = getComputedStyle(el);
    // приховані «для скрінрідерів» (clip, 1px) не читаються оком
    const er = el.getBoundingClientRect();
    if (er.width <= 2 || er.height <= 2 || (cs.clip !== 'auto' && cs.clip !== '') || /inset\(50%/.test(cs.clipPath)) continue;
    const fg = parse(cs.color);
    if (!fg || fg[3] === 0) continue;
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) opacity *= parseFloat(getComputedStyle(e).opacity) || 1;
    const rects = [];
    for (const n of nodes) { range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width >= 2 && r.height >= 2) rects.push(r); }
    if (!rects.length) continue;
    // лише те, що цілком у вікні: анімації появи вже спрацювали, і кадр вікна його показує
    if (rects.some(r => r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth)) continue;
    el.dataset.ccDone = '1';
    const box = rects.slice(0, 4).map(r => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
    const size = parseFloat(cs.fontSize), weight = parseInt(cs.fontWeight, 10) || 400;
    out.push({ fg: [fg[0], fg[1], fg[2], fg[3] * opacity], size, weight, box, sel: desc(el), text: nodes.map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim().slice(0, 40) });
  }
  return out;
}

// фон під кожним рядком: медіана пікселів знімка з прозорим текстом
async function sample({ b64, items }) {
  const img = new Image();
  img.src = 'data:image/png;base64,' + b64;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = p => 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const hex = p => '#' + p.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const out = [];
  for (const it of items) {
    const px = [];
    for (const b of it.box) {
      const x = Math.floor(b.x), y = Math.floor(b.y), w = Math.min(Math.ceil(b.w), c.width - x), h = Math.min(Math.ceil(b.h), c.height - y);
      if (w < 1 || h < 1) continue;
      const d = ctx.getImageData(x, y, w, h).data;
      const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 300)));
      for (let yy = 0; yy < h; yy += step) for (let xx = 0; xx < w; xx += step) { const i = (yy * w + xx) * 4; px.push([d[i], d[i + 1], d[i + 2]]); }
    }
    if (!px.length) continue;
    px.sort((a, b) => lum(a) - lum(b));
    const bg = px[Math.floor(px.length / 2)];
    const busy = lum(px[px.length - 1]) - lum(px[0]) > 0.2 && px.length > 20;
    const a = it.fg[3];
    const text = [0, 1, 2].map(i => it.fg[i] * a + bg[i] * (1 - a));
    const large = it.size >= 24 || (it.size >= 18.66 && it.weight >= 700);
    const need = large ? 3 : 4.5;
    const k = ratio(text, bg);
    if (k < need) out.push({ k: Math.round(k * 100) / 100, need, fg: hex(text), bg: hex(bg), busy, size: Math.round(it.size), weight: it.weight, sel: it.sel, text: it.text });
  }
  return out;
}

const chromium = await loadChromium();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: opt.width, height: 900 } });
const canvas = await browser.newPage();
let fails = 0, warns = 0;
for (const url of urls) {
  try { await page.goto(url, { waitUntil: 'load', timeout: 45000 }); } catch { console.log(`\n${url}\n  · не відкрилась`); continue; }
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  if (opt.hide) await page.addStyleTag({ content: `${opt.hide}{display:none!important}` });
  // сторінка проходиться екранами: на кожному чекаємо анімації появи, знімаємо вікно з прозорим текстом
  // і беремо фон під рядками, які цілком у вікні
  await page.addStyleTag({ content: '*,*::before,*::after{transition-property:opacity,transform!important}' });
  const found = [];
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < total; y += 700) {
    await page.evaluate(v => scrollTo(0, v), y);
    await page.waitForTimeout(800); // IntersectionObserver встигає додати клас і запустити перехід
    // чекаємо, доки доїдуть скінченні анімації й переходи появи (нескінченні не чекаємо)
    await page.evaluate(() => Promise.race([
      Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))),
      new Promise(r => setTimeout(r, 3000)),
    ]));
    await page.waitForTimeout(150);
    const items = await page.evaluate(collect);
    if (!items.length) continue;
    const hideText = await page.addStyleTag({ content: '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;transition:none!important}' });
    const png = await page.screenshot({ type: 'png' });
    await hideText.evaluate(n => n.remove());
    found.push(...await canvas.evaluate(sample, { b64: png.toString('base64'), items }));
  }
  const groups = new Map();
  for (const it of found) {
    const key = [it.fg, it.bg, it.size, it.weight, it.busy].join('|');
    const g = groups.get(key) || groups.set(key, { ...it, n: 0, texts: [] }).get(key);
    g.n++; if (g.texts.length < 2) g.texts.push(it.text);
  }
  console.log(`\n${url}  (${opt.width} px)`);
  const list = [...groups.values()].sort((a, b) => a.busy - b.busy || a.k - b.k);
  if (!list.length) console.log('  ✓ контраст тексту достатній');
  for (const g of list) {
    g.busy ? warns++ : fails++;
    console.log(`  ${g.busy ? '!' : '✗'} ${g.k}:1 (треба ${g.need}) ${g.fg} на ${g.bg}${g.busy ? ' (строкатий фон, перевір очима)' : ''}, ${g.size}px ${g.weight} ×${g.n} ${g.texts.map(t => `«${t}»`).join(', ')} ${g.sel}`);
  }
}
await browser.close();
console.log(`\nПідсумок: помилок ${fails}, уваги ${warns}.`);
process.exit(fails ? 1 : 0);
