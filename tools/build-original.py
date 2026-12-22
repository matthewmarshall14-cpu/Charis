#!/usr/bin/env python3
"""Builds Charis's Hebrew and Greek interlinear and word-study files from STEPBible data.

Source: STEPBible-Data (Tyndale House, Cambridge), CC BY 4.0
  https://github.com/STEPBible/STEPBible-Data
  - TAHOT: Translators Amalgamated Hebrew OT (Leningrad Codex text)
  - TAGNT: Translators Amalgamated Greek NT (the words printed in Nestle-Aland)
  - TBESH / TBESG: Translators Brief lexicons of Extended Strongs

Usage: python3 tools/build-original.py <path to STEPBible-Data checkout>

Writes:
  data/il/<book index>.json   one array per chapter, one per verse, one per word:
                              [original, transliteration, English gloss, Strong's, grammar code]
  data/lex/<H|G><nn>.json     one file per hundred Strong's numbers, keyed by number:
                              {"l": lemma, "t": transliteration, "g": gloss, "p": part of speech,
                               "d": definition (simple HTML), "s": other senses [[dStrong, gloss]],
                               "n": count, "r": "b.c.v b.c.v ...", "e": [[rendering, count], ...]}
"""
import glob, html, json, os, re, sys
from collections import Counter, defaultdict

CODES = ('Gen Exo Lev Num Deu Jos Jdg Rut 1Sa 2Sa 1Ki 2Ki 1Ch 2Ch Ezr Neh Est Job Psa Pro Ecc Sng Isa Jer '
         'Lam Ezk Dan Hos Jol Amo Oba Jon Mic Nam Hab Zep Hag Zec Mal Mat Mrk Luk Jhn Act Rom 1Co 2Co Gal Eph '
         'Php Col 1Th 2Th 1Ti 2Ti Tit Phm Heb Jas 1Pe 2Pe 1Jn 2Jn 3Jn Jud Rev').split()
BOOK = {c: i for i, c in enumerate(CODES)}
REF = re.compile(r'^([1-3]?[A-Z][a-z]{1,2})\.(\d+)\.(\d+)(?:\([^)]*\))?#(\d+)=(\S+)\t')

src = sys.argv[1]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
text = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))   # book -> chapter -> verse -> words
occ = defaultdict(list)          # eStrong -> ["b.c.v", ...]
renders = defaultdict(Counter)   # eStrong -> English renderings
estrong = lambda d: d[0] + d[1:5].rjust(4, '0') if d[1:5].isdigit() else d

def add(b, c, v, word, d, render=None):
    v = max(v, 1)   # Psalm titles (verse 0 in some numberings) go with verse 1
    text[b][c][v].append(word)
    if d:
        e = estrong(d)
        ref = f'{b}.{c}.{v}'
        if not occ[e] or occ[e][-1] != ref: occ[e].append(ref)
        g = re.sub(r'[<>\[\].,;:!?·“”‘’"()]', '', render if render is not None else word[2]).strip().lower()
        if g: renders[e][g] += 1

def tidy_gloss(g):
    return re.sub(r'\s+', ' ', g.replace('/', ' ').replace('\\', ' ')).strip()

# Hebrew and Aramaic Old Testament
for f in sorted(glob.glob(os.path.join(src, 'Translators Amalgamated OT+NT', 'TAHOT *.txt'))):
    for line in open(f, encoding='utf-8'):
        m = REF.match(line)
        if not m or m.group(1) not in BOOK: continue
        kind = m.group(5)
        if not (kind.startswith('L') or kind.startswith('Q')): continue   # the Leningrad text, with the qere readings
        col = line.rstrip('\n').split('\t')
        heb, tr, gl, ds, gr = col[1], col[2], col[3], col[4], col[5]
        parts, grams = ds.split('/'), gr.split('/')
        main = next((i for i, p in enumerate(parts) if '{' in p), None)
        d = re.search(r'\{(H\d+[A-Za-z]?)\}', ds)
        d = d.group(1) if d else None
        morph = ''
        if main is not None and main < len(grams):
            morph = grams[main] if main == 0 else gr[0] + grams[main]
        word = [re.sub(r'[/\\]', '', heb), tr.replace('/', '').replace('\\', ''), tidy_gloss(gl), d or '', morph]
        gparts = gl.split('/')
        render = gparts[main] if main is not None and len(gparts) == len(parts) else gl
        add(BOOK[m.group(1)], int(m.group(2)), int(m.group(3)), word, d, tidy_gloss(render))

