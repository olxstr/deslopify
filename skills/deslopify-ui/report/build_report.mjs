#!/usr/bin/env node
// Збирає сторінку-звіт deslopify-ui (публікується артефактом): зверху хлібні крихти
// olxstr.cc › Deslopify › <сайт> (Deslopify — посилання, лише якщо в audit.json є deslopifyUrl), ліворуч заголовок, донат з оцінкою і список порушених правил, праворуч деталі
// правила, на яке навели: чому це погано, у чому проблема на сайті, скріншоти. Блідо-рожева частина донату перемикає
// список на дотримані правила, рожева — назад на порушені. На вузькому екрані деталі розгортаються під рядком.
//
//   node build_report.mjs <audit.json> [-o <тека>] [--index] [--no-shots] [--fresh]
//
// -o       тека звіту
// --index  оновити index.html у батьківській теці (список усіх звітів) — для хостингу кількох звітів поруч
// --fresh  зняти всі кадри заново (інакше незмінені кадри беруться з попередньої збірки)
//
// audit.json:
//   { "product": "Prettifai", "site": "prettif.ai", "url": "https://…", "date": "2026-12-16",
//     "hide": ["css банерів cookie й попапів, що ховаються перед кадрами"],
//     "results": { "<section>.<rule>": {
//        "status": "violated|fixed|passed|unchecked|na",
//        "problem": "що саме не так на цьому сайті" | [ { "text": "Space Grotesk", "shot": { …кадр… } }, … ],
//        "why": "необов'язково: інше пояснення, ніж у rules.json",
//        "note": "для passed / unchecked / na: одне речення",
//        "shots": [ …кадри «було»… ],
//        "done": "режим fix: що зроблено, одним реченням", "after": [ …кадри «стало»… ] } } }
//   "mode": "review" (за замовчуванням) або "fix".
// review: заголовок «Що на <product> створює враження ШІ-бурди?», список порушень, рішень нема.
// fix: заголовок «Що на <product> створювало враження ШІ-бурди», список виправленого; під кадрами «Було» стоять
//      кадри «Стало» з тим самим описом і "after": true (щоб кадр «було», знятий до правок, не перезаписався).
//      У масиві problem кадр «стало» — поле "after" пункту.
// Назва правила (заголовок і в списку, і в деталях) та пояснення «чому» — з rules.json поруч.
// Правило без запису в results стає «не перевірено».
// Кадр: { "url", "select": "css", "text": "лише збіги з цим текстом", "width": 1440, "pad": 48,
//         "mark": false, "tight": true, "click": "css перед кадром", "nohide": true }
//         червона рамка навколо видимих збігів select (у межах ~700px від першого); "mark": false — без рамки;
//         збіги, менші за 48px, не обводяться; "tight": true — кадр рівно по елементу (зразок шрифту);
//       { "img": "шлях/до/кадру.png" } — готовий кадр (check_headings --shots, скріншот користувача);
//       { "code": "фрагмент коду", "caption": "звідки" } — доказ у коді (CSS, <head>), показується блоком коду.
// Текст: `код` стає <code>, http-адреси — посиланнями, рядки «- …» — списком, \n — новий абзац.

import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
let src = null, outDir = null, shotsOn = true, fresh = false, index = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '-o' || argv[i] === '--out') outDir = argv[++i];
  else if (argv[i] === '--no-shots') shotsOn = false;
  else if (argv[i] === '--fresh') fresh = true;
  else if (argv[i] === '--index') index = true;
  else if (argv[i] === '-h' || argv[i] === '--help') { console.log('node build_report.mjs <audit.json> [-o <тека>] [--index] [--no-shots] [--fresh]'); process.exit(0); }
  else src = argv[i];
}
if (!src) { console.error('Дай audit.json (--help).'); process.exit(2); }
src = path.resolve(src);
const audit = JSON.parse(fs.readFileSync(src, 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(here, 'rules.json'), 'utf8'));
const out = path.resolve(outDir || path.join(path.dirname(src), 'deslopify-report'));
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });

const HOME = { name: 'olxstr.cc', url: 'https://olxstr.cc/' };

// ---------- правила ----------
const STATUSES = ['violated', 'fixed', 'passed', 'unchecked', 'na'];
const LABEL = { violated: 'Порушено', fixed: 'Виправлено', passed: 'Дотримано', unchecked: 'Не перевірено', na: 'Не стосується' };
const known = new Set();
const items = [];
for (const sec of catalog.sections) for (const r of sec.rules) {
  const id = `${sec.id}.${r.id}`;
  known.add(id);
  const res = (audit.results || {})[id] || {};
  const status = STATUSES.includes(res.status) ? res.status : 'unchecked';
  if (res.status && !STATUSES.includes(res.status)) console.warn(`! ${id}: невідомий status «${res.status}», ставлю «unchecked»`);
  items.push({
    id, key: id.replace(/[^\w]+/g, '-'), sec: sec.name, secId: sec.id, rule: r.text, why: res.why ?? r.why ?? '', status,
    problem: res.problem ?? res.found ?? null, note: res.note ?? null, shots: res.shots || [], evidence: [],
    done: res.done ?? null, after: res.after || [], afterEv: [],
  });
}
for (const id of Object.keys(audit.results || {})) if (!known.has(id)) console.warn(`! ${id}: такого правила нема в rules.json, пропускаю`);
const missing = items.filter(i => !(audit.results || {})[i.id]);
if (missing.length) console.warn(`! без запису в results (стали «не перевірено»): ${missing.map(i => i.id).join(', ')}`);
const bare = items.filter(i => i.status === 'violated' && !i.shots.length && !(Array.isArray(i.problem) && i.problem.some(p => p.shot)));
if (bare.length) console.warn(`! порушення без кадру (додай shots): ${bare.map(i => i.id).join(', ')}`);

