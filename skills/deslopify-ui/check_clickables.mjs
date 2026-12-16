#!/usr/bin/env node
// Перевіряє клікабельні елементи сторінки: у кожного має бути cursor: pointer (zoom-in для фото) і помітний hover-стан,
// а вимкнені й неклікабельні елементи не повинні вдавати клікабельні.
//
//   node check_clickables.mjs <url|файл.html> [ще…] [--width 1440] [--height 900] [--sample 3]
//
// Лого, бейджі й значки-посилання (клас logo / brand / badge або картинка з підписом до трьох слів) перевіряються лише
// на pointer: hover для них не обов'язковий.
// Клікабельні: a[href], button, summary, select, кнопкові input, label чекбокса / радіо / файлу, ролі button,
// link, tab, menuitem*, option, switch, checkbox, radio, treeitem, [onclick]. Поточний стан (aria-current,
// вибрана вкладка, вибране радіо, клас-модифікатор --on / --active / --current / --selected) і вимкнені елементи
// на hover не перевіряються. Курсор береться з елемента, що реально опиняється під мишею (ловить прозорий
// input поверх label чи дочірній елемент зі скинутим курсором).
// Hover перевіряється справжнім наведенням миші (transition вимкнено) на перших --sample видимих елементах
// кожної групи (тег + класи). Hover є, якщо після наведення змінився стиль самого елемента, його нащадків,
// їхніх ::before / ::after або блоку на два рівні вище з його вмістом.
// Код виходу 1, якщо є клікабельні елементи без pointer або без hover.

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const opt = { width: 1440, height: 900, sample: 3 };
const urls = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--width') opt.width = +argv[++i];
  else if (a === '--height') opt.height = +argv[++i];
  else if (a === '--sample') opt.sample = +argv[++i];
  else if (a === '-h' || a === '--help') {
    console.log('node check_clickables.mjs <url|file.html>… [--width 1440] [--height 900] [--sample 3]');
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

const CLICK = [
  'a[href]', 'button', 'summary', 'select', 'label',
  'input[type=checkbox]', 'input[type=radio]', 'input[type=submit]', 'input[type=button]', 'input[type=reset]',
  'input[type=file]', 'input[type=image]', 'input[type=color]', 'input[type=range]',
  '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=menuitemcheckbox]', '[role=menuitemradio]',
  '[role=option]', '[role=switch]', '[role=checkbox]', '[role=radio]', '[role=treeitem]', '[onclick]',
].join(',');

// zoom-in годиться для мініатюр, що відкривають фото
const OK_CURSOR = new Set(['pointer', 'zoom-in']);

const PROPS = [
  'color', 'background-color', 'background-image', 'background-size', 'background-position',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-top-width', 'border-bottom-width',
  'box-shadow', 'text-decoration-line', 'text-decoration-color', 'text-decoration-thickness', 'text-underline-offset',
  'opacity', 'transform', 'scale', 'translate', 'rotate', 'filter', 'backdrop-filter',
  'outline-style', 'outline-color', 'outline-width', 'fill', 'stroke', 'font-weight', 'letter-spacing',
  'visibility', 'display', 'width', 'height', 'clip-path', 'content',
];

// ---------- виконується в браузері ----------
function collect({ CLICK, OK }) {
  const isClick = el => {
    if (!el.matches(CLICK)) return false;
    if (el.localName === 'label') return !!el.control && /^(checkbox|radio|file)$/.test(el.control.type);
    return true;
  };
  const visible = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const disabled = el => el.matches(':disabled') || !!el.closest('[aria-disabled=true],[inert]');
  const current = el =>
    el.matches('[aria-current]:not([aria-current=false]),[aria-selected=true],[role=radio][aria-checked=true],input[type=radio]:checked') ||
    (el.localName === 'label' && el.control?.type === 'radio' && el.control.checked) ||
    [...el.classList].some(c => /[-_](on|active|current|selected)$/i.test(c));
  const sig = el => el.localName +
    [...el.classList].filter(c => !/^(is|has)-|active|selected|current|open/i.test(c)).slice(0, 3).map(c => '.' + c).join('') +
    (el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : '');
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.value || el.title || el.getAttribute('alt') || '')
    .replace(/\s+/g, ' ').trim().slice(0, 40);

  // лого, бейдж чи значок-посилання: курсора pointer досить, hover не обов'язковий
  const pointerOnly = el => el.matches('a[href]') && (
    [el, ...el.querySelectorAll('*')].some(n => /logo|brand|badge/i.test(`${n.className?.baseVal ?? n.className ?? ''} ${n.id || ''}`)) ||
    (!!el.querySelector('img,svg,picture') && (el.innerText || '').trim().split(/\s+/).filter(Boolean).length <= 3));
  const items = [];
  let i = 0;
  for (const el of document.querySelectorAll(CLICK)) {
    if (!isClick(el) || !visible(el)) continue;
    el.dataset.ccI = i;
    items.push({ id: i++, sig: sig(el), label: label(el), cursor: getComputedStyle(el).cursor, disabled: disabled(el), current: current(el), pointerOnly: pointerOnly(el) });
  }

  // pointer, заданий самому елементу, який нічого не робить
  const fake = [];
  for (const el of document.body.querySelectorAll('*')) {
    const cur = getComputedStyle(el).cursor;
    if (!OK.includes(cur)) continue;
    if (el.parentElement && getComputedStyle(el.parentElement).cursor === cur) continue;
    if (el.closest('[data-cc-i]') || isClick(el)) continue;
    if (!visible(el)) continue;
    fake.push({ sig: sig(el), label: label(el) });
  }
  return { items, fake };
}

