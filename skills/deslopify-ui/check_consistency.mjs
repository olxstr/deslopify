#!/usr/bin/env node
// Перевіряє консистентність сайту між сторінками: лого, шапку й футер, шрифти за ролями, кольори, кнопки,
// favicon, а також те, як сторінки виглядають у пошуку (title, meta description, назва сайту, злиплий текст).
//
//   node check_consistency.mjs <url головної> [--max 30] [--per-group 3] [--width 1440] [--brand Назва] [--shots <тека>]
//   node check_consistency.mjs <url|файл.html> <url|файл.html> …     (явний список сторінок, без пошуку)
//
// Один url: сторінки беруться з <origin>/sitemap.xml (або sitemap index), інакше з посилань головної на той самий
// сайт. Колекції (група з >5 сторінок в одній теці, наприклад статті блогу) обрізаються до --per-group, далі сторінки
// беруться по черзі з кожної групи, доки не набереться --max.
// Більшість сторінок задає норму; ✗ / ! показують сторінки, що від неї відходять. ✗ = помилка (код виходу 1),
// ! = увага (перевір і виріши).
// --shots зберігає перший екран кожної сторінки і sheet.png з усіма поруч, щоб звірити лого, шапку й шрифти очима.

import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const opt = { width: 1440, height: 900, max: 30, perGroup: 3, shots: null, brand: null };
const inputs = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--width') opt.width = +argv[++i];
  else if (a === '--height') opt.height = +argv[++i];
  else if (a === '--max') opt.max = +argv[++i];
  else if (a === '--per-group') opt.perGroup = +argv[++i];
  else if (a === '--brand') opt.brand = argv[++i];
  else if (a === '--shots') opt.shots = path.resolve(argv[++i]);
  else if (a === '-h' || a === '--help') {
    console.log('node check_consistency.mjs <url головної> [--max 30] [--per-group 3] [--width 1440] [--brand Назва] [--shots <тека>]\nабо кілька url / html-файлів для явного списку сторінок');
    process.exit(0);
  } else inputs.push(/^[a-z]+:\/\//i.test(a) ? a : pathToFileURL(path.resolve(a)).href);
}
if (!inputs.length) { console.error('Дай url головної або кілька сторінок (--help).'); process.exit(2); }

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

// ---------- пошук сторінок ----------
const SKIP_EXT = /\.(pdf|jpe?g|png|gif|webp|avif|svg|zip|xml|txt|json|mp4|webm|ico|css|js)$/i;

async function fromSitemap(origin) {
  const get = async u => {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 (consistency check)' }, signal: AbortSignal.timeout(15000) });
      return r.ok ? await r.text() : '';
    } catch { return ''; }
  };
  const locs = xml => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
  const root = await get(origin + '/sitemap.xml');
  if (!root) return [];
  if (/<sitemapindex/i.test(root)) {
    const out = [];
    for (const sm of locs(root).slice(0, 8)) out.push(...locs(await get(sm)));
    return out;
  }
  return locs(root);
}

function normUrl(u) {
  const x = new URL(u);
  x.hash = ''; x.search = '';
  if (x.protocol === 'file:' && x.pathname.endsWith('/')) x.pathname += 'index.html';
  return x.href;
}

// /blog і /blog/ — одна сторінка
const dedupeKey = u => { const x = new URL(u); return x.origin + (x.pathname.replace(/\/(index\.html?)?$/, '') || '/'); };

function groupKey(u) {
  const x = new URL(u);
  const p = x.pathname.replace(/index\.html?$/, '').replace(/\/$/, '');
  return p.slice(0, p.lastIndexOf('/') + 1) || '/';
}

function pickPages(start, list) {
  const seen = new Set([dedupeKey(normUrl(start))]);
  const groups = new Map();
  for (const u of list) {
    let n;
    try { n = normUrl(u); } catch { continue; }
    if (seen.has(dedupeKey(n)) || SKIP_EXT.test(new URL(n).pathname)) continue;
    seen.add(dedupeKey(n));
    const k = groupKey(n);
    (groups.get(k) || groups.set(k, []).get(k)).push(n);
  }
  for (const [k, arr] of groups) if (arr.length > 5) groups.set(k, arr.slice(0, opt.perGroup));
  const out = [normUrl(start)];
  const lists = [...groups.values()];
  for (let i = 0; lists.some(l => l.length > i); i++)
    for (const l of lists) if (l[i]) out.push(l[i]);
  return out; // обрізається до --max уже під час обходу, щоб сторінки з помилкою не з'їдали ліміт
}

