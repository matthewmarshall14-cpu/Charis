#!/usr/bin/env python3
"""Builds data/red.json: where Jesus' words are, for red-letter printing.

Source: the KJV's own red-letter markup (<q who="Jesus">) in eng-kjv.osis.xml,
https://github.com/seven1m/open-bibles (public domain).

  kjv   {"b.c.v": [[start, end], ...]}  character ranges in the app's KJV text
  asv   the same for the ASV, which revises the KJV closely: its words are lined up with the KJV's
  cue   {"b.c.v": [his words, the rest]} for every verse where Jesus speaks. Translations with
        quotation marks (BSB and the online ones) colour the quotations in these verses; where the
        verse also has others' words, these lists say which quotation is his.

Usage: build-redletter.py eng-kjv.osis.xml CHARIS_DIR
"""
import difflib, json, os, re, sys

osis, root = sys.argv[1:3]
OSIS = ('Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song '
        'Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom '
        '1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev').split()
BI = {o: i for i, o in enumerate(OSIS)}

# Walk the markup: each verse becomes a list of (word, spoken by Jesus).
src, key, red, note = {}, None, False, 0
for t in re.findall(r'<[^>]+>|[^<]+', open(osis, encoding='utf8').read()):
    if t.startswith('<'):
        if t.startswith('<note'): note += 1
        elif t.startswith('</note'): note -= 1
        elif t.startswith('<verse') and 'sID=' in t:
            b, c, v = re.search(r'osisID="([^"]+)"', t).group(1).split('.')[:3]
            key = f'{BI[b]}.{c}.{v}' if b in BI else None
            if key: src.setdefault(key, [])
        elif t.startswith('<verse') and 'eID=' in t: key = None
        elif t.startswith('<q') and 'who="Jesus"' in t and 'sID=' in t: red = True
        elif t.startswith('<q') and 'eID=' in t: red = False
        continue
    if key and not note:
        src[key] += [(w, red) for w in re.findall(r"[\w’']+", t)]

norm = lambda w: re.sub(r"[’']", '', w).lower()
WORD = re.compile(r"[\w’']+")


def ranges(text, words):
    """Character ranges in text for the words lined up with Jesus' words in the KJV."""
    toks = [(m.start(), m.end(), norm(m.group())) for m in WORD.finditer(text)]
    sm = difflib.SequenceMatcher(None, [w for *_, w in toks], [norm(w) for w, _ in words], autojunk=False)
    flag = [None] * len(toks)
    for a, b, n in sm.get_matching_blocks():
        for k in range(n): flag[a + k] = words[b + k][1]
    # words with no partner take the colour of the words around them when both sides agree
    for i in range(len(flag)):
        if flag[i] is None:
            l = next((flag[j] for j in range(i - 1, -1, -1) if flag[j] is not None), None)
            r = next((flag[j] for j in range(i + 1, len(flag)) if flag[j] is not None), None)
            flag[i] = bool(l and r) if l is not None and r is not None else bool(l if r is None else r)
    out = []
    for (s, e, _), f in zip(toks, flag):
        if not f: continue
        if out and not text[out[-1][1]:s].strip(' ,;:.!?’\'"()'): out[-1][1] = e
        else: out.append([s, e])
    for rg in out:  # take the closing punctuation with the words
        while rg[1] < len(text) and text[rg[1]] in ',;:.!?’\'"': rg[1] += 1
    return out


bible = lambda t: json.load(open(os.path.join(root, 'data', f'{t}.json'), encoding='utf8'))
res = {'credit': 'Words of Jesus from the KJV red-letter edition (eng-kjv.osis.xml, public domain)'}
for t in ('kjv', 'asv'):
    B, out = bible(t), {}
    for key, words in src.items():
        if not any(r for _, r in words): continue
        b, c, v = map(int, key.split('.'))
        try: text = B[b][c - 1][v - 1]
        except IndexError: continue
        if text and (rg := ranges(text, words)): out[key] = rg
    res[t] = out
    print(t, len(out), 'verses')
STOP = set('that this with unto them have they their there which shall will from what when were your thou thee thy hath'.split())
cue = lambda ws: sorted({norm(w) for w in ws if len(w) > 3 and norm(w) not in STOP})
res['cue'] = {k: [cue(w for w, r in ws if r), cue(w for w, r in ws if not r)] for k, ws in src.items() if any(r for _, r in ws)}
json.dump(res, open(os.path.join(root, 'data', 'red.json'), 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
print(round(os.path.getsize(os.path.join(root, 'data', 'red.json')) / 1024), 'KB,', len(res['cue']), 'verses with his words')