function locate(id) {
  const el = document.querySelector(`[data-cc-i="${id}"]`);
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
  const hit = document.elementFromPoint(x, y);
  const ok = hit && (hit === el || el.contains(hit) || (el.control && el.control === hit));
  return ok ? { x, y } : null;
}

function snap({ id, x, y, PROPS }) {
  const el = document.querySelector(`[data-cc-i="${id}"]`);
  let root = el;
  for (let k = 0; k < 2 && root.parentElement && root.parentElement !== document.body; k++) root = root.parentElement;
  const nodes = [root, ...root.querySelectorAll('*')].slice(0, 400);
  const styles = {};
  nodes.forEach((n, i) => {
    for (const pe of [null, '::before', '::after']) {
      const cs = getComputedStyle(n, pe);
      if (pe && cs.content === 'none') continue;
      styles[i + (pe || '')] = PROPS.map(p => cs.getPropertyValue(p)).join('|');
    }
  });
  const hit = x == null ? null : document.elementFromPoint(x, y);
  return { styles, cursor: hit ? getComputedStyle(hit).cursor : null };
}

// ---------- основне ----------
const changed = (a, b) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (a[k] !== b[k]) return true;
  return false;
};
const line = (mark, text, g) => console.log(`  ${mark} ${text}: ${g.sig} ×${g.n}${g.label ? ` «${g.label}»` : ''}`);

const chromium = await loadChromium();
const browser = await chromium.launch();
let fails = 0;

for (const url of urls) {
  const context = await browser.newContext({ viewport: { width: opt.width, height: opt.height } });
  const page = await context.newPage();
  console.log(`\n${url}  (${opt.width}×${opt.height})`);
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  } catch (e) {
    console.log(`  ✗ не відкрилась: ${e.message.split('\n')[0]}`); fails++; await context.close(); continue;
  }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}' });
  await page.waitForTimeout(300);

  const { items, fake } = await page.evaluate(collect, { CLICK, OK: [...OK_CURSOR] });
  const groups = new Map();
  for (const it of items) (groups.get(it.sig) || groups.set(it.sig, []).get(it.sig)).push(it);

  const noPointer = [], noHover = [], covered = [], disPointer = [];
  const neutral = { x: opt.width - 2, y: opt.height - 2 };
  for (const [sig, list] of groups) {
    const dis = list.filter(it => it.disabled && OK_CURSOR.has(it.cursor));
    if (dis.length) disPointer.push({ sig, n: dis.length, label: dis[0].label });
    const active = list.filter(it => !it.disabled && !it.current);
    if (!active.length) continue;

    const hoverCursor = new Map();
    let tested = 0, hovered = false;
    if (active.every(it => it.pointerOnly)) hovered = true; // лого й бейджі: досить pointer
    for (const it of hovered ? [] : active) {
      if (tested >= opt.sample) break;
      const pos = await page.evaluate(locate, it.id);
      if (!pos) continue;
      tested++;
      await page.mouse.move(neutral.x, neutral.y);
      const a = await page.evaluate(snap, { id: it.id, PROPS });
      await page.mouse.move(pos.x, pos.y);
      await page.waitForTimeout(30);
      const b = await page.evaluate(snap, { id: it.id, x: pos.x, y: pos.y, PROPS });
      hoverCursor.set(it.id, b.cursor);
      if (changed(a.styles, b.styles)) { hovered = true; break; }
    }
    if (!tested && !hovered) covered.push({ sig, n: active.length, label: active[0].label });
    else if (!hovered) noHover.push({ sig, n: active.length, label: active[0].label });

    const bad = active.filter(it => !OK_CURSOR.has(hoverCursor.has(it.id) ? hoverCursor.get(it.id) : it.cursor));
    if (bad.length) noPointer.push({ sig, n: bad.length, label: bad[0].label });
  }

  const fakeGroups = new Map();
  for (const f of fake) {
    const g = fakeGroups.get(f.sig) || fakeGroups.set(f.sig, { sig: f.sig, n: 0, label: f.label }).get(f.sig);
    g.n++;
  }

  noPointer.forEach(g => line('✗', 'без cursor: pointer', g));
  noHover.forEach(g => line('✗', 'без hover', g));
  disPointer.forEach(g => line('!', 'вимкнений, але з pointer', g));
  [...fakeGroups.values()].forEach(g => line('!', 'pointer без дії (перевір, чи є обробник кліку)', g));
  covered.forEach(g => line('·', 'не вдалося навести, перекрито чи поза екраном', g));
  if (noPointer.length + noHover.length) fails++;
  console.log(`  ${noPointer.length + noHover.length ? '✗' : '✓'} клікабельних елементів: ${items.length}, груп: ${groups.size}`);
  await context.close();
}

await browser.close();
process.exit(fails ? 1 : 0);
