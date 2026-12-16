#!/usr/bin/env python3
"""Find AI-default fonts in a project, or check Ukrainian glyphs in a font file.

The ban / watch lists live in SKILL.md next to this script (tables between
<!-- fonts:ban --> and <!-- fonts:watch --> markers), so there is one source.

  check_fonts.py [PATH ...]           scan files and folders (default: .)
  check_fonts.py --glyphs FONT ...    check full Ukrainian Cyrillic in .ttf/.otf/.ttc/.woff
                                      (.woff2 needs: pip3 install fonttools brotli)

Only the primary (first) family of a stack counts; fallbacks are ignored.
Exit code 1: a ban-listed font is used, or a font file lacks Ukrainian glyphs.
"""
import argparse
import re
import struct
import sys
import zlib
from pathlib import Path
from urllib.parse import unquote_plus

HERE = Path(__file__).resolve().parent
SKIP_DIRS = {
    'node_modules', '.git', 'dist', 'build', '.next', 'out', '.nuxt', '.svelte-kit', '.output',
    'vendor', '.dart_tool', 'Pods', '.venv', 'venv', '__pycache__', 'coverage', '.turbo', '.vercel',
}
EXTS = {
    '.css', '.scss', '.sass', '.less', '.html', '.htm', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
    '.vue', '.svelte', '.astro', '.dart', '.yaml', '.yml', '.json',
}
MAX_BYTES = 5_000_000
SHOW = 5  # locations per font


def key(name):
    """Comparable form: 'Space_Grotesk', 'space-grotesk', 'spaceGrotesk', 'Space+Grotesk' -> 'spacegrotesk'."""
    k = re.sub(r'[^a-z0-9]', '', unquote_plus(name).lower())
    return re.sub(r'(variable|vf|texttheme)$', '', k)


def load_lists():
    text = (HERE / 'SKILL.md').read_text(encoding='utf-8')
    fonts = {}
    for tier in ('ban', 'watch'):
        m = re.search(rf'<!-- fonts:{tier} -->(.*?)<!-- /fonts:{tier} -->', text, re.S)
        if not m:
            sys.exit(f'SKILL.md: no <!-- fonts:{tier} --> block')
        for line in m.group(1).splitlines():
            cells = [c.strip() for c in line.strip().strip('|').split('|')]
            if len(cells) < 2 or not cells[0] or set(cells[0]) <= set('-: ') or cells[0] == 'Шрифти':
                continue
            for name in cells[0].split(','):
                if name.strip():
                    fonts[key(name)] = (tier, name.strip(), cells[1])
    return fonts


def first_family(value):
    first = value.split(',')[0].strip().strip('\'"`').strip()
    return first


# (regex, how to turn a match into family names)
CSS_DECL = re.compile(r'(?:font-family|--font[\w-]*)\s*:\s*([^;{}\n]+)', re.I)
JS_PROP = re.compile(r'fontFamily[\'"]?\s*[:=]\s*\[?\s*([\'"`])(.+?)\1')
GOOGLE_URL = re.compile(r'fonts\.(?:googleapis\.com|bunny\.net)/css2?\?([^\s"\'()<>]+)', re.I)
NEXT_FONT = re.compile(r'import\s*\{([^}]*)\}\s*from\s*[\'"]next/font/google[\'"]')
FONTSOURCE = re.compile(r'@fontsource(?:-variable)?/([a-z0-9-]+)')
GEIST_PKG = re.compile(r'[\'"]geist/font')
DART_GF = re.compile(r'GoogleFonts\.([a-z][A-Za-z0-9]*)\s*\(')
DART_GET = re.compile(r'GoogleFonts\.get(?:Font|TextTheme)\(\s*[\'"]([^\'"]+)')
PUBSPEC = re.compile(r'^\s*-\s*family:\s*[\'"]?([^\'"\n#]+)', re.M)
TW_ARRAY = re.compile(r':\s*\[\s*([\'"])(.+?)\1')
DART_SKIP = {'getfont', 'gettexttheme', 'config', 'asmap', 'pendingfonts'}