// ---------- виконується в браузері ----------
function collect() {
  const vis = e => {
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(e);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const meta = n => document.querySelector(`meta[name="${n}"], meta[property="${n}"]`)?.content?.trim() || null;
  const first = s => (s || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const hex = c => {
    const m = (c || '').match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) return c;
    const a = m[4] === undefined ? 1 : +m[4];
    if (a < 0.05) return null;
    const h = '#' + [m[1], m[2], m[3]].map(v => Math.round(+v).toString(16).padStart(2, '0')).join('');
    return a < 0.99 ? `${h}/${Math.round(a * 100)}%` : h;
  };
  const out = { url: location.href };
  out.title = clean(document.title);
  out.description = meta('description');
  out.ogSite = meta('og:site_name');
  out.ogTitle = meta('og:title');
  out.appName = meta('application-name');
  out.lang = document.documentElement.lang || null;
  out.themeColor = meta('theme-color');
  out.icons = [...document.querySelectorAll('link[rel~="icon"]')]
    .map(l => { try { return new URL(l.href, location.href).pathname.split('/').pop(); } catch { return ''; } })
    .sort().join(' ') || null;

  out.website = null;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const st = [JSON.parse(s.textContent)];
      while (st.length) {
        const x = st.pop();
        if (Array.isArray(x)) st.push(...x);
        else if (x && typeof x === 'object') {
          if (x['@graph']) st.push(x['@graph']);
          if ([].concat(x['@type'] || []).includes('WebSite') && !out.website) out.website = { name: x.name || null, alt: x.alternateName || null };
        }
      }
    } catch {}
  }
  out.h1 = [...document.querySelectorAll('h1')].map(h => clean(h.textContent));

  // шапка, футер, лого
  const header = document.querySelector('header, [role=banner]');
  const footer = [...document.querySelectorAll('footer, [role=contentinfo]')].pop();
  const links = el => el ? [...el.querySelectorAll('a[href], button')].filter(vis)
    .map(a => clean(a.innerText || a.getAttribute('aria-label')).slice(0, 40)).filter(Boolean) : null;
  out.nav = links(header);
  out.foot = links(footer);

  const scope = header || document.body;
  const isHome = a => {
    try {
      const u = new URL(a.href, location.href);
      return u.origin === location.origin && /^\/([a-z]{2}(-[a-z]{2})?\/?)?(index\.html?)?$/i.test(u.pathname);
    } catch { return false; }
  };
  let logo = [...scope.querySelectorAll('a[href]')].find(a => vis(a) && isHome(a) && a.querySelector('img, svg, picture'))
    || [...scope.querySelectorAll('[class*=logo i], [id*=logo i], [class*=brand i]')].find(vis)
    || [...scope.querySelectorAll('a[href]')].find(a => vis(a) && isHome(a));
  out.logo = null;
  if (logo) {
    const r = logo.getBoundingClientRect();
    const imgs = [...logo.querySelectorAll('img')].map(i => (i.currentSrc || i.src).split('/').pop().split('?')[0]);
    const svgs = [...logo.querySelectorAll('svg')].map(s => {
      const str = (s.getAttribute('viewBox') || '') + [...s.querySelectorAll('path,rect,circle,polygon,ellipse,line,polyline,use,text')]
        .map(n => n.getAttribute('d') || n.getAttribute('points') || n.outerHTML.replace(/\s(id|class|style)="[^"]*"/g, '').replace(/url\(#[^)]*\)/g, ''))
        .join('|');
      let h = 0;
      for (const c of str) h = (h * 31 + c.charCodeAt(0)) | 0;
      return 'svg#' + (h >>> 0).toString(36);
    });
    const textEl = [...logo.querySelectorAll('*')].concat(logo).find(e => vis(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
    const ts = textEl && getComputedStyle(textEl);
    out.logo = {
      art: [...imgs, ...svgs].join(' ') || null,
      text: clean(logo.innerText) || null,
      font: ts ? `${first(ts.fontFamily)} ${Math.round(parseFloat(ts.fontSize))}px ${ts.fontWeight}` : null,
      size: `${Math.round(r.width)}×${Math.round(r.height)}`,
      left: Math.round(r.left),
    };
  }

  // типографіка за ролями (в основному вмісті, без шапки, футера й діалогів)
  const main = document.querySelector('main, [role=main]') || document.body;
  const chrome = e => e.closest('header, footer, nav, [role=banner], [role=contentinfo], [role=dialog], dialog, [aria-modal]');
  const typo = e => {
    const s = getComputedStyle(e);
    return { fam: first(s.fontFamily), size: Math.round(parseFloat(s.fontSize)), weight: s.fontWeight, ls: s.letterSpacing, tt: s.textTransform };
  };
  // переважне накреслення ролі на сторінці (за площею тексту), щоб окремий віджет чи демо не задавали норму
  const role = (sel, f) => {
    const m = new Map();
    for (const e of main.querySelectorAll(sel)) {
      if (!vis(e) || chrome(e) || (f && !f(e))) continue;
      const t = typo(e), k = JSON.stringify(t);
      (m.get(k) || m.set(k, { t, n: 0 }).get(k)).n += clean(e.textContent).length * t.size * t.size; // ≈ площа тексту
    }
    return m.size ? [...m.values()].sort((a, b) => b.n - a.n)[0].t : null;
  };
  out.roles = { H1: role('h1'), H2: role('h2'), H3: role('h3'), 'текст': role('p', e => clean(e.textContent).length > 60) };

  // шрифти за обсягом тексту, кольори, кнопки, злиплий текст
  const fam = {}, colors = {}, buttons = [], glue = [];
  const add = (m, k) => { if (k) m[k] = (m[k] || 0) + 1; };
  const BTN = 'a[href], button, [role=button], input[type=submit], input[type=button]';
  const BLOCK_TAGS = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DETAILS|DIALOG|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HGROUP|HR|LI|MAIN|MENU|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|CAPTION|THEAD|TBODY|TFOOT|TR|TD|TH|UL|BR|IMG|PICTURE|VIDEO|IFRAME|SELECT|TEXTAREA|INPUT)$/;
  const letter = /[\p{L}\p{N}]/u;
  const endOk = /[\p{L}\p{N}.,:;!?)»"]/u;
  for (const e of document.body.querySelectorAll('*')) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(e.tagName) || e.closest('svg') || !vis(e)) continue;
    const s = getComputedStyle(e);
    const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/\s+/g, '').length;
    if (own) { const f = first(s.fontFamily); fam[f] = (fam[f] || 0) + own; add(colors, hex(s.color)); }
    const r = e.getBoundingClientRect();
    if (r.width * r.height > 400) add(colors, hex(s.backgroundColor));

    if (e.matches(BTN)) {
      const bg = hex(s.backgroundColor), bw = parseFloat(s.borderTopWidth) || 0;
      const label = clean(e.textContent || e.value);
      if ((bg || (bw && hex(s.borderTopColor))) && r.height >= 24 && r.height <= 90 && r.width < 600 && label) {
        const rad = parseFloat(s.borderTopLeftRadius) >= r.height / 2 - 1 ? 'pill' : s.borderTopLeftRadius;
        buttons.push({
          sig: [first(s.fontFamily), Math.round(parseFloat(s.fontSize)) + 'px', s.fontWeight, 'фон ' + (bg || '—'), 'текст ' + hex(s.color),
            'радіус ' + rad, Math.round(r.height) + 'px', bw && hex(s.borderTopColor) ? `рамка ${bw}px ${hex(s.borderTopColor)}` : ''].filter(Boolean).join(' '),
          label: label.slice(0, 30),
        });
      }
    }

    // сусіди без пробілу між ними, які на екрані стоять окремими блоками: у тексті для пошуку вони злипаються.
    // Блокові теги HTML (div, p, li, h1…) пошук розриває сам, тому ловимо лише рядкові (span, strong, a, button…),
    // які стали блоками через CSS або стоять у flex / grid.
    const flex = /flex|grid/.test(s.display);
    const kids = [...e.childNodes].filter(n => n.nodeType === 3 ? n.textContent.length : n.nodeType === 1 && !/^(SCRIPT|STYLE|TEMPLATE|svg)$/i.test(n.tagName));
    for (let i = 0; i + 1 < kids.length; i++) {
      const a = kids[i], b = kids[i + 1];
      if (a.nodeType === 3 && b.nodeType === 3) continue;
      const ta = a.textContent, tb = b.textContent;
      if (!ta.trim() || !tb.trim() || /\s$/.test(ta) || /^\s/.test(tb)) continue;
      if (!endOk.test(ta.at(-1)) || !letter.test(tb[0])) continue;
      if ((a.nodeType === 1 && !vis(a)) || (b.nodeType === 1 && !vis(b))) continue;
      if ((a.nodeType === 1 && BLOCK_TAGS.test(a.tagName)) || (b.nodeType === 1 && BLOCK_TAGS.test(b.tagName))) continue;
      const blockish = n => n.nodeType === 1 && !/^inline|^contents$/.test(getComputedStyle(n).display);
      if (!(flex || blockish(a) || blockish(b))) continue;
      glue.push(`${clean(ta).slice(-24)}|${clean(tb).slice(0, 24)}`);
    }
  }
  out.fonts = fam;
  out.colors = colors;
  out.buttons = buttons;
  out.glue = glue;
  const bodyBg = hex(getComputedStyle(document.body).backgroundColor) || hex(getComputedStyle(document.documentElement).backgroundColor) || '#ffffff';
  out.pageBg = bodyBg;

  // прихований текст меню і банер cookie без data-nosnippet: Google може взяти їх у сніпет
  const navs = new Set([header, ...document.querySelectorAll('nav')].filter(Boolean));
  let hidden = 0;
  const hiddenEx = [];
  for (const n of navs) for (const d of n.querySelectorAll('*')) {
    if (d.closest('[data-nosnippet]')) continue;
    const own = clean([...d.childNodes].filter(x => x.nodeType === 3).map(x => x.textContent).join(' '));
    if (own.length >= 20 && !vis(d)) { hidden += own.length; if (hiddenEx.length < 2) hiddenEx.push(own.slice(0, 50)); }
  }
  out.hiddenNav = hidden >= 40 ? { n: hidden, ex: hiddenEx } : null;
  const cookie = [...document.querySelectorAll('[class*=cookie i], [id*=cookie i], [class*=consent i], [id*=consent i]')]
    .find(e => clean(e.textContent).length > 60 && !e.closest('[data-nosnippet]') && !e.closest('[class*=cookie i] [class*=cookie i]'));
  out.cookie = cookie ? clean(cookie.textContent).slice(0, 50) : null;
  return out;
}

