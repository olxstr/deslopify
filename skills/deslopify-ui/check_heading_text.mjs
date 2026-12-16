#!/usr/bin/env node
// Перевіряє, що заголовки написані однаково: крапка в кінці або в усіх заголовках одного рівня, або в жодному,
// і один регістр (Title Case, де велика літера на кожному значущому слові, або як у реченні) на сторінці й на сайті.
//
//   node check_heading_text.mjs <url|файл.html> [ще…] [--levels 1-4]
//
// Заголовки капсом (text-transform: uppercase чи всі великі) у регістр не рахуються. Регістр визначається лише для
// заголовків, де після першого слова є щонайменше два значущі слова (від 4 літер, не абревіатури); власні назви
// можуть дати хибне «Title Case», тому дивись приклади. Код виходу 1, якщо є змішування.

import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import path from 'node:path';

let levels = [1, 2, 3, 4];
const urls = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--levels') { const [x, y = x] = argv[++i].split('-').map(Number); levels = []; for (let l = x; l <= y; l++) levels.push(l); }
  else if (a === '-h' || a === '--help') { console.log('node check_heading_text.mjs <url|file.html>… [--levels 1-4]'); process.exit(0); }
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

function collect(levels) {
  const out = [];
  for (const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading][aria-level]')) {
    const level = h.hasAttribute('aria-level') ? +h.getAttribute('aria-level') : +h.localName.slice(1);
    if (!levels.includes(level) || !h.checkVisibility({ visibilityProperty: true })) continue;
    const r = h.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const text = h.innerText.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    out.push({ level, text, upper: getComputedStyle(h).textTransform === 'uppercase' });
  }
  return out;
}

const letters = s => (s.match(/\p{L}/gu) || []);
function caseOf(h) {
  const L = letters(h.text);
  if (h.upper || (L.length && L.every(c => c === c.toUpperCase() && c !== c.toLowerCase()))) return null; // капс
  const words = h.text.split(/\s+/).slice(1).map(w => w.replace(/^[^\p{L}]+|[^\p{L}’']+$/gu, ''))
    .filter(w => [...w].length >= 4 && !/^\p{Lu}+$/u.test(w));
  if (words.length < 2) return null;
  const up = words.filter(w => /^\p{Lu}/u.test(w)).length / words.length;
  return up >= 0.75 ? 'Title Case' : up <= 0.34 ? 'як у реченні' : null;
}
const endsWithDot = t => /[^.]\.$/.test(t) && !/…$/.test(t);
const quote = (arr, n = 3) => arr.slice(0, n).map(t => `«${t.length > 48 ? t.slice(0, 47) + '…' : t}»`).join(', ') + (arr.length > n ? ` і ще ${arr.length - n}` : '');

const chromium = await loadChromium();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const site = { dot: new Map(), cases: new Map() };
let fails = 0;

for (const url of urls) {
  try { await page.goto(url, { waitUntil: 'load', timeout: 45000 }); } catch (e) { console.log(`\n${url}\n  · не відкрилась`); continue; }
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  const hs = await page.evaluate(collect, levels);
  const pathName = (() => { try { return decodeURI(new URL(url).pathname); } catch { return url; } })();
  console.log(`\n${url}\n  заголовків: ${hs.length}`);
  let ok = true;
  for (const lvl of levels) {
    const list = hs.filter(h => h.level === lvl && !/[?!:…]$/.test(h.text));
    const dot = list.filter(h => endsWithDot(h.text)).map(h => h.text), no = list.filter(h => !endsWithDot(h.text)).map(h => h.text);
    for (const t of dot) (site.dot.get(lvl) || site.dot.set(lvl, { dot: [], no: [] }).get(lvl)).dot.push(`${t} (${pathName})`);
    for (const t of no) (site.dot.get(lvl) || site.dot.set(lvl, { dot: [], no: [] }).get(lvl)).no.push(`${t} (${pathName})`);
    if (dot.length && no.length) {
      ok = false; fails++;
      const [few, many, fewLabel, manyLabel] = dot.length <= no.length ? [dot, no, 'з крапкою', 'без'] : [no, dot, 'без крапки', 'з крапкою'];
      console.log(`  ✗ H${lvl}: ${fewLabel} ${few.length}, ${manyLabel} ${many.length} — ${fewLabel}: ${quote(few)}`);
    }
  }
  const cases = new Map();
  for (const h of hs) { const c = caseOf(h); if (c) (cases.get(c) || cases.set(c, []).get(c)).push(h.text); }
  for (const [c, l] of cases) (site.cases.get(c) || site.cases.set(c, []).get(c)).push(...l.map(t => `${t} (${pathName})`));
  if (cases.size > 1) {
    ok = false; fails++;
    const sorted = [...cases].sort((a, b) => a[1].length - b[1].length);
    console.log(`  ✗ регістр: ${sorted.map(([c, l]) => `${c} ${l.length}`).join(', ')} — ${sorted[0][0]}: ${quote(sorted[0][1])}`);
  }
  if (ok) console.log('  ✓ крапки й регістр однакові');
}

if (urls.length > 1) {
  console.log('\nПо всіх сторінках');
  for (const [lvl, { dot, no }] of site.dot) if (dot.length && no.length)
    console.log(`  ✗ H${lvl}: з крапкою ${dot.length}, без ${no.length} — з крапкою: ${quote(dot)}`);
  if (site.cases.size > 1) {
    const sorted = [...site.cases].sort((a, b) => a[1].length - b[1].length);
    console.log(`  ✗ регістр: ${sorted.map(([c, l]) => `${c} ${l.length}`).join(', ')} — ${sorted[0][0]}: ${quote(sorted[0][1], 4)}`);
  }
}
await browser.close();
console.log(`\nПідсумок: змішувань ${fails}.`);
process.exit(fails ? 1 : 0);