// ---------- скріншоти ----------
async function loadChromium() {
  const dirs = [process.cwd(), path.join(process.cwd(), 'tools'), path.join(process.cwd(), 'scripts'), here, path.dirname(here)];
  if (process.env.PLAYWRIGHT_DIR) dirs.unshift(process.env.PLAYWRIGHT_DIR);
  try { dirs.push(execSync('npm root -g', { encoding: 'utf8' }).trim()); } catch {}
  for (const d of dirs) {
    try {
      const file = createRequire(path.join(d, 'noop.js')).resolve('playwright');
      const m = await import(pathToFileURL(file).href);
      return m.chromium || m.default.chromium;
    } catch {}
  }
  console.error('Не знайшов playwright: npm i -D playwright && npx playwright install chromium (або PLAYWRIGHT_DIR). Або --no-shots.');
  process.exit(2);
}

const pathOf = u => { try { const x = new URL(u); return decodeURI(x.pathname) || '/'; } catch { return u || ''; } };
const hide = audit.hide || [];

async function capture(browser, s, file) {
  const width = s.width || 1440;
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 3, isMobile: width < 1024, hasTouch: width < 1024 });
  const page = await ctx.newPage();
  try {
    await page.goto(s.url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    if (!s.nohide && hide.length) await page.addStyleTag({ content: `${hide.join(',')}{display:none!important}` });
    if (s.click) { await page.click(s.click, { timeout: 5000 }).catch(() => {}); await page.waitForTimeout(600); }
    const found = await page.evaluate(({ sel, text }) => {
      const e = [...document.querySelectorAll(sel)].find(x => x.getClientRects().length && (!text || x.textContent.includes(text)));
      if (!e) return false;
      e.scrollIntoView({ block: 'center' });
      return true;
    }, { sel: s.select, text: s.text });
    if (!found) { console.warn(`! кадр ${s.url} «${s.select}»: елемент не знайдено`); return false; }
    await page.waitForTimeout(1300);
    const clip = await page.evaluate(({ sel, pad, text, mark, tight }) => {
      // tight: рамка рівно по тексту елемента (зразок шрифту), а не по всій його коробці
      const box = e => { if (!tight) return e.getBoundingClientRect(); const rg = document.createRange(); rg.selectNodeContents(e); return rg.getBoundingClientRect(); };
      const rects = [...document.querySelectorAll(sel)].filter(e => !text || e.textContent.includes(text))
        .map(box).filter(r => r.width > 0 && r.height > 0)
        .map(r => ({ x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }));
      const fy = rects[0].y;
      const near = (tight ? rects.slice(0, 1) : rects.filter(r => Math.abs(r.y - fy) < 700)).slice(0, 12);
      // дрібне (іконка, лінія) рамкою не обводимо: вона закрила б саму проблему; кадр тісніший і крупніший
      const small = near.every(r => r.w < 48 && r.h < 48);
      if (small) pad = Math.min(pad, 36);
      for (const r of (mark === false || small || tight) ? [] : near) {
        const d = document.createElement('div');
        Object.assign(d.style, {
          position: 'absolute', left: `${r.x - 5}px`, top: `${r.y - 5}px`, width: `${r.w + 10}px`, height: `${r.h + 10}px`,
          border: '2px solid #dc3c3d', borderRadius: '6px', boxShadow: '0 0 0 2px rgba(255,255,255,.9)', zIndex: 2147483647, pointerEvents: 'none',
        });
        document.documentElement.appendChild(d);
      }
      const W = document.documentElement.clientWidth, H = document.documentElement.scrollHeight;
      let x1 = Math.min(...near.map(r => r.x)) - pad, y1 = Math.min(...near.map(r => r.y)) - pad;
      let x2 = Math.max(...near.map(r => r.x + r.w)) + pad, y2 = Math.max(...near.map(r => r.y + r.h)) + pad;
      const minW = tight ? 0 : Math.min(W, small ? 360 : 760);
      if (x2 - x1 < minW) { const c = (x1 + x2) / 2; x1 = c - minW / 2; x2 = c + minW / 2; }
      if (x1 < 0) { x2 -= x1; x1 = 0; }
      if (x2 > W) { x1 = Math.max(0, x1 - (x2 - W)); x2 = W; }
      y1 = Math.max(0, y1); y2 = Math.min(H, y2, y1 + 1100);
      return { x: Math.round(x1), y: Math.round(y1), width: Math.round(x2 - x1), height: Math.round(y2 - y1) };
    }, { sel: s.select, pad: s.pad ?? (s.tight ? 6 : 48), text: s.text, mark: s.mark, tight: s.tight });
    await page.screenshot({ path: file, type: 'jpeg', quality: 82, clip, fullPage: true });
    fs.writeFileSync(file + '.json', JSON.stringify({ w: clip.width, h: clip.height }));
    return true;
  } catch (e) {
    console.warn(`! кадр ${s.url}: ${e.message.split('\n')[0]}`);
    return false;
  } finally { await ctx.close(); }
}