// ---------- аналіз ----------
const norm = s => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const esc = c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const brandRe = key => new RegExp('(?<![\\p{L}\\p{N}])' + [...key].map(esc).join('[\\s.\\-]?') + '(?![\\p{L}\\p{N}])', 'giu');
const SEP_CHARS = '|—–·•:»/-';
const sepIn = s => [...s.matchAll(/\s([|—–·•»/-])\s|(:)\s/g)].map(m => m[1] || m[2]);

function majority(values) {
  const m = new Map();
  for (const v of values) if (v != null) m.set(v, (m.get(v) || 0) + 1);
  let value = null, count = 0;
  for (const [k, c] of m) if (c > count) { value = k; count = c; }
  return { value, count, map: m };
}

// Де стоїть назва продукту в title: end («Сенс — Назва»), start («Назва — сенс»), middle («Сенс — Назва | ще»),
// only (лише назва), none (нема окремо, хіба що як частина сенсу: «Назва vs Конкурент: …»).
function titleParts(title, re) {
  const ms = [...title.matchAll(re)];
  if (!ms.length) return { pos: 'none', sep: null, meaning: title };
  const pre = m => title.slice(0, m.index), post = m => title.slice(m.index + m[0].length);
  const sepBefore = s => s.match(/\s([|—–·•:»/-])\s*$/)?.[1] || null;
  const sepAfter = s => s.match(/^\s*([|—–·•:»/-])\s/)?.[1] || null;
  const head = ms[0], last = ms.at(-1);
  if (ms.length === 1 && !pre(head).trim() && !post(head).trim()) return { pos: 'only', sep: null, meaning: '' };
  if (!post(last).trim() && sepBefore(pre(last))) return { pos: 'end', sep: sepBefore(pre(last)), meaning: pre(last).replace(/\s[|—–·•:»/-]\s*$/, '').trim() };
  if (!pre(head).trim() && sepAfter(post(head))) return { pos: 'start', sep: sepAfter(post(head)), meaning: post(head).replace(/^\s*[|—–·•:»/-]\s/, '').trim() };
  const mid = ms.find(m => sepBefore(pre(m)) && sepAfter(post(m)));
  if (mid) return { pos: 'middle', sep: sepBefore(pre(mid)), meaning: pre(mid).replace(/\s[|—–·•:»/-]\s*$/, '').trim() + ' … ' + post(mid).replace(/^\s*[|—–·•:»/-]\s/, '').trim() };
  return { pos: 'none', sep: null, meaning: title };
}

