#!/usr/bin/env node
// Перевіряє, що кожен H2–H6 візуально ближче до свого контенту, ніж до того, що над ним
// (попередній розділ, картинка, плашка), одразу на кількох ширинах екрана.
//
//   node check_headings.mjs <url|файл.html> [ще…] [--widths 360,390,768,1024,1440]
//        [--min 1.25] [--target 2] [--levels 2-6] [--shots <тека>] [--hide "<css банерів і попапів>"]
//
// Айбров (дрібний короткий рядок одразу над заголовком) рахується частиною групи заголовка: проміжок зверху
// міряється від блоку над айбровом, а айбров, що стоїть далі від заголовка, ніж контент під ним, — помилка.
//
// Проміжки міряються від чорнила до чорнила: базова лінія тексту / край картинки, плашки, рамки
// над заголовком → верх великих літер заголовка; базова лінія заголовка → верх великих літер
// (або край картинки) першого елемента під ним. Однакові результати групуються.
// Код виходу 1, якщо є помилки (над / під < --min).

import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const opt = { widths: [360, 390, 768, 1024, 1440], min: 1.25, target: 2, levels: [2, 3, 4, 5, 6], shots: null, hide: null };
const urls = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--widths') opt.widths = argv[++i].split(',').map(Number);
  else if (a === '--min') opt.min = +argv[++i];
  else if (a === '--target') opt.target = +argv[++i];
  else if (a === '--shots') opt.shots = path.resolve(argv[++i]);
  else if (a === '--hide') opt.hide = argv[++i];
  else if (a === '--levels') {
    const [x, y = x] = argv[++i].split('-').map(Number);
    opt.levels = []; for (let l = x; l <= y; l++) opt.levels.push(l);
  } else if (a === '-h' || a === '--help') {
    console.log('node check_headings.mjs <url|file.html>… [--widths 360,390,768,1024,1440] [--min 1.25] [--target 2] [--levels 2-6] [--shots dir] [--hide "css"]');
    process.exit(0);
  } else urls.push(/^[a-z]+:\/\//i.test(a) ? a : pathToFileURL(path.resolve(a)).href);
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
  console.error('Не знайшов playwright. Встанови в проєкті: npm i -D playwright && npx playwright install chromium\n(або вкажи теку з node_modules через PLAYWRIGHT_DIR).');
  process.exit(2);
}