def families(path, text):
    """Yield (offset, family) for every primary family the file declares or loads."""
    for m in CSS_DECL.finditer(text):
        val = m.group(1).strip()
        if val.lower().startswith('var('):
            continue
        yield m.start(), first_family(val)
    for m in JS_PROP.finditer(text):
        yield m.start(), first_family(m.group(2))
    for m in GOOGLE_URL.finditer(text):
        query = m.group(1).replace('&amp;', '&')
        for part in query.split('&'):
            if part.startswith('family='):
                for fam in part[7:].split('|'):
                    yield m.start(), fam.split(':')[0]
    for m in NEXT_FONT.finditer(text):
        for name in m.group(1).split(','):
            name = name.strip().split(' as ')[0].strip()
            if name:
                yield m.start(), name
    for m in FONTSOURCE.finditer(text):
        yield m.start(), m.group(1)
    for m in GEIST_PKG.finditer(text):
        yield m.start(), 'Geist'
    if path.suffix == '.dart':
        for m in DART_GF.finditer(text):
            if m.group(1).lower() not in DART_SKIP:
                yield m.start(), m.group(1)
        for m in DART_GET.finditer(text):
            yield m.start(), m.group(1)
    if path.suffix in ('.yaml', '.yml'):
        for m in PUBSPEC.finditer(text):
            yield m.start(), m.group(1).strip()
    if path.name.startswith('tailwind.config'):
        for m in TW_ARRAY.finditer(text):
            yield m.start(), first_family(m.group(2))


def walk(paths):
    for p in paths:
        p = Path(p)
        if p.is_file():
            yield p
            continue
        for f in sorted(p.rglob('*')):
            if f.is_file() and f.suffix.lower() in EXTS and not (SKIP_DIRS & set(f.parts)):
                yield f


def rel(f):
    try:
        return f.resolve().relative_to(Path.cwd())
    except ValueError:
        return f


def scan(paths):
    fonts = load_lists()
    hits = {}  # key -> list of (file, line, snippet)
    seen = set()
    for f in walk(paths):
        try:
            if f.stat().st_size > MAX_BYTES:
                continue
            text = f.read_text(encoding='utf-8', errors='ignore')
        except OSError:
            continue
        for pos, fam in families(f, text):
            k = key(fam)
            if k not in fonts:
                continue
            line = text.count('\n', 0, pos) + 1
            if (k, f, line) in seen:
                continue
            seen.add((k, f, line))
            start = text.rfind('\n', 0, pos) + 1
            end = text.find('\n', pos)
            end = len(text) if end == -1 else end
            snippet = text[max(start, pos - 30):min(end, pos + 90)].strip()
            hits.setdefault(k, []).append((f, line, snippet))

    if not hits:
        print('Чисто: шрифтів зі списків ban і watch не знайдено.')
        return 0
    order = sorted(hits, key=lambda k: (fonts[k][0] != 'ban', fonts[k][1].lower()))
    for k in order:
        tier, name, why = fonts[k]
        locs = hits[k]
        print(f'{tier.upper():5} {name} ({len(locs)}) — {why}')
        for f, line, snippet in locs[:SHOW]:
            print(f'      {rel(f)}:{line}  {snippet}')
        if len(locs) > SHOW:
            print(f'      … ще {len(locs) - SHOW}')
    bans = sum(1 for k in hits if fonts[k][0] == 'ban')
    watches = len(hits) - bans
    print(f'\nban: {bans}, watch: {watches}')
    return 1 if bans else 0


# --- glyph check -----------------------------------------------------------

UA_CHARS = 'ҐґЄєІіЇї№'
APOSTROPHES = 'ʼ’'  # U+02BC or U+2019: one of them is enough