// Title Case — англійська конвенція; для кирилиці та інших писемностей регістр не оцінюємо (власні назви з великої)
function caseStyle(s) {
  const letters = s.match(/\p{L}/gu) || [];
  if (letters.filter(c => /[A-Za-z]/.test(c)).length < letters.length * 0.8) return null;
  const words = s.split(/\s+/).slice(1).map(w => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
    .filter(w => w.length >= 4 && !/^\p{Lu}+$/u.test(w));
  if (!words.length) return null;
  const up = words.filter(w => /^\p{Lu}/u.test(w)).length / words.length;
  return up >= 0.6 ? 'Title Case' : up <= 0.25 ? 'як у реченні' : 'змішаний';
}

// ---------- запуск ----------
const chromium = await loadChromium();
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: opt.width, height: opt.height } });

let urls = inputs, source = 'список з аргументів';
if (inputs.length === 1) {
  const start = inputs[0];
  let found = [];
  if (/^https?:/.test(start)) { found = await fromSitemap(new URL(start).origin); source = 'sitemap.xml'; }
  if (!found.length) {
    source = 'посилання головної';
    const p = await context.newPage();
    try {
      await p.goto(start, { waitUntil: 'load', timeout: 45000 });
      found = await p.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => a.href));
    } catch {}
    await p.close();
    const o = new URL(start);
    found = found.filter(u => {
      try {
        const x = new URL(u);
        if (x.protocol !== o.protocol) return false;
        if (x.protocol === 'file:') return fs.existsSync(fileURLToPath(normUrl(u)));
        return x.origin === o.origin;
      } catch { return false; }
    });
  }
  urls = pickPages(start, found);
}