// ---------- виконується в браузері ----------
function measure({ levels }) {
  const sx = scrollX, sy = scrollY, vw = innerWidth;
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'option', 'head', 'title']);
  const MEDIA = new Set(['img', 'svg', 'video', 'canvas', 'iframe', 'input', 'select', 'textarea', 'hr', 'object', 'embed', 'meter', 'progress']);
  const HSEL = 'h1,h2,h3,h4,h5,h6,[role=heading][aria-level]';
  const levelOf = h => h.hasAttribute('aria-level') ? +h.getAttribute('aria-level') : +h.localName.slice(1);

  const pinnedCache = new Map();
  const pinned = el => {
    if (!el || el === document.documentElement || el === document.body) return false;
    if (pinnedCache.has(el)) return pinnedCache.get(el);
    const p = getComputedStyle(el).position;
    const v = p === 'fixed' || p === 'sticky' || pinned(el.parentElement);
    pinnedCache.set(el, v);
    return v;
  };
  // прямокутник, яким предки з overflow обрізають елемент (у координатах документа)
  const INF = { top: -1e9, bottom: 1e9, left: -1e9, right: 1e9 };
  const clipCache = new Map();
  const clipOf = el => {
    if (!el || el === document.documentElement || el === document.body) return INF;
    if (clipCache.has(el)) return clipCache.get(el);
    let c = clipOf(el.parentElement);
    const cs = getComputedStyle(el);
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      const r = el.getBoundingClientRect();
      c = {
        top: cs.overflowY !== 'visible' ? Math.max(c.top, r.top + sy) : c.top,
        bottom: cs.overflowY !== 'visible' ? Math.min(c.bottom, r.bottom + sy) : c.bottom,
        left: cs.overflowX !== 'visible' ? Math.max(c.left, r.left + sx) : c.left,
        right: cs.overflowX !== 'visible' ? Math.min(c.right, r.right + sx) : c.right,
      };
    }
    clipCache.set(el, c);
    return c;
  };
  const clipRect = (r, el) => {
    const c = clipOf(el);
    const o = { top: Math.max(r.top, c.top), bottom: Math.min(r.bottom, c.bottom), left: Math.max(r.left, c.left), right: Math.min(r.right, c.right) };
    return o.bottom - o.top >= 0.5 && o.right - o.left >= 1 && o.right > sx && o.left < sx + vw ? o : null;
  };
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
  const alpha = c => {
    if (!c || c === 'transparent') return 0;
    let m = c.match(/\/\s*([\d.]+)(%?)\s*\)\s*$/);
    if (m) return m[2] ? m[1] / 100 : +m[1];
    m = c.match(/^rgba\(([^)]+)\)/);
    if (m) { const p = m[1].split(',').map(s => s.trim()); return p.length > 3 ? +p[3] : 1; }
    return 1;
  };
  const ctx = document.createElement('canvas').getContext('2d');
  const fm = new Map();
  const metrics = cs => {
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    let m = fm.get(font);
    if (!m) {
      ctx.font = font;
      const t = ctx.measureText('H');
      m = { asc: t.fontBoundingBoxAscent, desc: t.fontBoundingBoxDescent, cap: t.actualBoundingBoxAscent };
      fm.set(font, m);
    }
    return m;
  };
  const desc = el => {
    let s = el.localName;
    if (el.id) s += '#' + el.id;
    const c = [...(el.classList || [])].slice(0, 2);
    if (c.length) s += '.' + c.join('.');
    return s;
  };

  // текст: кожен рядок -> відрізок [верх великих літер, базова лінія]
  const segs = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    if (!n.data.trim()) continue;
    const el = n.parentElement;
    if (!el || SKIP.has(el.localName) || pinned(el) || !visible(el)) continue;
    const cs = getComputedStyle(el);
    if (alpha(cs.color) < 0.05) continue;
    const m = metrics(cs);
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const k = r.height / (m.asc + m.desc || r.height); // на випадок округлення
      const ink = clipRect({ top: r.top + sy + (m.asc - m.cap) * k, bottom: r.top + sy + m.asc * k, left: r.left + sx, right: r.right + sx }, el);
      if (ink) segs.push({ kind: 'text', node: n, el, ...ink, label: desc(el), sample: n.data.trim().slice(0, 28) });
    }
  }

  // видимі коробки: медіа, фон, тінь, рамка
  const boxes = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el instanceof SVGElement && el.localName !== 'svg') continue;
    if (SKIP.has(el.localName)) continue;
    const cs = getComputedStyle(el);
    const fill = MEDIA.has(el.localName) || alpha(cs.backgroundColor) > 0.05 || cs.backgroundImage !== 'none' || cs.boxShadow !== 'none';
    const bw = s => {
      const w = parseFloat(cs[`border${s}Width`]), st = cs[`border${s}Style`];
      return w > 0 && st !== 'none' && st !== 'hidden' && alpha(cs[`border${s}Color`]) > 0.05 ? w : 0;
    };
    const bt = bw('Top'), bb = bw('Bottom'), side = bw('Left') || bw('Right');
    if (!fill && !bt && !bb && !side) continue;
    if (pinned(el) || !visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const raw = { top: r.top + sy, bottom: r.bottom + sy, left: r.left + sx, right: r.right + sx };
    const vis = clipRect(raw, el.parentElement);
    if (!vis) continue;
    const b = { el, ...raw, bt, bb, full: fill || !!side, opaque: fill && !MEDIA.has(el.localName) };
    boxes.push(b);
    const label = desc(el) + (MEDIA.has(el.localName) ? '' : b.full && !fill ? ' (рамка)' : fill ? ' (фон)' : ' (лінія)');
    const parts = b.full ? [[raw.top, raw.bottom]] : [bt && [raw.top, raw.top + bt], bb && [raw.bottom - bb, raw.bottom]].filter(Boolean);
    for (const [t, btm] of parts) {
      const s = clipRect({ top: t, bottom: btm, left: raw.left, right: raw.right }, el.parentElement);
      if (s) segs.push({ kind: 'box', el, ...s, label });
    }
  }

  const out = [];
  for (const h of document.querySelectorAll(HSEL)) {
    const level = levelOf(h);
    if (!levels.includes(level) || pinned(h) || !visible(h)) continue;
    const hr = h.getBoundingClientRect();
    if (hr.width < 3 || hr.height < 3) continue;
    const own = segs.filter(s => s.kind === 'text' && h.contains(s.node));
    if (!own.length) continue;
    const capTop = Math.min(...own.map(s => s.top)), base = Math.max(...own.map(s => s.bottom));
    const left = hr.left + sx, right = hr.right + sx;
    const containers = boxes.filter(b => b.el !== h && b.el.contains(h));
    // елемент поза власним контейнером із фоном, що заходить на його площу, захований під ним
    const covered = (s, n) => containers.some(c => c.opaque && !c.el.contains(n) && s.bottom > c.top + 1 && s.top < c.bottom - 1);
    // найближче над рівнем y: текст, коробка або край власного контейнера; skip — айбров, що входить у групу заголовка
    const findAbove = (y, skip) => {
      let a = null;
      for (const s of segs) {
        const n = s.kind === 'text' ? s.node : s.el;
        if (h.contains(n) || (s.kind === 'box' && s.el.contains(h))) continue;
        if (skip && (skip.contains(n) || (s.kind === 'box' && s.el.contains(skip)))) continue;
        if (s.right <= left + 1 || s.left >= right - 1) continue;
        if (s.bottom <= y + 1 && (!a || s.bottom > a.bottom) && !covered(s, n)) a = s;
      }
      for (const b of containers) {
        if (!(b.full || b.bt) || (skip && b.el.contains(skip) && !b.el.contains(h))) continue;
        const yy = b.top + b.bt;
        if (yy <= y + 1 && (!a || yy > a.bottom)) a = { kind: 'container', el: b.el, bottom: yy, label: desc(b.el) + ' (край контейнера)' };
      }
      return a;
    };
    let below = null;
    for (const s of segs) {
      const n = s.kind === 'text' ? s.node : s.el;
      if (h.contains(n) || (s.kind === 'box' && s.el.contains(h))) continue;
      if (s.right <= left + 1 || s.left >= right - 1) continue;
      if (s.top >= base - 1 && (!below || s.top < below.top) && !covered(s, n)) below = s;
    }
    for (const b of containers) {
      if (b.full || b.bb) {
        const y = b.bottom - b.bb;
        if (y >= base - 1 && (!below || y < below.top)) below = { kind: 'container', el: b.el, top: y, label: desc(b.el) + ' (край контейнера)' };
      }
    }
    let above = findAbove(capTop, null);
    // айбров (дрібний короткий рядок одразу над заголовком) — частина групи заголовка:
    // проміжок зверху міряється від блоку над айбровом, а сам айбров має стояти ближче до заголовка, ніж контент
    const hfs = parseFloat(getComputedStyle(h).fontSize);
    // айбровом вважається і рядок «лого + коротка назва» над заголовком картки
    let eyebrow = null, groupTop = capTop;
    if (above && (above.kind === 'text' || above.kind === 'box') && !above.el.closest(HSEL)) {
      let e = above.el;
      while (e.parentElement && !e.parentElement.contains(h)) e = e.parentElement;
      const txt = e.textContent.replace(/\s+/g, ' ').trim();
      const fs = above.kind === 'text' ? parseFloat(getComputedStyle(above.el).fontSize) : 0;
      const eh = e.getBoundingClientRect().height;
      const gap = capTop - above.bottom;
      const small = above.kind === 'text' ? fs <= Math.max(15, hfs * 0.6) && eh <= fs * 2.8 : eh <= Math.max(72, hfs * 1.8);
      if (e !== document.body && !e.querySelector(HSEL) && txt.length <= 60 && small && gap <= hfs * 1.5) {
        const inner = segs.filter(x => (x.kind === 'text' ? e.contains(x.node) : e.contains(x.el)));
        if (inner.length) {
          eyebrow = { el: e, gap: Math.round(gap), label: desc(e), sample: txt.slice(0, 28) };
          groupTop = Math.min(...inner.map(x => x.top));
          above = findAbove(groupTop, e);
        }
      }
    }
    const item = { level, hdesc: desc(h), text: h.textContent.replace(/\s+/g, ' ').trim().slice(0, 40), capTop, groupTop, base, left, right };
    if (eyebrow) { item.eyebrow = eyebrow.gap; item.eyebrowLabel = eyebrow.label; item.eyebrowSample = eyebrow.sample; }
    if (!above) { out.push({ ...item, status: 'top' }); continue; }
    if (above.kind === 'container') { out.push({ ...item, status: 'container' }); continue; }
    const aboveHeading = (above.kind === 'text' ? above.el : above.el).closest(HSEL);
    if (aboveHeading && levelOf(aboveHeading) < level) { out.push({ ...item, status: 'sub' }); continue; }
    item.above = Math.round(groupTop - above.bottom); item.aboveY = above.bottom;
    item.aboveLabel = above.label; item.aboveSample = above.sample;
    if ((!below || below.kind === 'container') && segs.some(x => x.kind === 'text' && x.left >= right - 1 && x.top < base + 60 && x.bottom > groupTop - 60 && !h.contains(x.node))) { out.push({ ...item, status: 'side' }); continue; }
    if (!below || below.kind === 'container') {
      out.push({ ...item, status: 'empty', belowLabel: below ? below.label : 'кінець сторінки' });
      continue;
    }
    // заголовок у лівій колонці, текст праворуч: контенту під ним нема, і це не помилка
    const sideText = segs.some(x => x.kind === 'text' && x.left >= right - 1 && x.top < base + 60 && x.bottom > groupTop - 60 && !h.contains(x.node));
    if (sideText && below.top - base > Math.max(2 * (groupTop - above.bottom), 120)) { out.push({ ...item, status: 'side' }); continue; }
    item.below = Math.round(below.top - base); item.belowY = below.top;
    item.belowLabel = below.label; item.belowSample = below.sample;
    item.ratio = (groupTop - above.bottom) / Math.max(below.top - base, 0.5);
    if (eyebrow && eyebrow.gap >= below.top - base) item.eyebrowFar = true;
    out.push(item);
  }
  return out;
}

