#!/usr/bin/env python3
"""Builds data/para.json: where each paragraph begins in the bundled translations.

For every translation, book and chapter it lists the verses that start a paragraph
(or a line of poetry), taken from the publishers' own marked-up editions:

  BSB  eng-bsb.usfx.xml      https://github.com/seven1m/open-bibles
  KJV  eng-kjv.osis.xml      https://github.com/seven1m/open-bibles
  ASV  usx-english-only/     https://github.com/openbibleinfo/American-Standard-Version-Bible

Usage: build-paragraphs.py BSB.usfx KJV.osis ASV_USX_DIR
A paragraph that starts partway through a verse is left out: the app lays out whole verses.
"""
import json, os, re, sys

CODES = ('GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM '
         'EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP '
         'COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV').split()
OSIS = ('Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song '
        'Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom '
        '1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev').split()
# Paragraph styles that are not body text: titles, headings, references, psalm superscriptions.
NOT_BODY = re.compile(r'^(mt|mte|ms|mr|s|sr|r|sp|d|cl|h|toc|ide|rem|cd|imt|is|ip|ipr|iot|io|ie|nb)\d*$')
TOKEN = re.compile(r'<[^>]+>|[^<]+')
attr = lambda tag, name: (re.search(r'\b' + name + r'="([^"]*)"', tag) or [None, None])[1]


def scan(text, is_book, is_chapter, is_verse, is_block, note_open, note_close):
    """Walks the markup and returns {book: {chapter: [verses that start a block]}}."""
    out, book, ch = {}, None, None
    pending = False   # a block has begun and no words have come before its first verse
    notes = 0
    for t in TOKEN.findall(text):
        if t.startswith('<'):
            if notes and note_close(t): notes -= 1; continue
            if note_open(t): notes += 1; continue
            if notes: continue
            b = is_book(t)
            if b is not None: book = b; ch = None; pending = False; continue
            c = is_chapter(t)
            if c is not None: ch = c; continue
            blk = is_block(t)
            if blk is not None: pending = blk; continue
            v = is_verse(t)
            if v is not None and book is not None and ch is not None:
                if pending: out.setdefault(book, {}).setdefault(ch, []).append(v)
                pending = False
        elif not notes and t.strip():
            pending = False   # words before a verse marker: the break falls inside a verse
    return out


def bsb(path):
    def block(t):
        if re.match(r'<(p|q)\b', t) and not t.endswith('/>'):
            return not NOT_BODY.match(attr(t, 'style') or 'p')
    return scan(open(path, encoding='utf8').read(),
                lambda t: CODES.index(attr(t, 'id')) if t.startswith('<book ') and attr(t, 'id') in CODES else (-1 if t.startswith('<book ') else None),
                lambda t: int(attr(t, 'id')) if t.startswith('<c ') else None,
                lambda t: int(re.match(r'\d+', attr(t, 'id')).group()) if t.startswith('<v ') else None,
                block,
                lambda t: re.match(r'<(f|x)\b', t) and not t.endswith('/>'),
                lambda t: re.match(r'</(f|x)>', t))


def kjv(path):
    def book(t):
        if t.startswith('<div') and attr(t, 'type') == 'book':
            return OSIS.index(attr(t, 'osisID')) if attr(t, 'osisID') in OSIS else -1
    def block(t):
        if re.match(r'<(p|l|lg)\b', t) and not t.endswith('/>') and not attr(t, 'eID'):
            return True
    return scan(open(path, encoding='utf8').read(), book,
                lambda t: int(attr(t, 'n')) if t.startswith('<chapter') and attr(t, 'sID') else None,
                lambda t: int(attr(t, 'n')) if t.startswith('<verse') and attr(t, 'sID') else None,
                block,
                lambda t: re.match(r'<(note|title)\b', t) and not t.endswith('/>'),
                lambda t: re.match(r'</(note|title)>', t))


def asv(folder):
    text = ''.join(open(os.path.join(folder, f), encoding='utf8').read() for f in sorted(os.listdir(folder)) if f.endswith('.usx'))
    def block(t):
        if t.startswith('<para') and not t.endswith('/>'):
            return not NOT_BODY.match(attr(t, 'style') or 'p')
    return scan(text,
                lambda t: CODES.index(attr(t, 'code')) if t.startswith('<book ') and attr(t, 'code') in CODES else (-1 if t.startswith('<book ') else None),
                lambda t: int(attr(t, 'number')) if t.startswith('<chapter') and attr(t, 'number') else None,
                lambda t: int(re.match(r'\d+', attr(t, 'number')).group()) if t.startswith('<verse') and attr(t, 'number') else None,
                block,
                lambda t: re.match(r'<note\b', t) and not t.endswith('/>'),
                lambda t: t == '</note>')


def table(found, chapters):
    """[book][chapter-1] -> sorted verse numbers after the first verse (verse 1 always starts a chapter)."""
    return [[sorted(set(v for v in found.get(b, {}).get(c + 1, []) if v > 1)) for c in range(chapters[b])] for b in range(66)]


if __name__ == '__main__':
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    chapters = [len(ch) for ch in json.load(open(os.path.join(root, 'data/bsb.json')))]
    out = {'bsb': table(bsb(sys.argv[1]), chapters), 'kjv': table(kjv(sys.argv[2]), chapters), 'asv': table(asv(sys.argv[3]), chapters)}
    for k, t in out.items():
        print(k, sum(len(c) for b in t for c in b), 'paragraph starts')
    json.dump(out, open(os.path.join(root, 'data/para.json'), 'w'), separators=(',', ':'))