const base = new URL(urls[0]);
const short = u => {
  const x = new URL(u);
  if (x.protocol === 'file:') return path.relative(path.dirname(fileURLToPath(base)), fileURLToPath(x)) || path.basename(fileURLToPath(x));
  return decodeURI(x.pathname) + x.search;
};

console.log(`\nСторінки: ${source}, до ${opt.max}, ширина ${opt.width}`);
if (opt.shots) fs.mkdirSync(opt.shots, { recursive: true });
const pages = [];
const shots = [];
for (const [i, url] of urls.entries()) {
  if (pages.length >= opt.max) break;
  const page = await context.newPage();
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    if (res && res.status() >= 400) { console.log(`  · ${short(url)}: ${res.status()}, пропускаю`); await page.close(); continue; }
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(400);
    const d = await page.evaluate(collect);
    d.short = short(url);
    pages.push(d);
    if (opt.shots) {
      const file = path.join(opt.shots, `${String(i + 1).padStart(2, '0')}_${(d.short.replace(/[^\w.-]+/g, '_').replace(/^_|_$/g, '') || 'home').slice(0, 60)}.png`);
      await page.screenshot({ path: file });
      shots.push({ file, label: d.short });
    }
  } catch (e) {
    console.log(`  · ${short(url)}: не відкрилась (${e.message.split('\n')[0]})`);
  }
  await page.close();
}
if (pages.length < 2) {
  console.log('  Для порівняння потрібні щонайменше дві сторінки.');
  await browser.close();
  process.exit(2);
}
for (const p of pages) console.log(`  ${p.short}`);

const issues = [];
const score = new Map(pages.map(p => [p.short, 0]));
const issue = (level, group, text, list = []) => {
  issues.push({ level, group, text });
  for (const s of list) score.set(s, (score.get(s) || 0) + (level === '✗' ? 2 : 1));
};
const few = (arr, n = 4) => arr.length > n ? arr.slice(0, n).join(', ') + ` і ще ${arr.length - n}` : arr.join(', ');
const enough = pages.length >= 3;

// --- назва продукту ---
const host = base.protocol === 'file:' ? '' : base.hostname.replace(/^www\./, '');
const brand = opt.brand
  || majority([...pages.map(p => p.website?.name), ...pages.map(p => p.ogSite), ...pages.map(p => p.appName)]).value
  || pages[0].logo?.text || host;
const key = norm(brand);
const re = key.length >= 3 ? brandRe(key) : null;

if (re) {
  const spell = new Map();
  for (const p of pages) {
    const fields = { title: p.title, 'og:title': p.ogTitle, 'og:site_name': p.ogSite, 'WebSite.name': p.website?.name, description: p.description, H1: p.h1.join(' / ') };
    for (const [f, v] of Object.entries(fields)) {
      if (!v) continue;
      for (const m of v.matchAll(re)) {
        const s = spell.get(m[0]) || spell.set(m[0], new Map()).get(m[0]);
        (s.get(f) || s.set(f, new Set()).get(f)).add(p.short);
      }
    }
  }
  if (spell.size > 1) {
    const ranked = [...spell].map(([s, fm]) => [s, fm, [...fm.values()].reduce((n, x) => n + x.size, 0)]).sort((a, b) => b[2] - a[2]);
    issue('✗', 'search', `назва продукту пишеться по-різному: ${ranked.map(([s, , n]) => `«${s}» ×${n}`).join(', ')}`);
    for (const [s, fm] of ranked.slice(1)) {
      const where = [...fm].map(([f, set]) => `${f}: ${few([...set], 3)}`).join('; ');
      issues.push({ level: ' ', group: 'search', text: `    «${s}» — ${where}` });
      for (const set of fm.values()) for (const x of set) score.set(x, score.get(x) + 1);
    }
  }
}