function drawOverlays(items) {
  document.getElementById('__hgap')?.remove();
  const root = document.createElement('div');
  root.id = '__hgap';
  root.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none';
  const band = (x, y, w, h, c) => {
    const d = document.createElement('div');
    d.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${Math.max(h, 1)}px;background:${c}`;
    root.appendChild(d);
  };
  for (const it of items) {
    const w = it.right - it.left;
    band(it.left, it.aboveY, w, (it.groupTop ?? it.capTop) - it.aboveY, 'rgba(255,0,40,.35)');
    if (it.belowY !== undefined) band(it.left, it.base, w, it.belowY - it.base, 'rgba(0,190,90,.35)');
  }
  document.documentElement.appendChild(root);
}

// ---------- запуск ----------
const chromium = await loadChromium();
const browser = await chromium.launch();
if (opt.shots) fs.mkdirSync(opt.shots, { recursive: true });
const slug = u => u.replace(/^[a-z]+:\/\/[^/]*/i, '').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '') || 'root';
let fails = 0, warns = 0;

for (const url of urls) {
  const groups = new Map(); // однаковий результат на різних ширинах і в різних екземплярах — один рядок
  const counts = [];
  let shotN = 0;
  for (const w of opt.widths) {
    const mobile = w < 1024;
    const context = await browser.newContext({
      viewport: { width: w, height: mobile ? 800 : 900 },
      isMobile: mobile, hasTouch: mobile, deviceScaleFactor: opt.shots ? 2 : 1,
    });
    const page = await context.newPage();
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    } catch (e) { counts.push(`${w}: не відкрилась`); await context.close(); continue; }
    // прокрутка, щоб підвантажились lazy-картинки, і очікування шрифтів
    await page.evaluate(async () => {
      for (let i = 0, y = 0; i < 80 && y < document.documentElement.scrollHeight; i++, y += innerHeight * 0.8) {
        scrollTo(0, y); await new Promise(r => setTimeout(r, 60));
      }
      scrollTo(0, 0);
      await document.fonts.ready;
    });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    if (opt.hide) await page.addStyleTag({ content: `${opt.hide}{display:none!important}` });
    await page.waitForTimeout(400);

    const items = await page.evaluate(measure, { levels: opt.levels });
    counts.push(`${w}: ${items.length}`);
    const toShoot = [];
    for (const it of items) {
      let sev;
      if (it.status === 'empty') sev = 'warn';
      else if (it.ratio === undefined) continue;
      else sev = it.ratio < opt.min || it.eyebrowFar ? 'fail' : it.ratio < opt.target ? 'warn' : null;
      if (!sev) continue;
      const key = [sev, it.level, it.hdesc, it.aboveLabel, it.above, it.belowLabel, it.below].join('|');
      let g = groups.get(key);
      if (!g) {
        g = { sev, it, widths: new Set(), texts: new Set(), shot: null };
        groups.set(key, g);
        if (opt.shots) { g.shot = path.join(opt.shots, `${slug(url)}_${w}_h${it.level}_${++shotN}.png`); toShoot.push([g, it]); }
      }
      g.widths.add(w); g.texts.add(it.text);
    }
    if (toShoot.length) {
      await page.evaluate(drawOverlays, toShoot.map(([, it]) => it));
      for (const [g, it] of toShoot) {
        const y = Math.max(0, it.aboveY - 60), h = Math.min((it.belowY ?? it.base) + 80 - y, 1600);
        await page.screenshot({ path: g.shot, fullPage: true, clip: { x: 0, y, width: w, height: h } });
      }
    }
    await context.close();
  }

  console.log(`\n${url}\n  заголовків на ширинах: ${counts.join(', ')}`);
  const list = [...groups.values()].sort((a, b) => (a.sev === b.sev ? 0 : a.sev === 'fail' ? -1 : 1));
  if (!list.length) console.log('  усе гаразд');
  for (const g of list) {
    g.sev === 'fail' ? fails++ : warns++;
    const { it } = g;
    const texts = [...g.texts], n = texts.length;
    const names = texts.slice(0, 2).map(t => `«${t}»`).join(', ') + (n > 2 ? ` і ще ${n - 2}` : '');
    const widths = g.widths.size === opt.widths.length ? 'усі ширини' : [...g.widths].join(', ') + ' px';
    const head = `  ${g.sev === 'fail' ? '✗' : '!'} H${it.level} ${it.hdesc}${n > 1 ? ` ×${n}` : ''} ${names} — ${widths}`;
    const sample = s => (s ? ` «${s}»` : '');
    const eb = it.eyebrow !== undefined ? ` (з айбровом ${it.eyebrowLabel}${sample(it.eyebrowSample)}, до заголовка ${it.eyebrow}px${it.eyebrowFar ? ' — далі, ніж контент під заголовком' : ''})` : '';
    const body = it.status === 'empty'
      ? `під заголовком нема контенту в межах блоку (${it.belowLabel})`
      : `над ${it.above}px ← ${it.aboveLabel}${sample(it.aboveSample)}${eb}; під ${it.below}px → ${it.belowLabel}${sample(it.belowSample)}; ${(Math.floor(it.ratio * 100) / 100).toFixed(2)}×`;
    console.log(`${head}\n      ${body}${g.shot ? `\n      ${g.shot}` : ''}`);
  }
}
await browser.close();
console.log(`\nПідсумок: помилок ${fails}, уваги ${warns}. Помилка: над / під < ${opt.min}×; увага: < ${opt.target}×.`);
process.exit(fails ? 1 : 0);