def sfnt_tables(data, path):
    sig = data[:4]
    if sig == b'wOFF':
        n = struct.unpack('>H', data[12:14])[0]
        tables = {}
        for i in range(n):
            tag, off, clen, olen, _ = struct.unpack('>4sIIII', data[44 + 20 * i:64 + 20 * i])
            raw = data[off:off + clen]
            tables[tag] = zlib.decompress(raw) if clen < olen else raw
        return tables
    base = 0
    if sig == b'ttcf':
        base = struct.unpack('>I', data[12:16])[0]
    elif sig not in (b'\x00\x01\x00\x00', b'OTTO', b'true'):
        raise ValueError(f'{path}: не TTF/OTF/TTC/WOFF')
    n = struct.unpack('>H', data[base + 4:base + 6])[0]
    tables = {}
    for i in range(n):
        tag, _, off, length = struct.unpack('>4sIII', data[base + 12 + 16 * i:base + 28 + 16 * i])
        tables[tag] = data[off:off + length]
    return tables


def cmap_has(cmap, cp):
    n = struct.unpack('>H', cmap[2:4])[0]
    for i in range(n):
        pid, eid, off = struct.unpack('>HHI', cmap[4 + 8 * i:12 + 8 * i])
        if not (pid == 0 or (pid == 3 and eid in (1, 10))):
            continue
        fmt = struct.unpack('>H', cmap[off:off + 2])[0]
        if fmt == 4:
            segx2 = struct.unpack('>H', cmap[off + 6:off + 8])[0]
            seg = segx2 // 2
            ends_at = off + 14
            starts_at = ends_at + segx2 + 2
            deltas_at = starts_at + segx2
            ranges_at = deltas_at + segx2
            ends = struct.unpack(f'>{seg}H', cmap[ends_at:ends_at + segx2])
            starts = struct.unpack(f'>{seg}H', cmap[starts_at:starts_at + segx2])
            deltas = struct.unpack(f'>{seg}h', cmap[deltas_at:deltas_at + segx2])
            ranges = struct.unpack(f'>{seg}H', cmap[ranges_at:ranges_at + segx2])
            for s in range(seg):
                if starts[s] <= cp <= ends[s]:
                    if ranges[s] == 0:
                        gid = (cp + deltas[s]) & 0xFFFF
                    else:
                        addr = ranges_at + 2 * s + ranges[s] + 2 * (cp - starts[s])
                        gid = struct.unpack('>H', cmap[addr:addr + 2])[0]
                        gid = (gid + deltas[s]) & 0xFFFF if gid else 0
                    if gid:
                        return True
                    break
        elif fmt == 12:
            groups = struct.unpack('>I', cmap[off + 12:off + 16])[0]
            for g in range(groups):
                s, e, gid = struct.unpack('>III', cmap[off + 16 + 12 * g:off + 28 + 12 * g])
                if s <= cp <= e and gid + (cp - s):
                    return True
    return False


def codepoint_check(path):
    """Return a predicate cp -> bool for the font at path."""
    data = Path(path).read_bytes()
    if data[:4] == b'wOF2':
        try:
            from fontTools.ttLib import TTFont
        except ImportError:
            raise ValueError(f'{path}: для .woff2 потрібно `pip3 install fonttools brotli`, або перевір .ttf/.otf')
        cmap = TTFont(path).getBestCmap()
        return lambda cp: cp in cmap
    cmap = sfnt_tables(data, path).get(b'cmap')
    if cmap is None:
        raise ValueError(f'{path}: нема таблиці cmap')
    return lambda cp: cmap_has(cmap, cp)


def glyphs(files):
    code = 0
    for path in files:
        try:
            has = codepoint_check(path)
        except (ValueError, OSError, struct.error, zlib.error) as e:
            print(f'{path}: помилка — {e}')
            code = 1
            continue
        missing = [c for c in UA_CHARS if not has(ord(c))]
        if not any(has(ord(c)) for c in APOSTROPHES):
            missing.append('апостроф (ʼ або ’)')
        if missing:
            print(f'{path}: бракує {" ".join(missing)}')
            code = 1
        else:
            print(f'{path}: OK, повна українська кирилиця')
    return code


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('paths', nargs='*', default=['.'])
    ap.add_argument('--glyphs', nargs='+', metavar='FONT', help='check Ukrainian glyphs in font files')
    args = ap.parse_args()
    sys.exit(glyphs(args.glyphs) if args.glyphs else scan(args.paths))


if __name__ == '__main__':
    main()