// --- title ---
const tparts = pages.map(p => ({ p, ...(re ? titleParts(p.title, re) : { pos: 'none', sep: null, meaning: p.title }) }));
const at = pos => tparts.filter(t => t.pos === pos);
if (at('start').length) issue('✗', 'search', `назва продукту на початку title, а сенс сторінки після неї: ${few(at('start').map(t => `${t.p.short} «${t.p.title}»`), 3)}`, at('start').map(t => t.p.short));
if (at('middle').length) issue('✗', 'search', `назва продукту посередині title: ${few(at('middle').map(t => `${t.p.short} «${t.p.title}»`), 3)}`, at('middle').map(t => t.p.short));
if (at('only').length) issue('!', 'search', `title — лише назва продукту, без сенсу сторінки: ${few(at('only').map(t => t.p.short))}`, at('only').map(t => t.p.short));
if (re && at('none').length) issue('!', 'search', `title не закінчується «<розділювач> ${brand}»: ${few(at('none').map(t => `${t.p.short} «${t.p.title}»`), 3)}`, at('none').map(t => t.p.short));
const seps = majority(tparts.filter(t => t.sep).map(t => t.sep));
if (seps.map.size > 1) {
  const odd = tparts.filter(t => t.sep && t.sep !== seps.value);
  issue('✗', 'search', `різні розділювачі перед назвою продукту: ${[...seps.map].map(([s, n]) => `«${s}» ×${n}`).join(', ')}; не «${seps.value}»: ${few(odd.map(t => t.p.short))}`, odd.map(t => t.p.short));
}
const multi = pages.filter(p => new Set(sepIn(p.title)).size > 1 || sepIn(p.title).length > 1);
if (multi.length) issue('!', 'search', `кілька розділювачів в одному title: ${few(multi.map(p => `${p.short} «${p.title}»`), 3)}`, multi.map(p => p.short));
const shout = pages.filter(p => /[?!]/.test(p.title));
if (shout.length) issue('!', 'search', `питання чи оклик у title (Google такий title часто переписує): ${few(shout.map(p => `${p.short} «${p.title}»`), 3)}`, shout.map(p => p.short));
const long = pages.filter(p => [...p.title].length > 60);
if (long.length) issue('!', 'search', `title довший за 60 знаків, у видачі обріжеться: ${few(long.map(p => `${p.short} (${[...p.title].length})`))}`, long.map(p => p.short));
const cases = majority(tparts.map(t => caseStyle(t.meaning)));
if (cases.map.size > 1) {
  const odd = tparts.filter(t => { const c = caseStyle(t.meaning); return c && c !== cases.value; });
  issue('!', 'search', `різний регістр title: ${[...cases.map].map(([c, n]) => `${c} ×${n}`).join(', ')}; інакше: ${few(odd.map(t => `${t.p.short} «${t.meaning}»`), 3)}`, odd.map(t => t.p.short));
}
for (const [t, n] of majority(pages.map(p => p.title)).map) if (n > 1) {
  const list = pages.filter(p => p.title === t).map(p => p.short);
  issue('✗', 'search', `однаковий title на ${n} сторінках «${t}»: ${few(list)}`, list);
}

// --- description ---
const noDesc = pages.filter(p => !p.description);
if (noDesc.length) issue('✗', 'search', `нема meta description: ${few(noDesc.map(p => p.short))}`, noDesc.map(p => p.short));
for (const [d, n] of majority(pages.map(p => p.description)).map) if (n > 1) {
  const list = pages.filter(p => p.description === d).map(p => p.short);
  issue('✗', 'search', `однаковий description на ${n} сторінках: ${few(list)}`, list);
}
const dlong = pages.filter(p => p.description && [...p.description].length > 160);
if (dlong.length) issue('!', 'search', `description довший за 160 знаків: ${few(dlong.map(p => `${p.short} (${[...p.description].length})`))}`, dlong.map(p => p.short));
const sentences = new Map();
for (const p of pages) for (const s of new Set((p.description || '').split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(x => x.length >= 25)))
  (sentences.get(s.toLowerCase()) || sentences.set(s.toLowerCase(), { s, list: [] }).get(s.toLowerCase())).list.push(p.short);
for (const { s, list } of sentences.values()) if (list.length > 1 && new Set(pages.filter(p => list.includes(p.short)).map(p => p.description)).size > 1)
  issue('!', 'search', `те саме речення в description ${list.length} сторінок «${s.slice(0, 70)}»: ${few(list)}`, list);

// --- назва сайту ---
const ws = pages.find(p => p.website?.name);
if (!ws) issue('!', 'search', `нема JSON-LD WebSite з name на головній: Google покаже над результатом ${host ? `домен «${host}»` : 'домен'}, а не «${brand}»`);
else {
  const og = pages.find(p => p.ogSite)?.ogSite;
  if (og && og !== ws.website.name) issue('✗', 'search', `og:site_name «${og}» ≠ WebSite.name «${ws.website.name}»`);
}