# Greek New Testament
for f in sorted(glob.glob(os.path.join(src, 'Translators Amalgamated OT+NT', 'TAGNT *.txt'))):
    for line in open(f, encoding='utf-8'):
        m = REF.match(line)
        if not m or m.group(1) not in BOOK: continue
        if 'N' not in m.group(5): continue   # the words of the Nestle-Aland text
        col = line.rstrip('\n').split('\t')
        gk = re.match(r'(.*?)\s*\((.*)\)\s*$', col[1])
        greek, tr = (gk.group(1), gk.group(2)) if gk else (col[1], '')
        d, _, morph = col[3].partition('=')
        d = d.strip() if re.match(r'G\d+', d.strip()) else None
        word = [greek, tr, tidy_gloss(col[2]), d or '', morph.strip()]
        add(BOOK[m.group(1)], int(m.group(2)), int(m.group(3)), word, d)

os.makedirs(os.path.join(out, 'il'), exist_ok=True)
for b, chapters in text.items():
    book = [[chapters[c].get(v, []) for v in range(1, max(chapters[c]) + 1)] for c in range(1, max(chapters) + 1)]
    with open(os.path.join(out, 'il', f'{b}.json'), 'w', encoding='utf-8') as fh:
        json.dump(book, fh, ensure_ascii=False, separators=(',', ':'))

# Lexicons: simple HTML only (bold, italics, line breaks and Bible references)
def clean(h):
    h = re.sub(r"<ref='([^']*)'>(.*?)</ref>", lambda m: f'\x01{m.group(1)}\x02{m.group(2)}\x03', h)
    h = re.sub(r'<br\s*/?>', '\x04', h, flags=re.I)
    h = re.sub(r'<(/?)(b|i)>', lambda m: f'\x05{m.group(1)}{m.group(2)}\x06', h, flags=re.I)
    h = re.sub(r'<[^>]*>', '', h).replace('__', '')
    h = html.escape(html.unescape(h), quote=True)
    h = re.sub('\x01([^\x02]*)\x02', lambda m: f'<a data-r="{m.group(1)}">', h).replace('\x03', '</a>')
    h = h.replace('\x04', '<br>').replace('\x05', '<').replace('\x06', '>')
    h = re.sub(r'(<br>\s*)+$', '', re.sub(r'(\s*<br>\s*){3,}', '<br><br>', h)).strip()
    return h

lex = {}
for f in glob.glob(os.path.join(src, 'Lexicons', 'TBES[HG] *.txt')):
    for line in open(f, encoding='utf-8'):
        col = line.rstrip('\n').split('\t')
        if len(col) < 8 or not re.match(r'^[HG]\d{4}', col[0]): continue
        e, dkey = col[0][:5], col[1].split('=')[0].strip()
        ent = lex.setdefault(e, {'l': col[3], 't': col[4], 'g': col[6], 'p': col[5], 'd': clean(col[7]), 's': []})
        if dkey and dkey != e and not any(s[0] == dkey for s in ent['s']):
            ent['s'].append([dkey, col[6]])
        if dkey == e and ent['d'] == '': ent['d'] = clean(col[7])

chunks = defaultdict(dict)
for e in set(lex) | set(occ):
    if not re.match(r'^[HG]\d{4}$', e) or e in ('H9001',) or int(e[1:]) >= 9000: continue   # prefixes and suffixes
    ent = dict(lex.get(e, {'l': '', 't': '', 'g': '', 'p': '', 'd': '', 's': []}))
    if len(ent['s']) < 2: ent['s'] = []
    refs = sorted(occ.get(e, []), key=lambda r: tuple(map(int, r.split('.'))))
    ent['n'] = len(refs)
    ent['r'] = ' '.join(refs)
    ent['e'] = [[w, n] for w, n in renders[e].most_common(8)]
    chunks[e[0] + e[1:3]][e] = ent
os.makedirs(os.path.join(out, 'lex'), exist_ok=True)
for k, v in chunks.items():
    with open(os.path.join(out, 'lex', f'{k}.json'), 'w', encoding='utf-8') as fh:
        json.dump(v, fh, ensure_ascii=False, separators=(',', ':'))
print(len(text), 'books;', sum(len(v) for v in chunks.values()), 'lexicon entries in', len(chunks), 'files')