// кадр названо за хешем його опису: незмінений кадр береться з попередньої збірки (--fresh знімає все заново)
const hash = o => { let h = 0; for (const c of JSON.stringify(o)) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
const shotName = (it, s) => `${it.key}-${hash([s, hide])}.jpg`;
const allShots = items.flatMap(it => [
  ...it.shots.map(s => [it, s, null, 'before']),
  ...it.after.map(s => [it, { mark: false, ...s, after: true }, null, 'after']),
  ...(Array.isArray(it.problem) ? it.problem.filter(p => p.shot).map(p => [it, p.shot, p, 'before']) : []),
  ...(Array.isArray(it.problem) ? it.problem.filter(p => p.after).map(p => [it, { mark: false, ...p.after, after: true }, p, 'after']) : []),
]);
const needBrowser = shotsOn && allShots.some(([it, s]) => s.url && (fresh || !fs.existsSync(path.join(out, 'shots', shotName(it, s)))));
const browser = needBrowser ? await (await loadChromium()).launch() : null;
const copied = new Map(); // той самий готовий кадр у кількох правилах копіюється один раз
const used = new Set();
const resolveShot = async (it, s) => {
  if (s.code) return { code: s.code, caption: s.caption || '' };
  if (s.img) {
    const from = path.resolve(path.dirname(src), s.img);
    if (!fs.existsSync(from)) { console.warn(`! ${it.id}: нема файлу ${from}`); return null; }
    let name = copied.get(from);
    if (!name) { name = `${it.key}-${hash(from)}${path.extname(from).toLowerCase()}`; fs.copyFileSync(from, path.join(out, 'shots', name)); copied.set(from, name); }
    used.add(name);
    return { src: `shots/${name}`, alt: s.alt || it.rule };
  }
  if (!shotsOn) return null;
  const name = shotName(it, s), file = path.join(out, 'shots', name);
  if ((!fresh && fs.existsSync(file)) || await capture(browser, s, file)) {
    used.add(name); used.add(name + '.json');
    let size = null;
    try { size = JSON.parse(fs.readFileSync(file + '.json', 'utf8')); } catch {}
    return { src: `shots/${name}`, alt: s.alt || `${it.rule}: ${pathOf(s.url)}, ${s.width || 1440} px`, tight: !!s.tight, size };
  }
  return null;
};
for (const [it, s, p, phase] of allShots) {
  const ev = await resolveShot(it, s);
  if (!ev) continue;
  if (phase === 'after') { if (p) p.evAfter = ev; else it.afterEv.push(ev); }
  else if (p) p.ev = ev; else it.evidence.push(ev);
}
if (browser) await browser.close();
for (const f of fs.readdirSync(path.join(out, 'shots'))) if (!used.has(f)) fs.rmSync(path.join(out, 'shots', f)); // старі кадри

// ---------- HTML ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const inline = s => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/(https?:\/\/[^\s<]+[^\s<.,;:)»])/g, '<a href="$1">$1</a>');
const fmt = s => {
  const out = [];
  let list = [];
  const flush = () => { if (list.length) { out.push(`<ul class="pl">${list.map(x => `<li>${x}</li>`).join('')}</ul>`); list = []; } };
  for (const line of String(s ?? '').split('\n')) {
    const m = line.match(/^\s*[-•]\s+(.*)$/);
    if (m) list.push(inline(m[1]));
    else { flush(); if (line.trim()) out.push(`<p>${inline(line)}</p>`); }
  }
  flush();
  return out.join('');
};
const pair = (before, after) => after ? `<div class="ba"><div class="was">${evHtml(before, 'Було')}</div><div class="now">${evHtml(after, 'Стало')}</div></div>` : evHtml(before);
const evHtml = (ev, tag) => tag ? `<div class="tagged"><span class="tag">${tag}</span>${evHtml(ev)}</div>` : ev.code
  ? `<figure class="code">${ev.caption ? `<p>${inline(ev.caption)}</p>` : ''}<pre><code>${esc(ev.code)}</code></pre></figure>`
  : `<img src="${esc(ev.src)}" alt="${esc(ev.alt)}" loading="lazy"${ev.tight && ev.size ? ` style="width:${Math.round(ev.size.w * (ev.size.h < 40 ? 2 : 1))}px"` : ''}>`;
const problemHtml = p => Array.isArray(p)
  ? `<ul class="fl">${p.map(x => `<li><p>${inline(x.text)}</p>${x.ev ? pair(x.ev, x.evAfter) : ''}</li>`).join('')}</ul>`
  : fmt(p);
const problemText = p => Array.isArray(p) ? p.map(x => x.text).join(', ') : String(p ?? '').replace(/\n\s*[-•]\s*/g, '; ').replace(/^\s*[-•]\s*/, '');
// після «з»: з 1 правила, з 2 правил, з 21 правила
const ofRules = n => `з ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'правила' : 'правил'}`;

const count = s => items.filter(i => i.status === s).length;
const V = count('violated'), F = count('fixed'), P = count('passed');
const total = V + F + P;
const product = audit.product || audit.site || 'сайті';
const site = audit.site || product;
const fixMode = audit.mode === 'fix';
const headline = fixMode ? `Що на ${product} створювало враження ШІ-бурди` : `Що на ${product} створює враження ШІ-бурди?`;
// назва продукту виділена кольором і шрифтом (Dela Gothic One, Google Fonts, лише гліфи назви)
const headlineHtml = esc(headline).replace(esc(product), `<span class="prod">${esc(product)}</span>`);
const view = s => (s === 'violated' ? 'violated' : s === 'fixed' ? 'fixed' : 'rest');
const startView = fixMode && F ? 'fixed' : 'violated';

// донат: рожеве — порушені, синє — виправлені, сіре — решта; сегмент перемикає список
const segs = [['violated', V], ['fixed', F], ['rest', P]].filter(([, v]) => v > 0);
const SEG_LABEL = { violated: 'Порушено', fixed: 'Виправлено', rest: 'Дотримано' };
const R = 50, C = 2 * Math.PI * R, GAP = segs.length > 1 ? 1.1 : 0;
let acc = 0;
const ring = segs.map(([s, v]) => {
  const len = (v / total) * C;
  const tip = `${SEG_LABEL[s]}: ${v} ${ofRules(total)} (${Math.round((v / total) * 100)} %)`;
  const el = `<circle class="seg ${s}" role="button" tabindex="0" aria-label="Показати: ${SEG_LABEL[s].toLowerCase()}" aria-pressed="${s === startView}" data-f="${s}" data-tip="${tip}" cx="60" cy="60" r="${R}" stroke-dasharray="${(len - GAP).toFixed(2)} ${(C - len + GAP).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"/>`;
  acc += len;
  return el;
}).join('');
const center = `<b>${V}</b><span>${ofRules(total)} порушено${F ? `, ${F} виправлено` : ''}</span>`;


const detail = it => {
  const body = ['violated', 'fixed'].includes(it.status)
    ? (it.problem ? `<div class="pb">${problemHtml(it.problem)}</div>` : '')
    : `<div class="pb"><p class="st"><i class="sw ${it.status}"></i>${LABEL[it.status]}</p>${it.note ? fmt(it.note) : ''}</div>`;
  const n = Math.max(it.evidence.length, it.afterEv.length);
  const ev = Array.from({ length: n }, (_, i) => it.evidence[i] && it.afterEv[i] ? pair(it.evidence[i], it.afterEv[i]) : evHtml(it.evidence[i] || it.afterEv[i], it.evidence[i] ? (it.afterEv.length ? 'Було' : null) : 'Стало')).join('');
  const done = it.status === 'fixed' && it.done ? `<p class="done">${inline(it.done)}</p>` : '';
  return `<h2 class="dt">${esc(it.rule)}</h2>${it.why ? `<p class="why">${inline(it.why)}</p>` : ''}${body}${done}${ev ? `<div class="shots">${ev}</div>` : ''}`;
};

const groups = catalog.sections.map(sec => {
  const list = items.filter(i => i.secId === sec.id);
  const v = list.filter(i => i.status === 'violated').length;
  const checked = list.filter(i => ['violated', 'fixed', 'passed'].includes(i.status)).length;
  const rows = list.map(it => `<li class="it" data-v="${view(it.status)}"${view(it.status) === startView ? '' : ' hidden'}><button class="row" id="r-${it.key}" data-k="${it.key}" aria-expanded="false"><i class="sw ${it.status}"></i><span>${esc(it.rule)}</span></button><div class="det" id="d-${it.key}" hidden>${detail(it)}</div></li>`).join('');
  return `<section class="grp"${list.some(i => view(i.status) === startView) ? '' : ' hidden'}><h2>${esc(sec.name)} <span>${checked ? `порушено ${v} з ${checked}` : 'не перевірено'}</span></h2><ul>${rows}</ul></section>`;
}).join('');

const first = items.find(i => view(i.status) === startView) || items[0];
const json = o => JSON.stringify(o).replace(/</g, '\\u003c');
const issues = items.filter(i => i.status === 'violated').map(i => ({ sec: i.sec, title: i.rule, text: problemText(i.problem) }));

// шрифт звіту: Commissioner (Google Fonts, OFL, повна українська кирилиця)
const FONTS = () => '';
const FONT_LINK = '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Commissioner:wght@400;600;800;900&display=swap">';
// нейтральний сірий + рожевий акцент
// пастельна гама в рожевому: рум'яна панель, блідо-рожевий для дотриманого, рожевий акцент, біла кнопка
const BASE = `:root{color-scheme:light dark;--bg:light-dark(#fffbfc,#181415);--side:light-dark(#fbeff3,#231b1e);--ink:light-dark(#231f20,#f5efef);--mute:light-dark(#6f6668,#b9aeaf);--line:light-dark(rgba(35,31,32,.12),rgba(255,255,255,.12));--hov:light-dark(rgba(35,31,32,.06),rgba(255,255,255,.07));--pink:light-dark(#d6336c,#ff6f9d);--pink-ink:light-dark(#ffffff,#181415);--btn:#ffffff;--btn-hover:#fff4f8;--btn-ink:#231f20;--fix:light-dark(#3a86d6,#6aa8ec);--ok:light-dark(#f4c6d6,#6a3a4b);--crumb:light-dark(#ece5e3,#3a3233)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
html,body{margin:0}
body{background:var(--bg);color:var(--ink);font:16px/1.55 "Commissioner",sans-serif;overflow-x:clip}
a{color:var(--pink);text-underline-offset:2px}
@media(hover:hover){a:hover{text-decoration-thickness:2px}}
code{font:inherit;background:var(--hov);border-radius:4px;padding:0 4px;overflow-wrap:anywhere}
button{font:inherit;color:inherit;background:none;border:0;margin:0;cursor:pointer;text-align:start}
:focus-visible{outline:2px solid var(--pink);outline-offset:2px}
ul,ol{list-style:none;margin:0;padding:0}
h1{font:900 clamp(26px,2.6vw,38px)/1.1 "Commissioner",sans-serif;margin:0;text-wrap:balance}
.crumbs ol{display:flex;flex-wrap:wrap;align-items:center;row-gap:6px;margin:0 0 52px;font-size:14px;font-weight:600}
/* шеврони заходять один в одного: вістря попереднього в виїмку наступного, між ними 3px */
.cr{display:inline-flex;align-items:center;height:32px;padding:0 20px 0 24px;margin-inline-start:-9px;text-decoration:none;clip-path:polygon(0 0,calc(100% - 12px) 0,100% 50%,calc(100% - 12px) 100%,0 100%,12px 50%);transition:background .15s}
.crumbs li:first-child .cr{margin-inline-start:0;padding-inline-start:12px;clip-path:polygon(0 0,calc(100% - 12px) 0,100% 50%,calc(100% - 12px) 100%,0 100%)}
.cr.home{background:var(--ink);color:var(--bg)}
.cr.ds{background:var(--pink);color:var(--pink-ink)}
.cr.cur{background:var(--crumb);color:var(--ink)}
@media(hover:hover){.cr.home:hover{background:var(--pink);color:var(--pink-ink)}a.cr.ds:hover{background:var(--ink);color:var(--bg)}}`;

const html = `<!DOCTYPE html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(`${site} — Deslopify`)}</title>
<meta name="description" content="${esc(`Що на ${site} видає ШІ-шаблон: порушено ${V} ${ofRules(total)} deslopify, зі скріншотами.`)}">
<meta name="claude:search" content="${esc(`Звіт deslopify для ${site}: що на сайті видає ШІ-шаблон. Ліворуч донат із часткою порушених правил і список порушень, праворуч пояснення, проблема і скріншоти. Схоже на звіт Lighthouse чи чекліст ревʼю дизайну.`)}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&display=swap&text=${encodeURIComponent(product)}">
${FONT_LINK}
<style>
${BASE}
.prod{font-family:"Dela Gothic One","Commissioner",sans-serif;font-weight:400;color:var(--pink);letter-spacing:-.01em}
.app{display:grid;grid-template-columns:minmax(360px,40%) minmax(0,1fr);min-height:100vh}
.side{background:var(--side);padding:28px max(16px,3vw) 48px}
.panel{position:sticky;top:0;height:100vh;overflow:auto;padding:40px max(16px,4vw) 64px}
.score{display:grid;grid-template-columns:184px minmax(0,1fr);gap:24px;align-items:center;margin:48px 0 28px}
.donut{position:relative;width:184px;aspect-ratio:1}
.donut svg{width:100%;height:100%;transform:rotate(-90deg);display:block;overflow:visible}
.seg{fill:none;stroke-width:14;cursor:pointer;transition:stroke-width .15s}
.seg[aria-pressed=true]{stroke-width:18}
@media(hover:hover){.seg:hover{stroke-width:18}}
.seg:focus{outline:none}.seg:focus-visible{stroke-width:20}
.donut svg:focus{outline:none}
.seg.violated{stroke:var(--pink)}.seg.fixed{stroke:var(--fix)}.seg.rest{stroke:var(--ok)}
.c{position:absolute;inset:0;display:grid;place-content:center;text-align:center;pointer-events:none;padding:0 34px}
.c b{font:900 52px/1 "Commissioner",sans-serif;color:var(--pink)}
.c span{font-size:13px;line-height:1.3;color:var(--mute);margin-top:4px}
.act{display:grid;justify-items:start;gap:22px}
.hint{margin:0;font-size:14px;color:var(--mute);max-width:26ch}
.copy{min-height:48px;padding:12px 20px;border-radius:12px;font-size:16px;font-weight:600;color:var(--btn-ink);background:var(--btn);box-shadow:0 1px 2px rgba(35,31,32,.06),0 6px 16px -6px rgba(35,31,32,.22);transition:background .2s ease,box-shadow .2s ease}
@media(hover:hover){.copy:hover{background:var(--btn-hover);box-shadow:0 1px 2px rgba(35,31,32,.06),0 10px 22px -8px rgba(35,31,32,.3)}}
.note:empty{display:none}
.keys{display:none;align-items:center;gap:6px;margin:2px 0 0;font-size:14px;color:var(--mute)}
@media(hover:hover) and (min-width:1000px){.keys{display:flex}}
.keys span{margin-inline-start:4px}
kbd{display:inline-grid;place-items:center;min-width:28px;height:28px;padding:0 6px;border-radius:7px;background:var(--bg);color:var(--ink);font:600 18px/1 "Commissioner",sans-serif;box-shadow:inset 0 -2px 0 var(--line),0 1px 2px rgba(35,31,32,.12)}
.note{margin:0}
.note{font-size:14px;color:var(--mute)}
.grp{margin-top:36px}
.grp h2{font:600 15px/1.3 "Commissioner",sans-serif;margin:0 0 6px}
.grp h2 span{font-weight:400;color:var(--mute);margin-inline-start:6px}
nav.rules{position:relative}
/* одна підкладка, що підлітає до вибраного пункту */
.hl{position:absolute;left:0;top:0;width:100%;height:44px;border-radius:10px;background:light-dark(rgba(255,255,255,.5),rgba(255,255,255,.07));pointer-events:none;opacity:0;transform:translate3d(0,0,0);transition:transform .32s cubic-bezier(.2,.8,.2,1),height .32s cubic-bezier(.2,.8,.2,1),opacity .2s ease}
.hl.on{opacity:1}
.row{position:relative;z-index:1;display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:9px 10px;border-radius:10px;font-size:15px;line-height:1.35;transition:color .2s ease}
.row .sw{transition:transform .25s cubic-bezier(.2,.8,.2,1)}
.row[aria-current=true] .sw{transform:scale(1.3)}
@media(hover:hover){.row:hover{color:var(--pink)}}
@media(max-width:999px){.hl{display:none}.row[aria-expanded=true]{background:light-dark(rgba(255,255,255,.5),rgba(255,255,255,.07))}}
.det:not([hidden]){animation:rise .28s cubic-bezier(.2,.8,.2,1)}
@keyframes rise{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
.copy,.cr,.seg{transition-duration:.2s}
.it[hidden],.grp[hidden]{display:none}
.sw{flex:none;width:10px;height:10px;border-radius:2px;display:inline-block}
.sw.violated{background:var(--pink)}.sw.fixed{background:var(--fix)}.sw.passed{background:var(--ok)}
.sw.unchecked,.sw.na{box-shadow:inset 0 0 0 1.5px var(--ok)}
.det{padding:8px 10px 24px}
.dt{font:800 clamp(24px,2.2vw,32px)/1.12 "Commissioner",sans-serif;margin:0 0 12px;text-wrap:balance;max-width:34ch}
.det .dt{display:none}
.why{margin:0 0 20px;color:var(--mute);max-width:64ch}
.pb{max-width:68ch}
.pb p{margin:0}.pb p+p{margin-top:6px}
.pl{list-style:disc;padding-inline-start:1.2em}
.pl li+li{margin-top:2px}
.st{display:flex;align-items:center;gap:8px;color:var(--mute)}
.fl{display:grid;gap:24px}
.fl p{font-weight:600;margin:0 0 8px}
.fl img{display:block;max-width:100%;height:auto;border-radius:8px;box-shadow:0 0 0 1px var(--line)}
.shots{margin-top:28px;display:grid;gap:20px}
.shots img{display:block;max-width:100%;height:auto;border-radius:10px;box-shadow:0 0 0 1px var(--line)}
.ba{display:grid;gap:12px}
.tagged{position:relative}
.tag{position:absolute;top:10px;left:10px;z-index:1;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:600;background:var(--ink);color:var(--bg)}
.now .tag{background:var(--fix);color:#fff}
.done{margin:16px 0 0;max-width:68ch}
.code{margin:0}
.code p{margin:0 0 6px;font-size:14px;color:var(--mute)}
.code pre{margin:0;padding:14px 16px;border-radius:10px;background:var(--side);overflow-x:auto;font-size:14px;line-height:1.5}
.code code{background:none;padding:0;font-family:ui-monospace,Menlo,monospace;overflow-wrap:normal}
.tip{position:fixed;z-index:10;pointer-events:none;background:var(--ink);color:var(--bg);font-size:14px;padding:6px 10px;border-radius:6px;white-space:nowrap}
@media(max-width:999px){.app{display:block}.panel{display:none}}
@media(max-width:420px){.score{grid-template-columns:1fr;justify-items:center}.act{justify-items:center;text-align:center}}
@media(prefers-reduced-motion:reduce){.seg,.cr,.hl,.row,.row .sw,.copy,kbd{transition:none;animation:none}.det:not([hidden]){animation:none}}
</style>
</head>
<body>
<div class="app">
<aside class="side">
<nav class="crumbs" aria-label="Розділи сайту"><ol>
<li><a class="cr home" href="${esc(HOME.url)}">${esc(HOME.name)}</a></li>
<li>${audit.deslopifyUrl ? `<a class="cr ds" href="${esc(audit.deslopifyUrl)}">Deslopify</a>` : '<span class="cr ds">Deslopify</span>'}</li>
<li><span class="cr cur" aria-current="page">${esc(site)}</span></li>
</ol></nav>
<h1>${headlineHtml}</h1>
<div class="score">
<div class="donut"><svg viewBox="0 0 120 120" role="group" aria-label="${esc(`Порушено ${V}, дотримано ${P} ${ofRules(total)}`)}">${ring}</svg><div class="c">${center}</div></div>
<div class="act"><button class="copy" id="copy">Скопіювати список для агента</button><p class="keys" aria-hidden="true"><kbd data-key="ArrowUp">↑</kbd><kbd data-key="ArrowDown">↓</kbd><span>для навігації між пунктами</span></p><p class="note" id="copied" aria-live="polite"></p></div>
</div>
<nav class="rules" aria-label="Правила"><span class="hl" aria-hidden="true"></span>${groups}</nav>
</aside>
<main class="panel" id="detail" aria-live="polite"><div class="pane" id="pane">${detail(first)}</div></main>
</div>
<div class="tip" id="tip" hidden></div>
<script type="application/json" id="issues">${json({ site, url: audit.url || '', date: audit.date || '', head: `Порушено ${V} ${ofRules(total)}`, issues })}</script>
<script>
{
  const panel = document.getElementById('detail');
  const pane = document.getElementById('pane');
  const nav = document.querySelector('nav.rules');
  const hl = nav.querySelector('.hl');
  const rows = [...document.querySelectorAll('.row')];
  const wide = matchMedia('(min-width: 1000px)');
  const hoverable = matchMedia('(hover: hover) and (min-width: 1000px)');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let current = rows.find(r => r.dataset.k === ${json(first.key)});
  let shown = current, pending = null, busy = false, timer = 0;

  // підкладка підлітає до вибраного рядка
  const place = (row, instant) => {
    if (!row || !wide.matches || row.closest('.it').hidden) { hl.classList.remove('on'); return; }
    const y = row.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    if (instant) hl.style.transition = 'none';
    hl.style.transform = 'translate3d(0,' + y + 'px,0)';
    hl.style.height = row.offsetHeight + 'px';
    hl.classList.add('on');
    if (instant) { hl.offsetHeight; hl.style.transition = ''; }
  };
  // вміст праворуч змінюється плавно: старий згасає, новий виринає; при швидкому проведенні береться останній
  const swap = async () => {
    if (busy) return;
    busy = true;
    while (pending && pending !== shown) {
      const row = pending;
      if (!still.matches) await pane.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(6px)' }], { duration: 120, easing: 'ease-in', fill: 'forwards' }).finished;
      const target = pending;
      pane.innerHTML = document.getElementById('d-' + target.dataset.k).innerHTML;
      panel.scrollTop = 0;
      shown = target;
      if (!still.matches) await pane.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }).finished;
      if (row === pending) break;
    }
    busy = false;
  };
  const show = (row, now) => {
    if (!row) return;
    if (current) current.removeAttribute('aria-current');
    current = row;
    row.setAttribute('aria-current', 'true');
    place(row);
    pending = row;
    clearTimeout(timer);
    timer = setTimeout(swap, now || still.matches ? 0 : 70);
  };
  if (current) current.setAttribute('aria-current', 'true');
  requestAnimationFrame(() => place(current, true));
  addEventListener('resize', () => place(current, true));
  for (const row of rows) {
    row.addEventListener('mouseenter', () => { if (hoverable.matches) show(row); });
    row.addEventListener('focus', () => { if (wide.matches) show(row); });
    row.addEventListener('click', () => {
      if (wide.matches) { show(row); return; }
      const det = document.getElementById('d-' + row.dataset.k);
      const open = row.getAttribute('aria-expanded') !== 'true';
      row.setAttribute('aria-expanded', String(open));
      det.hidden = !open;
    });
  }

  // стрілки ↑ ↓ перемикають пункти будь-де на сторінці
  addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.closest('.seg')) return;
    const vis = rows.filter(r => !r.closest('.it').hidden);
    if (!vis.length) return;
    e.preventDefault();
    const i = vis.indexOf(current);
    const next = vis[i < 0 ? 0 : Math.min(vis.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next || (next === current && i >= 0)) return;
    if (document.activeElement && document.activeElement.classList.contains('row')) next.focus({ preventScroll: true });
    if (wide.matches) show(next); else next.click();
    next.scrollIntoView({ block: 'nearest', behavior: still.matches ? 'auto' : 'smooth' });
  });

  const segs = [...document.querySelectorAll('.seg')];
  const filter = f => {
    for (const s of segs) s.setAttribute('aria-pressed', String(s.dataset.f === f));
    for (const it of document.querySelectorAll('.it')) it.hidden = it.dataset.v !== f;
    for (const g of document.querySelectorAll('.grp')) g.hidden = ![...g.querySelectorAll('.it')].some(it => !it.hidden);
    const firstVisible = rows.find(r => !r.closest('.it').hidden);
    if (wide.matches && firstVisible) show(firstVisible, true); else place(current, true);
  };
  const tip = document.getElementById('tip');
  for (const s of segs) {
    s.addEventListener('mousemove', e => { tip.textContent = s.dataset.tip; tip.hidden = false; tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 14 + 'px'; });
    s.addEventListener('mouseleave', () => { tip.hidden = true; });
    s.addEventListener('click', () => filter(s.dataset.f));
    s.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); filter(s.dataset.f); } });
  }

  const data = JSON.parse(document.getElementById('issues').textContent);
  const copied = document.getElementById('copied');
  document.getElementById('copy').addEventListener('click', () => {
    let md = '# Прибрати ШІ-вигляд: ' + data.site + (data.url ? ' (' + data.url + ')' : '') + '\\n\\n' + 'Виправ на сайті проблеми зі списку за правилами скіла deslopify-ui (/deslopify-fix). ' + data.head + (data.date ? ', аудит ' + data.date : '') + '.\\n';
    let sec = '';
    for (const f of data.issues) {
      if (f.sec !== sec) { sec = f.sec; md += '\\n## ' + sec + '\\n'; }
      md += '- [ ] ' + f.title + (f.text ? ': ' + f.text : '') + '\\n';
    }
    const n = data.issues.length, a = n % 10, b = n % 100;
    navigator.clipboard.writeText(md).then(
      () => { copied.textContent = 'Скопійовано ' + n + ' ' + (a === 1 && b !== 11 ? 'пункт' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'пункти' : 'пунктів'); },
      () => { copied.textContent = 'Не вдалося скопіювати: браузер заборонив доступ до буфера'; });
  });
}
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ product, site, url: audit.url || '', date: audit.date || '', violated: V, total }, null, 2));
console.log(`Звіт: ${path.join(out, 'index.html')}`);
console.log(`Порушено ${V} ${ofRules(total)}, виправлено ${F}, дотримано ${P}; не перевірено ${count('unchecked')}, не стосується ${count('na')}.`);

// ---------- сторінка Deslopify зі списком звітів ----------
if (index) {
  const root = path.dirname(out);
  const reports = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && fs.existsSync(path.join(root, d.name, 'report.json')))
    .map(d => ({ dir: d.name, ...JSON.parse(fs.readFileSync(path.join(root, d.name, 'report.json'), 'utf8')) }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const list = reports.map(r => `<li><a class="rp" href="${esc(encodeURIComponent(r.dir))}/"><span class="nm">${esc(r.site)}</span><span class="mt">порушено ${r.violated} ${ofRules(r.total)}${r.date ? ` · ${esc(r.date)}` : ''}</span></a></li>`).join('');
  const page = `<!DOCTYPE html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Deslopify — olxstr.cc</title>
<meta name="description" content="Аудити сайтів: що на них видає ШІ-шаблон, зі скріншотами.">
<link rel="icon" href="https://olxstr.cc/favicon.svg" type="image/svg+xml">
${FONT_LINK}
<style>
${BASE}
body{background:var(--side)}
main{max-width:860px;padding:24px max(16px,4vw) 64px}
h1{margin-bottom:32px}
.rp{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 16px;padding:16px;border-radius:10px;color:var(--ink);text-decoration:none}
@media(hover:hover){.rp:hover{background:var(--bg)}}
.nm{font:800 22px/1.2 "Commissioner",sans-serif}
.mt{color:var(--mute)}
</style>
</head>
<body>
<main>
<nav class="crumbs" aria-label="Розділи сайту"><ol>
<li><a class="cr home" href="${esc(HOME.url)}">${esc(HOME.name)}</a></li>
<li><span class="cr cur" aria-current="page">Deslopify</span></li>
</ol></nav>
<h1>Що на сайтах створює враження ШІ-бурди</h1>
<ul>${list}</ul>
</main>
</body>
</html>
`;
  fs.writeFileSync(path.join(root, 'index.html'), page);
  console.log(`Список звітів: ${path.join(root, 'index.html')} (${reports.length})`);
}