// --- злиплий текст, приховане меню, cookie ---
const glued = pages.filter(p => p.glue.length);
if (glued.length) {
  const ex = [...new Set(glued.flatMap(p => p.glue))];
  issue('✗', 'search', `злиплий текст (рядкові елементи, поставлені блоками, без пробілу між ними в HTML: так їх бачить пошук): ${few(glued.map(p => `${p.short} ×${p.glue.length}`))}`, glued.map(p => p.short));
  issues.push({ level: ' ', group: 'search', text: `    напр.: ${ex.slice(0, 5).map(e => `«${e}»`).join(', ')}` });
}
const hid = pages.filter(p => p.hiddenNav);
if (hid.length) issue('!', 'search', `прихований текст у меню без data-nosnippet (може стати сніпетом): ${few(hid.map(p => `${p.short} (${p.hiddenNav.n} знаків, «${p.hiddenNav.ex[0]}»)`), 2)}`, hid.map(p => p.short));
const ck = pages.filter(p => p.cookie);
if (ck.length) issue('!', 'search', `банер cookie без data-nosnippet: ${few(ck.map(p => p.short))} («${ck[0].cookie}»)`);

// --- лого ---
const withLogo = pages.filter(p => p.logo);
const noLogo = pages.filter(p => !p.logo);
if (withLogo.length && noLogo.length) issue('✗', 'design', `не знайшов лого в шапці: ${few(noLogo.map(p => p.short))}`, noLogo.map(p => p.short));
for (const [k, label, lvl] of [['art', 'файл / SVG', '✗'], ['text', 'текст', '✗'], ['font', 'шрифт тексту', '✗'], ['size', 'розмір', '✗'], ['left', 'відступ зліва', '!']]) {
  const m = majority(withLogo.map(p => p.logo[k]));
  if (m.map.size < 2) continue;
  const odd = withLogo.filter(p => p.logo[k] !== m.value);
  issue(lvl, 'design', `лого: ${label} «${m.value}» на ${m.count} стор., інакше: ${few(odd.map(p => `${p.short} «${p.logo[k]}»`), 3)}`, odd.map(p => p.short));
}

// --- шапка і футер ---
for (const [k, label] of [['nav', 'пункти шапки'], ['foot', 'пункти футера']]) {
  const m = majority(pages.map(p => p[k] && p[k].join(' · ')));
  if (m.map.size < 2 || !enough) continue;
  const ref = m.value ? m.value.split(' · ') : [];
  for (const p of pages.filter(p => p[k] && p[k].join(' · ') !== m.value)) {
    const plus = p[k].filter(x => !ref.includes(x)), minus = ref.filter(x => !p[k].includes(x));
    const diff = [plus.length ? '+' + few(plus, 3) : '', minus.length ? '−' + few(minus, 3) : ''].filter(Boolean).join('; ') || 'інший порядок';
    issue('!', 'design', `${label} відрізняються: ${p.short} (${diff})`, [p.short]);
  }
}

// --- типографіка за ролями ---
for (const role of ['H1', 'H2', 'H3', 'текст']) {
  const has = pages.filter(p => p.roles[role]);
  if (has.length < 2) continue;
  const fam = majority(has.map(p => p.roles[role].fam));
  const oddF = has.filter(p => p.roles[role].fam !== fam.value);
  if (oddF.length) issue('✗', 'design', `${role}: шрифт «${fam.value}» на ${fam.count} стор., інший: ${few(oddF.map(p => `${p.short} «${p.roles[role].fam}»`), 3)}`, oddF.map(p => p.short));
  const st = r => `${r.weight} ${r.ls === 'normal' ? 'трекінг 0' : 'трекінг ' + r.ls}${r.tt !== 'none' ? ' ' + r.tt : ''}`;
  const sty = majority(has.map(p => st(p.roles[role])));
  const oddS = has.filter(p => st(p.roles[role]) !== sty.value && !oddF.includes(p));
  if (oddS.length) issue('!', 'design', `${role}: накреслення «${sty.value}» на ${sty.count} стор., інше: ${few(oddS.map(p => `${p.short} «${st(p.roles[role])}»`), 3)}`, oddS.map(p => p.short));
  const sz = majority(has.map(p => p.roles[role].size));
  const oddZ = has.filter(p => Math.abs(p.roles[role].size - sz.value) > 2);
  if (oddZ.length && enough) issue('!', 'design', `${role}: розмір ${sz.value}px на ${sz.count} стор., інший: ${few(oddZ.map(p => `${p.short} ${p.roles[role].size}px`), 4)}`, oddZ.map(p => p.short));
}

// --- шрифти, що є лише на частині сторінок ---
const share = p => { const t = Object.values(p.fonts).reduce((a, b) => a + b, 0) || 1; return Object.fromEntries(Object.entries(p.fonts).map(([f, n]) => [f, n / t])); };
const shares = pages.map(p => ({ p, s: share(p) }));
const allFams = new Set(shares.flatMap(x => Object.keys(x.s).filter(f => x.s[f] >= 0.03)));
if (enough) for (const f of allFams) {
  const on = shares.filter(x => (x.s[f] || 0) >= 0.01);
  if (on.length < pages.length / 2) issue('!', 'design', `шрифт «${f}» лише на ${on.length} з ${pages.length} стор.: ${few(on.map(x => `${x.p.short} ${Math.round(x.s[f] * 100)}%`), 4)}`, on.map(x => x.p.short));
}
const many = shares.filter(x => Object.values(x.s).filter(v => v >= 0.02).length > 3);
if (many.length) issue('!', 'design', `більше трьох шрифтів на сторінці: ${few(many.map(x => `${x.p.short} (${Object.keys(x.s).filter(f => x.s[f] >= 0.02).join(', ')})`), 2)}`, many.map(x => x.p.short));

// --- фон, favicon, theme-color, lang ---
for (const [k, label, lvl] of [['pageBg', 'фон сторінки', '!'], ['icons', 'набір favicon', '!'], ['themeColor', 'theme-color', '!'], ['lang', 'lang', '!']]) {
  const m = majority(pages.map(p => p[k]));
  if (m.map.size < 2) continue;
  const odd = pages.filter(p => p[k] !== m.value);
  issue(lvl, 'design', `${label} «${m.value}» на ${m.count} стор., інакше: ${few(odd.map(p => `${p.short} «${p[k] ?? '—'}»`), 3)}`, odd.map(p => p.short));
}

// --- кнопки і кольори, що є лише на одній сторінці ---
if (enough) {
  const bsig = new Map();
  for (const p of pages) for (const b of p.buttons) {
    const e = bsig.get(b.sig) || bsig.set(b.sig, { pages: new Set(), label: b.label, n: 0 }).get(b.sig);
    e.pages.add(p.short); e.n++;
  }
  const lone = [...bsig].filter(([, e]) => e.pages.size === 1).sort((a, b) => b[1].n - a[1].n);
  for (const [sig, e] of lone.slice(0, 6)) issue('!', 'design', `кнопка лише на одній сторінці: ${[...e.pages][0]} «${e.label}» ×${e.n} (${sig})`, [...e.pages]);
  if (lone.length > 6) issues.push({ level: ' ', group: 'design', text: `    і ще ${lone.length - 6} таких кнопок` });

  const cpages = new Map();
  for (const p of pages) for (const [c, n] of Object.entries(p.colors)) {
    const e = cpages.get(c) || cpages.set(c, new Map()).get(c);
    e.set(p.short, n);
  }
  const loneC = [...cpages].filter(([, m]) => m.size === 1 && [...m.values()][0] >= 6).sort((a, b) => [...b[1].values()][0] - [...a[1].values()][0]);
  if (loneC.length) issue('!', 'design', `кольори лише на одній сторінці: ${few(loneC.map(([c, m]) => `${c} ×${[...m.values()][0]} на ${[...m.keys()][0]}`), 6)}`, [...new Set(loneC.slice(0, 6).map(([, m]) => [...m.keys()][0]))]);
}

// ---------- звіт ----------
const print = (group, title) => {
  const list = issues.filter(i => i.group === group);
  console.log(`\n${title}`);
  if (!list.length) console.log('  ✓ розбіжностей нема');
  for (const i of list) console.log(i.level === ' ' ? `  ${i.text}` : `  ${i.level} ${i.text}`);
};
console.log(`\nНазва продукту: «${brand}»${opt.brand ? '' : ' (з WebSite.name / og:site_name / лого; інакше задай --brand)'}`);
print('search', 'Пошук: title, description, назва сайту');
print('design', 'Дизайн між сторінками');


if (opt.shots && shots.length) {
  const cells = shots.map(s => `<figure><img src="${pathToFileURL(s.file).href}"><figcaption>${s.label.replace(/</g, '&lt;')}</figcaption></figure>`).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:16px;font:13px system-ui;background:#ddd}main{display:grid;grid-template-columns:repeat(4,360px);gap:16px}figure{margin:0}img{width:360px;display:block;box-shadow:0 0 0 1px #0002}figcaption{padding:4px 0;word-break:break-all}</style><main>${cells}</main>`;
  const sheetHtml = path.join(opt.shots, 'sheet.html');
  fs.writeFileSync(sheetHtml, html);
  const p = await context.newPage();
  await p.setViewportSize({ width: 4 * 360 + 3 * 16 + 32, height: 600 });
  await p.goto(pathToFileURL(sheetHtml).href, { waitUntil: 'load' });
  await p.screenshot({ path: path.join(opt.shots, 'sheet.png'), fullPage: true });
  await p.close();
  console.log(`\nПерші екрани поруч: ${path.join(opt.shots, 'sheet.png')} — звір лого, шапку й шрифти очима.`);
}

const errors = issues.filter(i => i.level === '✗').length, warns = issues.filter(i => i.level === '!').length;
console.log(`\nПідсумок: помилок ${errors}, уваги ${warns}. Помилка: ✗, увага: !.`);
await browser.close();
process.exit(errors ? 1 : 0);
