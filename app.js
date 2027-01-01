{
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/* ================= Storage ================= */
const PREFIX = 'folio.';
const store = {
  get(k, d) { try { const v = localStorage.getItem(PREFIX + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch {} },
};

const DEFAULTS = { theme: 'auto', size: 19, lead: 1.7, font: 'serif', flow: 'lines', layout: 'auto', turn: 'curl',
  pager: true, immersive: false, red: false, menus: 'auto', drawer: 'classic', keys: { nlt: '', ab: '' }, abBibles: [] };
const S = {
  set: Object.assign({}, DEFAULTS, store.get('settings', {})),
  ann: Object.assign({ hl: {}, notes: {}, bm: {} }, store.get('ann', {})),
  pos: Object.assign({ t: 'bsb', b: 42, c: 3, v: 1 }, store.get('pos', {})),
  hist: store.get('hist', []),
};
S.set.keys = Object.assign({}, DEFAULTS.keys, S.set.keys);
const saveSet = () => store.set('settings', S.set);
const saveAnn = () => store.set('ann', S.ann);

/* ================= Translations ================= */
const ATTRIB = {
  nlt: 'Scripture quotations are taken from the Holy Bible, New Living Translation, copyright © 1996, 2004, 2015 by Tyndale House Foundation. Used by permission of Tyndale House Publishers, Carol Stream, Illinois 60188. All rights reserved.',
};
// API.Bible ids for the licensed translations it carries.
const AB_IDS = { NIV: '78a9f6124f344018-01', NLT: 'd6e14a625393b4da-01', CSB: 'a556c5305ee15c3f-01' };
function translations() {
  const list = [
    { id: 'bsb', abbr: 'BSB', name: 'Berean Standard Bible', note: 'Modern English · offline', local: 'data/bsb.json' },
    { id: 'kjv', abbr: 'KJV', name: 'King James Version', note: '1769 · offline', local: 'data/kjv.json' },
    { id: 'asv', abbr: 'ASV', name: 'American Standard Version', note: '1901 · offline', local: 'data/asv.json' },
  ];
  const ab = !!S.set.keys.ab;
  // NLT: Tyndale's own service with an NLT key, otherwise through an API.Bible key.
  if (S.set.keys.nlt || !ab) list.push({ id: 'nlt', abbr: 'NLT', name: 'New Living Translation', note: 'Online · free key from Tyndale or API.Bible', key: 'nlt' });
  else list.push({ id: 'ab:' + AB_IDS.NLT, abbr: 'NLT', name: 'New Living Translation', note: 'Online · API.Bible', key: 'ab' });
  for (const [abbr, name] of [['NIV', 'New International Version'], ['CSB', 'Christian Standard Bible']])
    list.push(ab ? { id: 'ab:' + AB_IDS[abbr], abbr, name, note: 'Online · API.Bible', key: 'ab' }
      : { id: 'help-' + abbr.toLowerCase(), abbr, name, note: 'Online · add an API.Bible key in Settings', key: 'ab', help: true });
  for (const b of S.set.abBibles) if (!list.some(t => t.id === 'ab:' + b.id)) list.push({ id: 'ab:' + b.id, abbr: b.abbr, name: b.name, note: 'Online · API.Bible', key: 'ab' });
  return list;
}
const trInfo = id => translations().find(t => t.id === id) || translations()[0];

const localText = {};      // id -> [book][chapter][verse]
const localLoading = {};
function loadLocal(tr) {
  if (localText[tr.id]) return Promise.resolve(localText[tr.id]);
  if (localLoading[tr.id]) return localLoading[tr.id];
  return (localLoading[tr.id] = (async () => {
    const res = await fetch(tr.local);
    if (!res.ok) throw new Error('Could not load ' + tr.abbr);
    let data;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader(); const parts = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        parts.push(value); got += value.length;
        $('loadPct').textContent = (got / 1048576).toFixed(1) + ' MB';
      }
      const all = new Uint8Array(got); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
      data = JSON.parse(new TextDecoder().decode(all));
    } else data = await res.json();
    localText[tr.id] = data;
    return data;
  })().finally(() => { delete localLoading[tr.id]; }));
}

const onlineCache = new Map(); // "t|b|c" -> {verses, attrib}
const AB_HOSTS = ['https://rest.api.bible/v1', 'https://api.scripture.api.bible/v1'];
async function abFetch(path, key) {
  let lastErr;
  for (const h of AB_HOSTS) {
    try {
      const r = await fetch(h + path, { headers: { 'api-key': key } });
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error('API.Bible did not accept the key, or the key does not include this translation.'), { fatal: true });
      if (!r.ok) throw new Error('API.Bible answered ' + r.status);
      return await r.json();
    } catch (e) { lastErr = e; if (e.fatal) break; }
  }
  throw lastErr;
}
function parseBracketed(text) {
  const parts = text.split(/\[(\d+)\]/); const out = [];
  for (let i = 1; i < parts.length; i += 2) out[+parts[i] - 1] = parts[i + 1].replace(/\s+/g, ' ').trim();
  for (let i = 0; i < out.length; i++) if (out[i] == null) out[i] = '';
  return out;
}
async function fetchOnline(tr, b, c) {
  const k = `${tr.id}|${b}|${c}`;
  if (onlineCache.has(k)) return onlineCache.get(k);
  const bk = BOOKS[b]; const key = S.set.keys[tr.key];
  if (!key) throw Object.assign(new Error(`Add your free ${tr.key === 'ab' ? 'API.Bible' : tr.abbr} key in Settings to read the ${tr.abbr}.`), { needKey: true });
  let verses, attrib, paras;
  if (tr.id === 'nlt') {
    const q = new URLSearchParams({ ref: `${bk.name.replace(/ /g, '')}.${c}`, version: 'NLT', key });
    const r = await fetch('https://api.nlt.to/api/passages?' + q);
    if (!r.ok) throw new Error('The NLT service answered ' + r.status);
    const html = await r.text();
    paras = [];
    for (const m of html.matchAll(/<verse_export[^>]*\bvn="(\d+)"[^>]*>([\s\S]*?)<\/verse_export>/g))
      if (/^<p\b/.test(m[2].replace(/<h[23][^>]*>[\s\S]*?<\/h[23]>/g, '').trim())) paras.push(+m[1]);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('.tn,.tn-ref,a.a-tn,h2,h3,.subhead,.chapter-number,.sp').forEach(e => e.remove());
    verses = [];
    doc.querySelectorAll('verse_export').forEach(el => {
      const vn = +el.getAttribute('vn'); el.querySelectorAll('.vn').forEach(e => e.remove());
      if (vn) verses[vn - 1] = el.textContent.replace(/\s+/g, ' ').trim();
    });
    for (let i = 0; i < verses.length; i++) if (verses[i] == null) verses[i] = '';
    if (!verses.length) throw new Error('The NLT service returned no verses. Check your key.');
    attrib = ATTRIB.nlt;
  } else {
    const id = tr.id.slice(3);
    const j = await abFetch(`/bibles/${encodeURIComponent(id)}/chapters/${bk.code}.${c}?content-type=text&include-notes=false&include-titles=false&include-chapter-numbers=false&include-verse-numbers=true&include-verse-spans=false`, key);
    verses = parseBracketed(j.data.content || ''); attrib = j.data.copyright || '';
    paras = [...(j.data.content || '').matchAll(/(?:^|\n)\s*\[(\d+)\]/g)].map(m => +m[1]);
  }
  const v = { verses, attrib, paras: paras && paras.length > 1 ? paras : null };
  onlineCache.set(k, v);
  return v;
}

/** Text of a chapter if already available, otherwise undefined. */
function peekText(t, b, c) {
  const tr = trInfo(t);
  if (tr.local) { const d = localText[tr.id]; return d && { verses: d[b][c - 1] || [], attrib: '' }; }
  return onlineCache.get(`${tr.id}|${b}|${c}`);
}
async function getText(t, b, c) {
  const tr = trInfo(t);
  if (tr.local) { const d = await loadLocal(tr); return { verses: d[b][c - 1] || [], attrib: '' }; }
  return fetchOnline(tr, b, c);
}

/* ================= Layout ================= */
const stage = $('stage'), bookEl = $('book'), measure = $('measure');
let L = null;
function computeLayout() {
  const W = stage.clientWidth, H = stage.clientHeight;
  const spread = S.set.layout === 'spread' || (S.set.layout === 'auto' && W >= 640 && W > H * 0.72);
  // Immersive mode: the pages run to the edges of the screen, with no desk around them.
  const imm = !!S.set.immersive;
  const m = spread && !imm ? clamp(Math.round(W * 0.025), 10, 28) : 0;
  let pw, ph = H - 2 * m, rects;
  if (spread) {
    pw = imm ? Math.floor(W / 2) : Math.min(Math.floor((W - 2 * m) / 2), 640);
    const x = Math.round(W / 2);
    rects = { left: { x: x - pw, y: m, w: pw, h: ph }, right: { x, y: m, w: pw, h: ph } };
  } else {
    pw = imm ? W : Math.min(W, 720);
    rects = { single: { x: Math.round((W - pw) / 2), y: 0, w: pw, h: ph } };
  }
  const padX = Math.round(clamp(pw * 0.075, 20, 52));
  const padTop = 46, padBot = 42;
  const cw = pw - 2 * padX, ch = Math.max(120, ph - padTop - padBot);
  return { W, H, spread, pw, ph, rects, padX, padTop, padBot, cw, ch, gap: 2 * padX,
    sig: [W, H, spread, imm, S.set.size, S.set.lead, S.set.font, S.set.flow, S.set.red, fontGen, paraGen, redGen].join() };
}

/* ================= Chapters → pages ================= */
const ICON_NOTE = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
const ICON_BM = '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>';
// Title pages: a lettered page before chapter 1 of each book.
const ORD = { 1: 'FIRST ', 2: 'SECOND ', 3: 'THIRD ' };
function titleParts(b) {
  const bk = BOOKS[b], m = bk.name.match(/^(\d) (.+)$/), num = m ? ORD[m[1]] : '', base = m ? m[2] : bk.name;
  if (bk.code === 'SNG') return ['THE SONG OF', 'Solomon'];
  if (bk.cat === 'gospel') return ['THE GOSPEL OF', base];
  if (bk.cat === 'acts') return ['THE ACTS OF THE', 'Apostles'];
  if (bk.cat === 'paul' || bk.code === 'HEB') return [`THE ${num}LETTER TO${/^(Timothy|Titus|Philemon)$/.test(base) ? '' : ' THE'}`, base];
  if (bk.cat === 'general') return [`THE ${num}LETTER OF`, base];
  return [`THE ${num}BOOK OF`, base];
}
function titleHTML(b) {
  const [head, name] = titleParts(b);
  const n = Math.round(Math.min(L.cw * 0.27, L.ch * 0.2, L.cw * 0.92 / (name.length * 0.42)));
  const hs = Math.round(Math.max(10, Math.min(15, n * 0.2, L.cw * 0.92 / (head.length * 0.95))));
  return `<div class="tp" style="height:${L.ch}px"><div class="tp-h" style="font-size:${hs}px">${head}</div><div class="tp-n" style="font-size:${n}px">${esc(name)}</div></div>`;
}
// Paragraphs: where each translation starts a new paragraph (or a line of poetry), as verse numbers.
// The built-in translations read them from data/para.json (made by tools/build-paragraphs.py from the
// publishers' marked-up editions); the online ones from the service's own markup.
let paraData = null, paraLoading = null, paraGen = 0;
function loadParas() {
  if (paraData || paraLoading) return;
  paraLoading = fetch('data/para.json').then(r => r.json()).then(d => { paraData = d; paraGen++; relayoutSoon(); })
    .catch(() => { paraLoading = null; });
}
function paraStarts(t, b, c, txt) {
  const tr = trInfo(t);
  if (tr.local) { if (!paraData) { loadParas(); return null; } const a = paraData[tr.id]?.[b]?.[c - 1]; return a ? new Set(a) : null; }
  return txt.paras ? new Set(txt.paras) : null;
}
/* ---- Words of Jesus in red. KJV and ASV: exact ranges, from the KJV's red-letter edition. Translations with
   quotation marks: the quotations in the verses where he speaks; where others speak in the same verse too,
   the KJV's words for each speaker decide which quotation is his. */
let RED = null, redLoading = null, redGen = 0;
function redData() {
  return redLoading ||= fetch('data/red.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(d => { RED = d; redGen++; relayoutSoon(); }).catch(() => { redLoading = null; });
}
const redWords = s => (s.toLowerCase().replace(/[’']/g, '').match(/[a-z]{4,}/g) || []);
// For one chapter: verse number -> ranges [start, end) of his words in that verse's text.
function redRanges(t, b, c, verses) {
  if (!S.set.red || b < 39) return null;
  if (!RED) { redData(); return null; }
  const out = {}, exact = RED[t];
  if (exact) { verses.forEach((tx, i) => { const r = exact[`${b}.${c}.${i + 1}`]; if (r && tx) out[i + 1] = r; }); return out; }
  let open = false, redQ = false; // a quotation still open from the verse before, and whether it is his
  verses.forEach((tx, i) => {
    const cue = tx && RED.cue[`${b}.${c}.${i + 1}`];
    if (!cue) { open = false; return; }
    const [his, rest] = cue.map(a => new Set(a)), rg = [];
    const SAYS = '(said|says|asked|asks|answered|replied|told|declared|added|continued|called|cried|spoke)';
    const mine = (q, before, after) => {
      let h = 0, o = 0; for (const w of redWords(q)) { if (his.has(w)) h++; if (rest.has(w)) o++; }
      if (h !== o) return h > o;
      if (!rest.size) return true;
      // the same words both ways: whoever the verse names as speaking, before or after the quotation
      return new RegExp(`\\b(jesus|he|the lord)\\b[^“”.]{0,40}\\b${SAYS}\\b[^“”]*$`, 'i').test(before)
        || new RegExp(`^[\\s,]*(jesus|he|the lord)\\s+${SAYS}`, 'i').test(after);
    };
    let start = open ? 0 : -1, last = 0, seen = open;
    for (let k = 0; k < tx.length; k++) {
      const ch = tx[k];
      if (ch === '“' && start < 0) { start = k; seen = true; }
      else if (ch === '”' && start >= 0) {
        const q = tx.slice(start, k + 1);
        if (start === 0 && open ? redQ : mine(q, tx.slice(last, start), tx.slice(k + 1))) rg.push([start, k + 1]);
        last = k + 1; start = -1;
      }
    }
    if (start >= 0) { // a quotation running on into the next verse
      const q = tx.slice(start), his2 = start === 0 && open ? redQ : mine(q, tx.slice(last, start), '');
      if (his2) rg.push([start, tx.length]);
      open = true; redQ = his2;
    } else open = false;
    if (!seen) rg.push([0, tx.length]); // no quotation marks at all: the verse is his speech
    if (rg.length) out[i + 1] = rg;
  });
  return out;
}
function redHTML(tx, rg) {
  if (!rg) return esc(tx);
  let h = '', at = 0;
  for (const [a, e] of rg) { h += esc(tx.slice(at, a)) + `<span class="wj">${esc(tx.slice(a, e))}</span>`; at = e; }
  return h + esc(tx.slice(at));
}
function chapterHTML(t, b, c, txt) {
  const bk = BOOKS[b], red = redRanges(t, b, c, txt.verses);
  let h = (c === 1 ? titleHTML(b) : '') + `<div class="ch-head"><span class="bk">${esc(bk.name)} ${c}</span></div>`;
  const spans = txt.verses.map((tx, i) => {
    if (!tx) return '';
    const v = i + 1, k = `${b}.${c}.${v}`, hl = S.ann.hl[k];
    const mk = (S.ann.notes[k] ? `<span class="mk" data-note="${k}">${ICON_NOTE}</span>` : '') + (S.ann.bm[k] ? `<span class="mk bm">${ICON_BM}</span>` : '');
    return `<span class="v${hl ? ' hl-' + hl.c : ''}" data-v="${v}"><sup>${v}</sup>${red ? redHTML(tx, red[v]) : esc(tx)}${mk}</span>${S.set.flow === 'para' ? ' ' : ''}`;
  });
  if (S.set.flow === 'para') {
    // One <p> per paragraph of the translation; without paragraph data, the chapter is one paragraph.
    const starts = paraStarts(t, b, c, txt);
    let open = false;
    txt.verses.forEach((tx, i) => {
      if (!tx) return;
      if (!open || starts?.has(i + 1)) { h += (open ? '</p>' : '') + '<p>'; open = true; }
      h += spans[i];
    });
    if (open) h += '</p>';
  } else h += spans.join('');
  if (txt.attrib) h += `<div class="attrib">${esc(txt.attrib)}</div>`;
  return h;
}
function errorHTML(t, b, c, err) {
  const tr = trInfo(t);
  const offline = !err.needKey && (err instanceof TypeError);
  const msg = offline
    ? `This page could not reach the ${esc(tr.abbr)} service. Check your connection. Inside a Claude preview, online translations are blocked; they work once the app is installed on your phone.`
    : esc(err.message || String(err));
  return `<div class="ch-head"><span class="bk">${esc(BOOKS[b].name)} ${c}</span></div>
    <div class="err"><b>${esc(tr.abbr)} isn't available right now</b>${msg}
    <p><button class="pill" data-act="settings">Open settings</button> <button class="pill" data-act="bsb">Read in BSB</button></p></div>`;
}

const flowStyle = () => `width:${L.cw}px;height:${L.ch}px;column-width:${L.cw}px;column-gap:${L.gap}px`;
const flowClass = () => 'flow' + (S.set.flow === 'lines' ? ' lines' : '');
let chapCache = new Map(); // key -> chapter object (valid for current L.sig)

function buildChapter(t, b, c, txt, err) {
  const html = err ? errorHTML(t, b, c, err) : chapterHTML(t, b, c, txt);
  measure.innerHTML = `<div class="${flowClass()}" style="${flowStyle()}">${html}</div>`;
  const f = measure.firstChild, step = L.cw + L.gap;
  const n = Math.max(1, Math.round((f.scrollWidth + L.gap) / step));
  const left0 = f.getBoundingClientRect().left, vpage = {};
  f.querySelectorAll('.v').forEach(s => {
    const r = s.getClientRects()[0]; if (r) vpage[s.dataset.v] = clamp(Math.floor((r.left - left0 + 2) / step), 0, n - 1);
  });
  measure.innerHTML = '';
  const C = { key: `${t}|${b}|${c}`, t, b, c, html, n, vpage, err: !!err, count: txt ? txt.verses.length : 0 };
  if (!err) chapCache.set(C.key, C);
  return C;
}
function peekChapter(t, b, c) {
  const k = `${t}|${b}|${c}`;
  if (chapCache.has(k)) return chapCache.get(k);
  const txt = peekText(t, b, c);
  return txt ? buildChapter(t, b, c, txt) : null;
}
async function loadChapter(t, b, c) {
  const C = peekChapter(t, b, c); if (C) return C;
  try { const txt = await getText(t, b, c); return chapCache.get(`${t}|${b}|${c}`) || buildChapter(t, b, c, txt); }
  catch (e) { return buildChapter(t, b, c, null, e); }
}
const lastStart = C => L.spread ? (C.n - 1) - ((C.n - 1) % 2) : C.n - 1;
const startFor = (C, v) => { const p = C.vpage[v] ?? 0; return L.spread ? p - (p % 2) : p; };
function firstVerse(C, s) {
  let best = null;
  for (const [v, p] of Object.entries(C.vpage)) if (p >= s && (best === null || +v < best)) best = +v;
  return best || 1;
}

/* ================= Views ================= */
let view = null; // {C, s}
const neighbour = (b, c, dir) => {
  if (dir > 0) { if (c < BOOKS[b].chapters) return [b, c + 1]; return b < 65 ? [b + 1, 1] : null; }
  if (c > 1) return [b, c - 1]; return b > 0 ? [b - 1, BOOKS[b - 1].chapters] : null;
};
/** Where a turn in direction dir leads: {t,b,c,s} with s=-1 meaning "last spread". */
function targetOf(v, dir) {
  const step = L.spread ? 2 : 1;
  const s = v.s + dir * step;
  if (s >= 0 && s < v.C.n) return { t: v.C.t, b: v.C.b, c: v.C.c, s };
  const nb = neighbour(v.C.b, v.C.c, dir); if (!nb) return null;
  return { t: v.C.t, b: nb[0], c: nb[1], s: dir > 0 ? 0 : -1 };
}
function resolve(tg, C) { return { C, s: tg.s === -1 ? lastStart(C) : tg.s }; }
function peekTarget(dir) {
  const tg = targetOf(view, dir); if (!tg) return null;
  if (tg.b === view.C.b && tg.c === view.C.c) return { C: view.C, s: tg.s };
  const C = peekChapter(tg.t, tg.b, tg.c);
  return C ? resolve(tg, C) : undefined; // undefined = exists but not loaded
}

/* ---------- page elements ---------- */
function pageEl(C, p, side, rect) {
  const el = document.createElement('div');
  const blank = !C || p >= C.n;
  el.className = 'page ' + side + (blank ? ' blank' : '') + (!blank && C.c === 1 && p === 0 && !C.err ? ' title' : '');
  if (rect) Object.assign(el.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.w + 'px', height: rect.h + 'px' });
  if (blank) { el.innerHTML = `<div class="win" style="inset:0"></div>`; return el; }
  const bk = BOOKS[C.b], tr = trInfo(C.t);
  const run = side === 'left' ? `<span>${esc(tr.abbr)}</span><span>${esc(bk.name)} ${C.c}</span>` : `<span>${esc(bk.name)} ${C.c}</span><span>${esc(tr.abbr)}</span>`;
  el.innerHTML = `<div class="run top" style="padding:0 ${L.padX}px">${run}</div>
    <div class="win" style="left:${L.padX}px;top:${L.padTop}px;width:${L.cw}px;height:${L.ch}px">
      <div class="${flowClass()}" style="${flowStyle()};transform:translateX(${-p * (L.cw + L.gap)}px)">${C.html}</div></div>
    <div class="run bot">${p + 1} / ${C.n}</div>`;
  return el;
}
function spreadPages(v) {
  if (L.spread) return [pageEl(v.C, v.s, 'left', L.rects.left), pageEl(v.C, v.s + 1, 'right', L.rects.right)];
  return [pageEl(v.C, v.s, 'single', L.rects.single)];
}

function render() {
  bookEl.className = L.spread ? 'spread' : 'single';
  bookEl.replaceChildren(...spreadPages(view));
  applySel();
  const C = view.C, bk = BOOKS[C.b], tr = trInfo(C.t);
  $('refText').textContent = `${bk.name} ${C.c}`;
  $('transBtn').textContent = tr.abbr;
  const last = L.spread ? Math.min(view.s + 2, C.n) : view.s + 1;
  $('pageInfo').textContent = L.spread && view.s + 1 < C.n ? `Pages ${view.s + 1}–${last} of ${C.n}` : `Page ${view.s + 1} of ${C.n}`;
  $('bar').firstChild.style.width = ((CH_OFF[C.b] + C.c - 1 + (view.s + 1) / C.n) / TOTAL_CH * 100).toFixed(2) + '%';
  $('loading').hidden = true;
  S.pos = { t: C.t, b: C.b, c: C.c, v: firstVerse(C, view.s) };
  store.set('pos', S.pos);
  document.title = `${bk.name} ${C.c} · Charis`;
}
const CH_OFF = []; let TOTAL_CH = 0;
BOOKS.forEach((b, i) => { CH_OFF[i] = TOTAL_CH; TOTAL_CH += b.chapters; });

function prefetch() {
  for (const dir of [1, -1]) {
    const nb = neighbour(view.C.b, view.C.c, dir);
    if (nb) loadChapter(view.C.t, nb[0], nb[1]);
  }
}

/* ================= Page turning ================= */
let busy = false;
const ease = p => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function tween(from, to, ms, fn) {
  return new Promise(res => {
    if (reduced.matches || ms <= 0) { fn(to); return res(); }
    const t0 = performance.now();
    const tick = now => { const k = clamp((now - t0) / ms); fn(from + (to - from) * ease(k)); k < 1 ? requestAnimationFrame(tick) : res(); };
    requestAnimationFrame(tick);
  });
}

/** Builds the animated scene for a turn from view v to view v2; returns {set(p), dur}. */
function makeScene(v, v2, dir) {
  const mode = reduced.matches ? 'none' : S.set.turn;
  if (mode === 'none') return { set() {}, dur: 0 };
  if (mode === 'slide') {
    const a = document.createElement('div'), b = document.createElement('div');
    a.className = b.className = 'slide-wrap';
    a.append(...spreadPages(v)); b.append(...spreadPages(v2));
    bookEl.replaceChildren(a, b);
    const W = L.W;
    return { dur: 320, set(p) { a.style.transform = `translateX(${-dir * p * W}px)`; b.style.transform = `translateX(${dir * (1 - p) * W}px)`; } };
  }
  // Peeling page: a backward turn is the forward peel played in reverse.
  const curl = dir > 0 ? makeCurl(v, v2) : makeCurl(v2, v);
  return { dur: curl.dur, set: (p, lift) => curl.set(dir > 0 ? p : 1 - p, lift) };
}

/* ---------- Page curl geometry ----------
   The leaf is lifted by its bottom-right corner C. When the corner is pulled to P,
   the crease is the perpendicular bisector of C–P. Paper on the corner's side of the
   crease is folded over: it is reflected across the crease and shows the back of the leaf. */
function clipHalf(pts, mid, n, corner) {
  const f = q => (q.x - mid.x) * n.x + (q.y - mid.y) * n.y, inside = q => corner ? f(q) >= 0 : f(q) <= 0, out = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length], fa = f(a), fb = f(b);
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) { const t = fa / (fa - fb); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
  });
  return out;
}
const polyCss = pts => pts.length > 2 ? `polygon(${pts.map(q => `${q.x.toFixed(1)}px ${q.y.toFixed(1)}px`).join(',')})` : 'polygon(0 0,0 0,0 0)';
const mk = (cls, ...kids) => { const d = document.createElement('div'); d.className = cls; d.append(...kids); return d; };
/** A shading strip that starts on the crease and fades out along direction d. */
function placeStrip(el, mid, d, w, D) {
  const u = { x: -d.y, y: d.x };
  el.style.width = w + 'px'; el.style.height = 2 * D + 'px';
  el.style.transform = `matrix(${d.x},${d.y},${u.x},${u.y},${mid.x - D * u.x},${mid.y - D * u.y})`;
}
/** Forward peel from view vA to view vB. set(p, lift): p 0..1, lift = extra px the corner is raised. */
function makeCurl(vA, vB) {
  const r = L.spread ? L.rects.right : L.rects.single, W = r.w, H = r.h, D = W + H;
  let base, front, back;
  if (L.spread) {
    base = [pageEl(vA.C, vA.s, 'left', L.rects.left), pageEl(vB.C, vB.s + 1, 'right', r)];
    front = pageEl(vA.C, vA.s + 1, 'right', r);
    back = pageEl(vB.C, vB.s, 'left back');
  } else {
    base = [pageEl(vB.C, vB.s, 'single', r)];
    front = pageEl(vA.C, vA.s, 'single', r);
    back = pageEl(null, 0, 'single back');
  }
  Object.assign(back.style, { left: 0, top: 0, width: W + 'px', height: H + 'px', transformOrigin: '0 0' });
  const underStrip = mk('strip under'), frontStrip = mk('strip front'), flapStrip = mk('strip flap');
  const underWrap = mk('clip', underStrip), frontWrap = mk('clip', frontStrip), flap = mk('flap', back), flapWrap = mk('clip', flapStrip);
  const layer = mk('curl', underWrap, flap, flapWrap);
  Object.assign(layer.style, { left: r.x + 'px', top: r.y + 'px', width: W + 'px', height: H + 'px' });
  front.append(frontWrap);
  bookEl.replaceChildren(...base, front, layer);
  const C = { x: W, y: H }, rect = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const M = q => ({ x: W - q.x, y: q.y }); // leaf point -> the same point on the leaf's back side
  return {
    dur: L.spread ? 760 : 640,
    set(p, lift = 0) {
      // The corner travels to the spine-mirrored corner, arcing upward as a hand would lift it.
      const P = { x: W - 2 * W * p, y: Math.min(H, H - Math.sin(Math.PI * p) * H * 0.16 - lift) };
      // Paper can't stretch: the corner stays within one page-width of the spine's foot.
      const sx = P.x, sy = P.y - H, sd = Math.hypot(sx, sy);
      if (sd > W) { P.x = sx * W / sd; P.y = H + sy * W / sd; }
      const dx = C.x - P.x, dy = C.y - P.y, len = Math.hypot(dx, dy);
      if (len < 1) { front.style.clipPath = 'none'; layer.style.visibility = frontWrap.style.visibility = 'hidden'; return; }
      layer.style.visibility = frontWrap.style.visibility = '';
      const n = { x: dx / len, y: dy / len }, mid = { x: (C.x + P.x) / 2, y: (C.y + P.y) / 2 };
      const R = q => { const k = 2 * ((q.x - mid.x) * n.x + (q.y - mid.y) * n.y); return { x: q.x - k * n.x, y: q.y - k * n.y }; };
      const keep = clipHalf(rect, mid, n, false), fold = clipHalf(rect, mid, n, true);
      front.style.clipPath = polyCss(keep);
      const o = R(M({ x: 0, y: 0 })), ex = R(M({ x: 1, y: 0 })), ey = R(M({ x: 0, y: 1 }));
      back.style.transform = `matrix(${ex.x - o.x},${ex.y - o.y},${ey.x - o.x},${ey.y - o.y},${o.x},${o.y})`;
      back.style.clipPath = polyCss(fold.map(M));
      underWrap.style.clipPath = polyCss(fold);
      frontWrap.style.clipPath = polyCss(keep);
      flapWrap.style.clipPath = polyCss(fold.map(R));
      const reach = len / 2, w = clamp(reach * 0.55, 6, 90), fade = clamp(1.25 - p, 0.25, 1);
      const back_ = { x: -n.x, y: -n.y };
      placeStrip(underStrip, mid, n, w * 1.4, D);       // shadow the lifted page casts on the page beneath
      placeStrip(frontStrip, mid, back_, w * 0.5, D);   // the flat page darkens where it bends up
      placeStrip(flapStrip, mid, back_, w * 1.1, D);    // curvature shading on the folded-over back
      underStrip.style.opacity = frontStrip.style.opacity = flapStrip.style.opacity = fade.toFixed(3);
      flap.style.filter = `drop-shadow(${(-n.x * 6).toFixed(1)}px ${(-n.y * 4 + 2).toFixed(1)}px ${(6 + w * 0.15).toFixed(1)}px rgba(0,0,0,${(0.32 * fade).toFixed(2)}))`;
    },
  };
}

async function turn(dir) {
  if (busy || !view) return;
  clearSel();
  let v2 = peekTarget(dir);
  if (v2 === null) return toast(dir > 0 ? 'End of Revelation' : 'Start of Genesis');
  busy = true;
  if (v2 === undefined) { const tg = targetOf(view, dir); v2 = resolve(tg, await loadChapter(tg.t, tg.b, tg.c)); }
  const sc = makeScene(view, v2, dir);
  sc.set(0);
  await tween(0, 1, sc.dur, p => sc.set(p));
  commit(v2);
}
function commit(v2) { view = v2; busy = false; render(); prefetch(); }

/* ---------- gestures ---------- */
let pd = null;
stage.addEventListener('pointerdown', e => {
  if (e.button > 0 || busy || !view) return;
  pd = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
});
stage.addEventListener('pointermove', e => {
  if (!pd || e.pointerId !== pd.id) return;
  const dx = e.clientX - pd.x, dy = e.clientY - pd.y;
  if (Math.hypot(dx, dy) > 10) pd.moved = true;
  if (!pd.scene && !pd.dead && pd.moved) {
    if (Math.abs(dx) > Math.abs(dy) * 1.2) {
      const dir = dx < 0 ? 1 : -1; pd.dir = dir;
      const v2 = peekTarget(dir);
      if (v2 && (S.set.turn !== 'none' && !reduced.matches)) {
        clearSel(); busy = true;
        pd.v2 = v2; pd.scene = makeScene(view, v2, dir); pd.scene.set(0);
        try { stage.setPointerCapture(e.pointerId); } catch {}
      } else pd.dead = true;
    } else pd.dead = true;
  }
  if (pd.scene) {
    const dist = (L.spread ? L.pw : L.pw * 0.85);
    pd.p = clamp(-dx * pd.dir / dist); pd.lift = -(e.clientY - pd.y) * 0.8; pd.scene.set(pd.p, pd.lift);
    pd.vx = dx / Math.max(1, performance.now() - pd.t);
  }
});
async function endPointer(e, cancelled) {
  if (!pd || e.pointerId !== pd.id) return;
  const g = pd; pd = null;
  const dx = e.clientX - g.x;
  if (g.scene) {
    const p = g.p || 0, flick = Math.abs(dx) > 30 && Math.abs(dx) / (performance.now() - g.t) > 0.45;
    const done = !cancelled && (p > 0.28 || flick);
    const lift = g.lift || 0, to = done ? 1 : 0, span = Math.abs(to - p) || 1;
    await tween(p, to, g.scene.dur * span + 60, q => g.scene.set(q, lift * Math.abs(to - q) / span));
    if (done) commit(g.v2); else { busy = false; render(); }
    return;
  }
  if (cancelled) return;
  if (g.moved) { if (g.dir && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - g.y)) turn(g.dir); return; }
  tap(e);
}
stage.addEventListener('pointerup', e => endPointer(e, false));
stage.addEventListener('pointercancel', e => endPointer(e, true));

function tap(e) {
  const act = e.target.closest('[data-act]');
  if (act) { if (act.dataset.act === 'settings') openSheet('settings'); else setTranslation('bsb'); return; }
  const pageNode = e.target.closest('.page');
  if (pageNode) {
    const r = pageNode.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    const edge = L.spread ? (pageNode.classList.contains('left') ? x < 0.1 : x > 0.9) : (x < 0.1 || x > 0.9);
    if (edge) return turn(x < 0.5 ? -1 : 1);
  }
  const note = e.target.closest('.mk[data-note]');
  if (note) { const [, , v] = note.dataset.note.split('.'); S.sel = new Set([+v]); applySel(); return openNote(); }
  const vs = e.target.closest('.v');
  if (vs) { toggleSel(+vs.dataset.v); return; }
  if (S.sel.size) clearSel();
  else if (document.body.classList.contains('bars-up')) showTopBar(false);
}

$('prevBtn').onclick = () => turn(-1);
$('nextBtn').onclick = () => turn(1);
document.addEventListener('keydown', e => {
  if (e.target.matches('input,textarea,select')) return;
  if (e.key === 'Escape') { if (!closeTop()) clearSel(); return; }
  if (openSheets().length || drawerOpen() || !$('noteDlg').hidden) return;
  if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); turn(1); }
  if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); turn(-1); }
});

/* ================= Going places ================= */
async function goTo(b, c, v = 1, t = S.pos.t, flash = false) {
  $('loading').hidden = !!view;
  const C = await loadChapter(t, b, c);
  view = { C, s: c === 1 && v === 1 ? 0 : startFor(C, v) }; // chapter 1 opens on its title page
  render(); prefetch();
  S.hist = [{ b, c }, ...S.hist.filter(h => h.b !== b || h.c !== c)].slice(0, 40);
  store.set('hist', S.hist);
  if (flash === 'pulse') { const el = bookEl.querySelector(`.v[data-v="${v}"]`); if (el && !(c === 1 && v === 1)) { el.classList.add('pulse'); setTimeout(() => el.classList.remove('pulse'), 1800); } }
  else if (flash && v > 1) { S.sel = new Set([v]); applySel(); showBar(); }
}
function setTranslation(t) {
  const tr = trInfo(t);
  if (tr.help) { openSheet('settings'); $('kAb').focus(); return toast(`Add your API.Bible key to read the ${tr.abbr}`); }
  closeSheets();
  goTo(S.pos.b, S.pos.c, S.pos.v, t);
}

/* ================= Verse selection & annotations ================= */
S.sel = new Set();
function applySel() {
  bookEl.querySelectorAll('.v').forEach(s => s.classList.toggle('sel', S.sel.has(+s.dataset.v)));
}
function toggleSel(v) { S.sel.has(v) ? S.sel.delete(v) : S.sel.add(v); applySel(); S.sel.size ? showBar() : hideBar(); }
function clearSel() { if (!S.sel.size) return; S.sel.clear(); applySel(); hideBar(); }
const selList = () => [...S.sel].sort((a, b) => a - b);
function refLabel(b, c, vs) {
  const runs = []; let st = vs[0], pr = vs[0];
  for (const v of vs.slice(1).concat(Infinity)) { if (v === pr + 1) { pr = v; continue; } runs.push(st === pr ? st : `${st}–${pr}`); st = pr = v; }
  return `${BOOKS[b].name} ${c}:${runs.join(', ')}`;
}
const verseText = (C, v) => { const t = peekText(C.t, C.b, C.c); return t ? t.verses[v - 1] || '' : ''; };
const HL = ['yellow', 'green', 'blue', 'pink', 'orange'];
$('swatches').innerHTML = HL.map(c => `<button data-c="${c}" aria-label="Highlight ${c}" style="background:var(--hl-${c})"></button>`).join('') +
  `<button data-c="" class="none" aria-label="Remove highlight"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
function showBar() {
  const C = view.C, vs = selList();
  $('vbRef').textContent = refLabel(C.b, C.c, vs);
  const cur = S.ann.hl[`${C.b}.${C.c}.${vs[0]}`];
  $('swatches').querySelectorAll('button').forEach(b => b.classList.toggle('on', !!cur && b.dataset.c === cur.c));
  $('vbMark').textContent = S.ann.bm[`${C.b}.${C.c}.${vs[0]}`] ? 'Remove bookmark' : 'Bookmark';
  $('vbNote').textContent = S.ann.notes[`${C.b}.${C.c}.${vs[0]}`] ? 'Edit note' : 'Note';
  $('vbOrig').textContent = C.b < 39 ? 'Hebrew' : 'Greek';
  const mapBtn = () => { $('vbMap').hidden = !placesFor(C.b, C.c, vs).length; };
  $('vbMap').hidden = true; if (AT.data) mapBtn(); else atlasData().then(() => { if (!$('verseBar').hidden) mapBtn(); }).catch(() => {});
  $('verseBar').hidden = false;
}
function hideBar() { $('verseBar').hidden = true; }
function refreshChapter() {
  const C = view.C, txt = peekText(C.t, C.b, C.c); if (!txt) return;
  chapCache.delete(C.key);
  const C2 = buildChapter(C.t, C.b, C.c, txt);
  view = { C: C2, s: Math.min(view.s, lastStart(C2)), anchor: view.anchor };
  render();
}
$('swatches').onclick = e => {
  const btn = e.target.closest('button'); if (!btn) return;
  const C = view.C, ts = Date.now();
  for (const v of selList()) {
    const k = `${C.b}.${C.c}.${v}`;
    if (btn.dataset.c) S.ann.hl[k] = { c: btn.dataset.c, ts, snip: verseText(C, v).slice(0, 200) }; else delete S.ann.hl[k];
  }
  saveAnn(); clearSel(); refreshChapter();
};
$('vbMark').onclick = () => {
  const C = view.C, vs = selList(), k = `${C.b}.${C.c}.${vs[0]}`;
  if (S.ann.bm[k]) { delete S.ann.bm[k]; toast('Bookmark removed'); }
  else { S.ann.bm[k] = { ts: Date.now(), to: vs[vs.length - 1], snip: vs.map(v => verseText(C, v)).join(' ').slice(0, 240) }; toast('Bookmarked ' + refLabel(C.b, C.c, vs)); }
  saveAnn(); clearSel(); refreshChapter();
};
$('vbCopy').onclick = async () => {
  const C = view.C, vs = selList();
  const text = `${vs.map(v => verseText(C, v)).join(' ')}\n— ${refLabel(C.b, C.c, vs)} (${trInfo(C.t).abbr})`;
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copy was blocked on this screen'); }
  clearSel();
};
$('vbClear').onclick = clearSel;

// The note being edited: { key, b, c, v, to, lib }. lib = opened from the Library rather than the page.
let noteCtx = null, skipPop = false;
function openNote(fromLib) {
  if (fromLib) {
    const n = S.ann.notes[fromLib], [b, c, v] = fromLib.split('.').map(Number);
    noteCtx = { key: fromLib, b, c, v, to: (n && n.to) || v, lib: true };
  } else {
    const C = view.C, vs = selList();
    noteCtx = { key: `${C.b}.${C.c}.${vs[0]}`, b: C.b, c: C.c, v: vs[0], to: vs[vs.length - 1], lib: false };
  }
  const n = S.ann.notes[noteCtx.key], vs = [];
  for (let v = noteCtx.v; v <= noteCtx.to; v++) vs.push(v);
  $('noteRef').textContent = refLabel(noteCtx.b, noteCtx.c, vs);
  $('noteText').value = n ? n.text : '';
  $('noteDel').hidden = !n; $('noteGo').hidden = !noteCtx.lib;
  $('noteDlg').hidden = false; hideBar(); fitNote();
  try { history.pushState({ note: 1 }, ''); } catch {}
  // From the Library the note is opened to read first, so the keyboard stays down until the text is tapped.
  if (!noteCtx.lib) setTimeout(() => $('noteText').focus(), 50);
}
function fitNote() {
  const ta = $('noteText'); ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight + 4, innerHeight * 0.62) + 'px';
}
$('noteText').addEventListener('input', fitNote);
// Close the dialog. done: the note changed, so redraw what shows it.
function closeNote(done) {
  if ($('noteDlg').hidden) return;
  $('noteDlg').hidden = true;
  const ctx = noteCtx;
  if (ctx && !ctx.lib) clearSel();
  if (done) { refreshChapter(); if (ctx && ctx.lib && !$('lib').hidden) renderLib(); }
  if (history.state?.note) { skipPop = true; try { history.back(); } catch { skipPop = false; } }
}
$('vbNote').onclick = () => openNote();
$('noteCancel').onclick = () => closeNote();
$('noteDel').onclick = () => { delete S.ann.notes[noteCtx.key]; saveAnn(); closeNote(true); toast('Note deleted'); };
$('noteSave').onclick = () => {
  const text = $('noteText').value.trim(), ctx = noteCtx, old = S.ann.notes[ctx.key];
  if (text) {
    let snip = old && old.snip;
    if (!ctx.lib || !snip) { const C = view.C; if (C && C.b === ctx.b && C.c === ctx.c) { const vs = []; for (let v = ctx.v; v <= ctx.to; v++) vs.push(verseText(C, v)); snip = vs.join(' ').slice(0, 240); } }
    S.ann.notes[ctx.key] = { text, ts: Date.now(), to: ctx.to, snip: snip || '' };
  } else delete S.ann.notes[ctx.key];
  saveAnn(); closeNote(true); if (text) toast('Note saved');
};
// Let the dialog's history step finish before the Library's own one is undone.
$('noteGo').onclick = () => { const { b, c, v } = noteCtx; closeNote(); setTimeout(() => { closeSheets(); goTo(b, c, v, S.pos.t, true); }, 80); };

/* ================= Sheets ================= */
const openSheets = () => [...document.querySelectorAll('.sheet:not([hidden])')];
function openSheet(id) {
  closeSheets(true); closeDrawer(true);
  clearSel();
  $(id).hidden = false; $('scrim').hidden = innerWidth < 700;
  ({ trans: renderTrans, lib: renderLib, search: () => setTimeout(() => $('q').focus(), 60), settings: fillSettings })[id]?.();
  try { if (!history.state?.sheet) history.pushState({ sheet: 1 }, ''); } catch {}
}
function closeSheets(silent) {
  const had = openSheets().length;
  openSheets().forEach(s => (s.hidden = true)); $('scrim').hidden = true;
  if (had && !silent) try { if (history.state?.sheet) history.back(); } catch {}
}
function closeTop() {
  if (!$('noteDlg').hidden) { closeNote(); return true; }
  if (drawerOpen()) { closeDrawer(); return true; }
  if (openSheets().length) { closeSheets(); return true; }
  return false;
}
addEventListener('popstate', () => {
  if (skipPop) { skipPop = false; return; }
  if (!$('wsBody').hidden && !$('orig').hidden) { backToIl(); return; }
  // Back with a note open closes just the note, leaving the Library (or page) beneath it.
  if (!$('noteDlg').hidden) { $('noteDlg').hidden = true; if (noteCtx && !noteCtx.lib) clearSel(); return; }
  closeDrawer(true); openSheets().forEach(s => (s.hidden = true)); $('scrim').hidden = true; $('noteDlg').hidden = true; });
document.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => closeSheets()));
$('scrim').onclick = () => closeSheets();
$('refBtn').onclick = () => openDrawer(true);
$('menuBtn').onclick = () => (drawerOpen() ? closeDrawer() : openDrawer());
$('transBtn').onclick = () => openSheet('trans');
$('searchBtn').onclick = () => openSheet('search');

/* ---------- Slide-out menu with the books of the Bible ---------- */
const drawer = $('drawer');
let drOpen = null, drT = 0, drVerse = null; // drT: the testament shown, 0 (Old) or 39 (New); drVerse: {b, c, n} while verses show
const drawerOpen = () => document.body.classList.contains('drawer-open');
function openDrawer(books) {
  closeSheets(true); clearSel();
  drOpen = null; drVerse = null;
  drT = (view ? view.C.b : S.pos.b) >= 39 ? 39 : 0;
  renderDrawer(); markTabs();
  void drawer.offsetHeight; // let the freshly drawn rows start from below, so they rise in with the rest
  document.body.classList.add('drawer-open'); drawer.inert = false; $('menuBtn').setAttribute('aria-expanded', 'true');
  // From the reference at the top: straight to the books, the current one in view. From the menu button: the menu first.
  if (books) drawer.querySelector('.dr-book.here')?.scrollIntoView({ block: 'center' }); else drawer.scrollTop = 0;
  try { if (!history.state?.sheet) history.pushState({ sheet: 1 }, ''); } catch {}
}
function closeDrawer(silent) {
  if (!drawerOpen()) return;
  document.body.classList.remove('drawer-open'); drawer.inert = true; $('menuBtn').setAttribute('aria-expanded', 'false');
  if (!silent) try { if (history.state?.sheet) history.back(); } catch {}
}
// The books of one testament; a tap on a book opens its chapters under it.
function renderDrawer() {
  const cur = view ? view.C : { b: S.pos.b, c: S.pos.c };
  const chapters = b => `<div class="dr-ch" role="group" aria-label="${esc(b.name)} chapters">` +
    Array.from({ length: b.chapters }, (_, i) => `<button data-b="${b.i}" data-c="${i + 1}"${b.i === cur.b && i + 1 === cur.c ? ' class="here" aria-current="true"' : ''}>${i + 1}</button>`).join('') + '</div>';
  // After a chapter is picked: its verses, with a way back to the chapters.
  const verses = ({ b, c, n }) => `<div class="dr-ch dr-vs" role="group" aria-label="${esc(BOOKS[b].name)} ${c} verses">` +
    `<button class="dr-back" data-back="1" aria-label="Back to chapters"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>Chapter ${c}<span>Verse</span></button>` +
    Array.from({ length: n }, (_, i) => `<button data-b="${b}" data-c="${c}" data-v="${i + 1}"${b === cur.b && c === cur.c && i + 1 === S.pos.v ? ' class="here" aria-current="true"' : ''}>${i + 1}</button>`).join('') + '</div>';
  $('drBooks').innerHTML = BOOKS.filter(b => drT ? b.i >= 39 : b.i < 39).map(b =>
    `<button class="dr-book${b.i === drOpen ? ' open' : ''}${b.i === cur.b ? ' here' : ''}" data-b="${b.i}" aria-expanded="${b.i === drOpen}">` +
    `<i class="cat-${b.cat}" title="${esc(CATS[b.cat].label)}"></i>${esc(b.name)}</button>` + (b.i === drOpen ? (drVerse && drVerse.b === b.i ? verses(drVerse) : chapters(b)) : '')).join('');
}
// Where a part of the menu sits in the menu's own scrolling.
const drTop = el => el.getBoundingClientRect().top - drawer.getBoundingClientRect().top + drawer.scrollTop;
function markTabs() {
  const tabs = drawer.querySelector('.dr-tabs');
  tabs.style.setProperty('--p', drT ? 1 : 0);
  tabs.querySelectorAll('[data-t]').forEach(t => { const on = +t.dataset.t === drT; t.classList.toggle('on', on); t.setAttribute('aria-selected', on); });
}
// Switching testaments fades the one list out and the other in, in the same place.
let drFade = 0;
drawer.querySelector('.dr-tabs').onclick = e => {
  const t = e.target.closest('[data-t]'); if (!t || +t.dataset.t === drT) return;
  drT = +t.dataset.t; drOpen = null; drVerse = null; markTabs();
  const list = $('drBooks'), tabs = drawer.querySelector('.dr-tabs'), job = ++drFade;
  const swap = () => {
    if (job !== drFade) return;
    renderDrawer();
    // If the list was scrolled, start the new one at its top, just under the tabs.
    const top = drTop(list) - tabs.offsetHeight;
    if (drawer.scrollTop > top) drawer.scrollTop = top;
    list.classList.remove('fade-out');
  };
  if (reduced.matches) return swap();
  list.classList.add('fade-out');
  setTimeout(swap, 160);
};
$('drBooks').onclick = async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.v) { closeDrawer(); return goTo(+t.dataset.b, +t.dataset.c, +t.dataset.v, S.pos.t, 'pulse'); }
  if (t.dataset.back) { drVerse = null; renderDrawer(); return fitOpen(true); }
  if (t.dataset.c) {
    const b = +t.dataset.b, c = +t.dataset.c;
    // The verse count comes from the translation being read, or the built-in BSB.
    let txt = peekText(S.pos.t, b, c);
    if (!txt) try { txt = await getText('bsb', b, c); } catch { closeDrawer(); return goTo(b, c); }
    const n = txt.verses.length || 1;
    if (n === 1) { closeDrawer(); return goTo(b, c); }
    drVerse = { b, c, n }; renderDrawer();
    return fitOpen(true);
  }
  const b = +t.dataset.b;
  drOpen = drOpen === b ? null : b; drVerse = null;
  renderDrawer();
  fitOpen();
};
// Keep the open book's name in view under the tabs, with as much of its chapters or verses below it as fits.
// Called after the grid changes, since picking a chapter far down a long book leaves a short verse grid above.
// now: move in the same frame as the swap. The grid can shrink from 150 chapters to a few verses, and the
// browser would otherwise show the end of the list first and then have to scroll back.
function fitOpen(now) {
  const ch = $('drBooks').querySelector('.dr-ch'); if (!ch) return;
  const head = $('drBooks').querySelector('.dr-book.open'), tabsH = drawer.querySelector('.dr-tabs').offsetHeight;
  const top = drTop(head) - tabsH - 4, bottom = drTop(ch) + ch.offsetHeight + 12 - drawer.clientHeight;
  const to = Math.min(top, Math.max(drawer.scrollTop, bottom));
  if (Math.abs(to - drawer.scrollTop) > 1) drawer.scrollTo({ top: to, behavior: now || reduced.matches ? 'instant' : 'smooth' });
}
drawer.querySelector('.dr-gear').onclick = () => openSheet('settings');
drawer.querySelector('.dr-menu').onclick = e => {
  const g = e.target.closest('[data-go]')?.dataset.go; if (!g) return;
  if (['hist', 'bm', 'notes'].includes(g)) { libTab = g; return openSheet('lib'); }
  if (g === 'orig') { closeDrawer(true); const C = view ? view.C : S.pos; return openOriginal(C.b, C.c, view ? firstVerse(view.C, view.s) : S.pos.v); }
  if (g === 'atlas') { closeDrawer(true); return openAtlas(); }
  if (g === 'backup') { openSheet('settings'); return setTimeout(() => $('dataHead').scrollIntoView({ block: 'start' }), 60); }
  openSheet(g);
};
$('appScrim').onclick = () => closeDrawer();
// Swipe the menu (or the tinted page) to the left to close it.
{
  let sx = null;
  for (const el of [drawer, $('appScrim')]) {
    el.addEventListener('pointerdown', e => { sx = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointerup', e => {
      if (sx && sx.x - e.clientX > 60 && Math.abs(e.clientY - sx.y) < 80) closeDrawer();
      sx = null;
    });
  }
}

/* ---------- Translations ---------- */
function renderTrans() {
  const cur = view ? view.C.t : S.pos.t;
  $('transBody').innerHTML = translations().map(t => {
    const need = t.key && !S.set.keys[t.key];
    return `<button class="tr${t.id === cur ? ' on' : ''}" data-t="${esc(t.id)}"><span class="ab">${esc(t.abbr)}</span>
      <div>${esc(t.name)}<small>${esc(t.note)}</small></div>
      <span class="tag${need ? ' need' : ''}">${t.id === cur ? 'Reading' : need ? 'Add key' : ''}</span></button>`;
  }).join('') + `<p class="hint">BSB, KJV and ASV are in the public domain and work offline. NIV, NLT and CSB are licensed by their publishers and load through API.Bible with a free personal key, which you add in Settings.</p>`;
}
$('transBody').onclick = e => { const b = e.target.closest('[data-t]'); if (b) setTranslation(b.dataset.t); };

/* ---------- Library ---------- */
let libTab = 'bm';
$('libTabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (!b) return; libTab = b.dataset.tab; renderLib(); };
function renderLib() {
  $('libTabs').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === libTab));
  if (libTab === 'hist') {
    $('libBody').innerHTML = S.hist.length ? `<div class="list">${S.hist.map(h => `<button class="item" data-b="${h.b}" data-c="${h.c}" data-v="1">
      <span class="dot cat-${BOOKS[h.b].cat}" style="background:var(--c)"></span><span><b>${esc(BOOKS[h.b].name)} ${h.c}</b></span><span></span></button>`).join('')}</div>`
      : '<div class="empty">Chapters you open will be listed here.</div>';
    libRows = S.hist.map(h => ({ Reference: `${BOOKS[h.b].name} ${h.c}` }));
    return;
  }
  const src = S.ann[libTab];
  const rows = Object.entries(src).map(([k, o]) => { const [b, c, v] = k.split('.').map(Number); return { k, b, c, v, o }; })
    .sort((x, y) => libTab === 'hl' ? (x.b - y.b || x.c - y.c || x.v - y.v) : y.o.ts - x.o.ts);
  const fmt = ts => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const label = r => r.o.to && r.o.to > r.v ? `${BOOKS[r.b].name} ${r.c}:${r.v}–${r.o.to}` : `${BOOKS[r.b].name} ${r.c}:${r.v}`;
  const empty = { bm: 'No bookmarks yet. Tap a verse, then Bookmark.', notes: 'No notes yet. Tap a verse, then Note.', hl: 'No highlights yet. Tap a verse and pick a colour.' }[libTab];
  $('libBody').innerHTML = rows.length ? `<div class="list">${rows.map(r => `
    <button class="item" data-b="${r.b}" data-c="${r.c}" data-v="${r.v}">
      <span class="dot" style="${libTab === 'hl' ? `background:var(--hl-${esc(r.o.c)})` : ''}"></span>
      <span><b>${esc(label(r))}</b>${libTab === 'notes' ? `<p class="note">${esc(r.o.text)}</p>` : ''}<p>${esc(r.o.snip || '')}</p></span>
      <time>${fmt(r.o.ts)}</time></button>`).join('')}</div>` : `<div class="empty">${empty}</div>`;
  // export for the viewer's Markdown export
  libRows = rows.map(r => ({ Reference: label(r), Note: r.o.text || '', Text: r.o.snip || '', Colour: r.o.c || '' }));
}
let libRows = [];
addEventListener('claude:export', e => { try { e.detail.setRows('#libBody', libRows); } catch {} });
$('libBody').onclick = e => {
  const b = e.target.closest('[data-b]'); if (!b) return;
  if (libTab === 'notes') return openNote(`${b.dataset.b}.${b.dataset.c}.${b.dataset.v}`);
  closeSheets(); goTo(+b.dataset.b, +b.dataset.c, +b.dataset.v, S.pos.t, libTab !== 'hist'); };

/* ---------- Search ---------- */
function findBook(s) {
  const n = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!n) return null;
  return BOOKS.find(b => b.name.toLowerCase().replace(/[^a-z0-9]/g, '') === n) ||
    BOOKS.find(b => b.abbr.toLowerCase().replace(/[^a-z0-9]/g, '') === n) ||
    BOOKS.find(b => b.name.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(n));
}
function parseRef(q) {
  const m = q.trim().match(/^([1-3]?\s*[a-z][a-z .]*?)\s*(\d+)(?:\s*[:. ]\s*(\d+))?$/i);
  if (!m) return null;
  const bk = findBook(m[1]); if (!bk) return null;
  const c = +m[2]; if (c < 1 || c > bk.chapters) return null;
  return { b: bk.i, c, v: m[3] ? +m[3] : 1, label: `${bk.name} ${c}${m[3] ? ':' + m[3] : ''}` };
}
let searchTimer;
$('searchForm').onsubmit = e => { e.preventDefault(); runSearch(); };
$('q').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 250); };
$('scope').onchange = runSearch;
async function runSearch() {
  const q = $('q').value.trim(), body = $('searchBody');
  if (q.length < 2) { body.innerHTML = ''; return; }
  const ref = parseRef(q);
  let tr = trInfo(S.pos.t); if (!tr.local) tr = trInfo('bsb');
  body.innerHTML = `<p class="hint">Searching ${esc(tr.abbr)}…</p>`;
  const data = await loadLocal(tr);
  if ($('q').value.trim() !== q) return;
  const phrase = q.match(/^"(.+)"$/);
  const terms = phrase ? [phrase[1].toLowerCase()] : q.toLowerCase().split(/\s+/).filter(Boolean);
  const scope = $('scope').value, from = scope === 'nt' ? 39 : scope === 'book' ? S.pos.b : 0, to = scope === 'ot' ? 39 : scope === 'book' ? S.pos.b + 1 : 66;
  const hits = []; let total = 0;
  for (let b = from; b < to; b++) data[b].forEach((ch, ci) => ch.forEach((tx, vi) => {
    const low = tx.toLowerCase();
    if (terms.every(t => low.includes(t))) { total++; if (hits.length < 300) hits.push([b, ci + 1, vi + 1, tx]); }
  }));
  const re = new RegExp('(' + terms.map(t => esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  body.innerHTML = (ref ? `<div class="list"><button class="item" data-b="${ref.b}" data-c="${ref.c}" data-v="${ref.v}"><span class="dot"></span><span><b>Go to ${esc(ref.label)}</b></span><span></span></button></div>` : '') +
    `<p class="count">${total.toLocaleString()} verse${total === 1 ? '' : 's'} in ${esc(tr.abbr)}${total > hits.length ? ` · showing first ${hits.length}` : ''}</p>` +
    `<div class="list">${hits.map(([b, c, v, tx]) => `<button class="item" data-b="${b}" data-c="${c}" data-v="${v}"><span class="dot" style="background:var(--line)"></span>
      <span><b>${esc(BOOKS[b].name)} ${c}:${v}</b><p>${esc(tx).replace(re, '<mark>$1</mark>')}</p></span><span></span></button>`).join('')}</div>`;
}
$('searchBody').onclick = e => { const b = e.target.closest('[data-b]'); if (!b) return; closeSheets(); goTo(+b.dataset.b, +b.dataset.c, +b.dataset.v, S.pos.t, true); };

/* ---------- Settings ---------- */
// Reading typefaces. g = Google Fonts family spec; Linguistics Pro ships with the app (fonts/).
const FONTS = [
  { id: 'serif', name: 'Literata', serif: 1 },
  { id: 'linguistics', name: 'Linguistics Pro', serif: 1 },
  { id: 'lora', name: 'Lora', serif: 1, g: 'Lora:ital,wght@0,400;0,700;1,400' },
  { id: 'domine', name: 'Domine', serif: 1, g: 'Domine:wght@400;700' },
  { id: 'noto-serif', name: 'Noto Serif', serif: 1, g: 'Noto+Serif:ital,wght@0,400;0,700;1,400' },
  { id: 'bitter', name: 'Bitter', serif: 1, g: 'Bitter:ital,wght@0,400;0,700;1,400' },
  { id: 'roboto-slab', name: 'Roboto Slab', serif: 1, g: 'Roboto+Slab:wght@400;700' },
  { id: 'sans', name: 'Figtree' },
  { id: 'roboto', name: 'Roboto', g: 'Roboto:ital,wght@0,400;0,700;1,400' },
  { id: 'montserrat', name: 'Montserrat', g: 'Montserrat:ital,wght@0,400;0,700;1,400' },
  { id: 'nanum-gothic', name: 'Nanum Gothic', g: 'Nanum+Gothic:wght@400;700' },
];
const fontOf = id => FONTS.find(f => f.id === id) || FONTS[0];
const fontStack = f => `"${f.name}",${f.serif ? 'Georgia,"Times New Roman",serif' : 'system-ui,Roboto,sans-serif'}`;
let fontGen = 0;
function ensureFont(f) {
  if (f.g && !document.querySelector(`link[data-font="${f.id}"]`)) {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.dataset.font = f.id; l.href = `https://fonts.googleapis.com/css2?family=${f.g}&display=swap`;
    document.head.append(l);
  }
  if (!document.fonts) return Promise.resolve();
  return Promise.all([400, 700].map(w => document.fonts.load(`${w} 20px "${f.name}"`))).catch(() => {});
}
function applyLook() {
  const r = document.documentElement, f = fontOf(S.set.font);
  if (S.set.theme === 'auto') r.removeAttribute('data-reader'); else r.dataset.reader = S.set.theme;
  if (S.set.menus === 'auto') r.removeAttribute('data-menus'); else r.dataset.menus = S.set.menus;
  document.body.classList.toggle('dr-theme', S.set.drawer === 'theme');
  syncMenuMode();
  r.style.setProperty('--text', fontStack(f));
  r.style.setProperty('--size', S.set.size + 'px');
  r.style.setProperty('--lead', S.set.lead);
  // Pages are measured in the chosen font, so lay them out again once it has arrived.
  return ensureFont(f).then(() => { if (S.set.font === f.id) { fontGen++; relayoutSoon(); } });
}
function renderFonts() {
  FONTS.forEach(ensureFont);
  $('sFont').innerHTML = FONTS.map(f => `<button role="radio" aria-checked="${f.id === fontOf(S.set.font).id}" data-f="${f.id}" style="font-family:${esc(fontStack(f))}">
    <span class="fn">${esc(f.name)}</span><span class="fs">In the beginning was the Word</span></button>`).join('');
}
$('sFont').onclick = e => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  S.set.font = b.dataset.f; saveSet(); applyLook(); relayoutSoon();
  $('sFont').querySelectorAll('[data-f]').forEach(x => x.setAttribute('aria-checked', x === b));
};
// Menus (Settings, Library, Search, Translation, notes) can be light or dark whatever the pages are.
const phoneDark = matchMedia('(prefers-color-scheme: dark)');
const menusDark = () => S.set.menus !== 'auto' ? S.set.menus === 'dark'
  : S.set.theme === 'auto' ? phoneDark.matches : S.set.theme === 'dark';
function syncMenuMode() {
  const d = menusDark(), b = $('menuMode');
  b.classList.toggle('dark', d); b.setAttribute('aria-label', d ? 'Menus in light mode' : 'Menus in dark mode');
  if ($('sMenus')) $('sMenus').value = S.set.menus;
}
phoneDark.addEventListener('change', syncMenuMode);
$('menuMode').onclick = () => { S.set.menus = menusDark() ? 'light' : 'dark'; saveSet(); applyLook(); };
function fillSettings() {
  $('sTheme').value = S.set.theme; $('sMenus').value = S.set.menus; $('sDrawer').value = S.set.drawer; $('sSize').value = S.set.size; $('sLead').value = S.set.lead;
  renderFonts(); $('sFlow').value = S.set.flow; $('sLayout').value = S.set.layout; $('sTurn').value = S.set.turn;
  $('sPager').checked = S.set.pager; $('sRed').checked = S.set.red; $('sImm').checked = S.set.immersive;
  $('kNlt').value = S.set.keys.nlt; $('kAb').value = S.set.keys.ab;
  renderAb();
}
const bindSet = (id, k, num) => $(id).addEventListener('input', () => {
  S.set[k] = num ? +$(id).value : $(id).value; saveSet(); applyLook(); relayoutSoon();
});
bindSet('sTheme', 'theme'); bindSet('sMenus', 'menus'); bindSet('sDrawer', 'drawer'); bindSet('sSize', 'size', 1); bindSet('sLead', 'lead', 1);
bindSet('sFlow', 'flow'); bindSet('sLayout', 'layout'); bindSet('sTurn', 'turn');
$('sRed').addEventListener('change', () => { S.set.red = $('sRed').checked; saveSet(); relayoutSoon(); });
for (const [id, k] of [['sPager', 'pager'], ['sImm', 'immersive']])
  $(id).addEventListener('change', () => { S.set[k] = $(id).checked; saveSet(); applyChrome(); if (k === 'immersive' && S.set.immersive) enterFullscreen(true); });
// Which bars are on screen. The stage is resized by the layout, and the ResizeObserver repaginates it.
function applyChrome() {
  const cl = document.body.classList;
  cl.toggle('no-pager', !S.set.pager);
  cl.toggle('immersive', !!S.set.immersive);
  if (!S.set.immersive) showTopBar(false);
  if (L) relayoutSoon(); // not on first load: the opening layout reads these settings itself
}
// The status bar stays hidden in the installed app. When it was installed in full-screen mode
// (the manifest's display: fullscreen) the phone itself keeps the bars away, so the page never asks:
// each request makes Chrome show its "drag from top to exit full screen" notice. Installed in the
// older standalone mode, or in a browser tab with immersive mode on, the page asks once per launch,
// on the first tap, since browsers allow that only in answer to a tap.
const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)');
const fullscreenApp = matchMedia('(display-mode: fullscreen)');
let fsAsked = false;
function enterFullscreen(force) {
  const d = document.documentElement;
  if (fullscreenApp.matches || document.fullscreenElement || !d.requestFullscreen) return;
  if (!(installed.matches || S.set.immersive) || (fsAsked && force !== true)) return;
  fsAsked = true;
  d.requestFullscreen({ navigationUI: 'hide' }).catch(() => { fsAsked = false; });
}
addEventListener('pointerdown', enterFullscreen, true);
function showTopBar(on) {
  document.body.classList.toggle('bars-up', on);
  const b = $('immBtn'); b.setAttribute('aria-expanded', on); b.setAttribute('aria-label', on ? 'Hide top bar' : 'Show top bar');
}
$('immBtn').onclick = () => showTopBar(!document.body.classList.contains('bars-up'));
applyChrome();
for (const [id, k] of [['kNlt', 'nlt'], ['kAb', 'ab']])
  $(id).addEventListener('change', () => { S.set.keys[k] = $(id).value.trim(); saveSet(); onlineCache.clear(); chapCache.clear(); toast('Key saved on this device'); });
let abFound = [];
function renderAb() {
  const mine = new Set(S.set.abBibles.map(b => b.id));
  const list = abFound.length ? abFound : S.set.abBibles;
  $('abResults').innerHTML = list.map(b => `<button class="tr${mine.has(b.id) ? ' on' : ''}" data-ab="${esc(b.id)}">
    <span class="ab">${esc(b.abbr)}</span><div>${esc(b.name)}</div><span class="tag">${mine.has(b.id) ? 'Added' : 'Add'}</span></button>`).join('');
}
$('abList').onclick = async () => {
  const key = $('kAb').value.trim(); if (!key) return toast('Paste your API.Bible key first');
  S.set.keys.ab = key; saveSet();
  $('abResults').innerHTML = '<p class="hint">Asking API.Bible…</p>';
  try {
    const j = await abFetch('/bibles?language=eng', key);
    abFound = j.data.map(b => ({ id: b.id, abbr: b.abbreviationLocal || b.abbreviation, name: b.nameLocal || b.name }))
      .sort((a, b) => a.abbr.localeCompare(b.abbr));
    renderAb();
    if (!abFound.length) $('abResults').innerHTML = '<p class="hint">Your key has no English translations yet.</p>';
  } catch (e) {
    $('abResults').innerHTML = `<p class="hint">${esc(e instanceof TypeError ? 'Could not reach API.Bible. This works in the installed app, not inside a Claude preview.' : e.message)}</p>`;
  }
};
$('abResults').onclick = e => {
  const b = e.target.closest('[data-ab]'); if (!b) return;
  const id = b.dataset.ab, i = S.set.abBibles.findIndex(x => x.id === id);
  if (i >= 0) S.set.abBibles.splice(i, 1); else S.set.abBibles.push((abFound.length ? abFound : S.set.abBibles).find(x => x.id === id));
  saveSet(); renderAb();
};
$('exportBtn').onclick = async () => {
  try { await navigator.clipboard.writeText(JSON.stringify({ app: 'folio-bible', v: 1, ann: S.ann })); toast('Backup copied. Paste it somewhere safe.'); }
  catch { toast('Copy was blocked on this screen'); }
};
$('importBtn').onclick = () => {
  const ta = $('importText');
  if (ta.hidden) { ta.hidden = false; ta.focus(); return; }
  try {
    const j = JSON.parse(ta.value); const a = j.ann || j;
    // A backup can list entries to take out first, e.g. an older import it supersedes.
    let removed = 0;
    for (const k of ['hl', 'notes', 'bm']) for (const key of (j.remove && j.remove[k]) || []) if (S.ann[k][key]) { delete S.ann[k][key]; removed++; }
    for (const k of ['hl', 'notes', 'bm']) Object.assign(S.ann[k], a[k] || {});
    saveAnn(); ta.value = ''; ta.hidden = true; refreshChapter();
    toast(removed ? `Backup restored, ${removed} older entr${removed === 1 ? 'y' : 'ies'} replaced` : 'Backup restored');
  } catch { toast('That backup could not be read'); }
};
$('aboutText').textContent = 'Charis. BSB text: Berean Standard Bible, public domain. KJV and ASV: public domain. Hebrew and Greek interlinear and lexicons: STEPBible.org, Tyndale House Cambridge, CC BY 4.0.';

/* ================= Hebrew and Greek: interlinear and word study ================= */
// Words, glosses, grammar and lexicons: STEPBible.org (Tyndale House, Cambridge), CC BY 4.0. Built by tools/build-original.py.
const STEP = ('Gen Exo Lev Num Deu Jos Jdg Rut 1Sa 2Sa 1Ki 2Ki 1Ch 2Ch Ezr Neh Est Job Psa Pro Ecc Sng Isa Jer ' +
  'Lam Ezk Dan Hos Jol Amo Oba Jon Mic Nam Hab Zep Hag Zec Mal Mat Mrk Luk Jhn Act Rom 1Co 2Co Gal Eph ' +
  'Php Col 1Th 2Th 1Ti 2Ti Tit Phm Heb Jas 1Pe 2Pe 1Jn 2Jn 3Jn Jud Rev').split(' ');
const ilBooks = new Map(), lexFiles = new Map();
const fetchJson = url => fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
const ilBook = b => { if (!ilBooks.has(b)) ilBooks.set(b, fetchJson(`data/il/${b}.json`).catch(e => { ilBooks.delete(b); throw e; })); return ilBooks.get(b); };
const eStrong = d => (d.match(/^[HG]\d{4}/) || [d])[0];
async function lexEntry(d) {
  const e = eStrong(d), f = e.slice(0, 3);
  if (!lexFiles.has(f)) lexFiles.set(f, fetchJson(`data/lex/${f}.json`).catch(err => { lexFiles.delete(f); throw err; }));
  return (await lexFiles.get(f))[e];
}
let hebFont = false;
function loadHebrewFont() {
  if (hebFont) return; hebFont = true;
  const l = document.createElement('link'); l.rel = 'stylesheet';
  l.href = 'https://fonts.googleapis.com/css2?family=Noto+Serif+Hebrew:wght@400;600&display=swap';
  document.head.appendChild(l);
}

/* Grammar codes in plain words */
const GK = {
  pos: { N: 'Noun', V: 'Verb', A: 'Adjective', T: 'Article', P: 'Personal pronoun', R: 'Relative pronoun', C: 'Reciprocal pronoun',
    D: 'Demonstrative pronoun', K: 'Correlative pronoun', I: 'Interrogative pronoun', X: 'Indefinite pronoun', Q: 'Correlative pronoun',
    F: 'Reflexive pronoun', S: 'Possessive pronoun', ADV: 'Adverb', CONJ: 'Conjunction', COND: 'Conditional', PREP: 'Preposition',
    PRT: 'Particle', INJ: 'Interjection', HEB: 'Hebrew word', ARAM: 'Aramaic word' },
  cas: { N: 'nominative', G: 'genitive', D: 'dative', A: 'accusative', V: 'vocative' },
  num: { S: 'singular', P: 'plural' }, gen: { M: 'masculine', F: 'feminine', N: 'neuter' },
  tense: { P: 'present', I: 'imperfect', F: 'future', A: 'aorist', R: 'perfect', L: 'pluperfect' },
  voice: { A: 'active', M: 'middle', P: 'passive', E: 'middle or passive', D: 'middle', O: 'passive', N: 'middle or passive' },
  mood: { I: 'indicative', S: 'subjunctive', O: 'optative', M: 'imperative', N: 'infinitive', P: 'participle' },
};
function greekMorph(m) {
  const [pos, ...rest] = m.split('-'), out = [GK.pos[pos] || pos];
  const cng = s => [GK.cas[s[0]], GK.num[s[1]], GK.gen[s[2]]].filter(Boolean);
  if (pos === 'V' && rest[0]) {
    const t = rest[0].replace(/^2/, ''), tvm = [GK.tense[t[0]], GK.voice[t[1]], GK.mood[t[2]]].filter(Boolean);
    out.push(...tvm);
    const pn = rest[1];
    if (pn && /^\d/.test(pn)) out.push(`${pn[0]}${['', 'st', 'nd', 'rd'][pn[0]]} person`, GK.num[pn[1]]);
    else if (pn) out.push(...cng(pn));
  } else if (rest.length) {
    for (const r of rest) {
      if (/^[123][NGDAV][SP]$/.test(r)) out.push(`${r[0]}${['', 'st', 'nd', 'rd'][r[0]]} person`, ...cng(r.slice(1)));
      else if (/^[NGDAV][SP][MFN]?$/.test(r)) out.push(...cng(r));
      else if (r === 'PRI') out.push('proper name');
      else if (r === 'NUI') out.push('number');
      else if (r === 'C') out.push('comparative'); else if (r === 'S') out.push('superlative');
      else if (r === 'N' && pos === 'PRT') out.push('negative'); else if (r === 'I' && pos === 'PRT') out.push('interrogative');
    }
  }
  return out.filter(Boolean).join(', ');
}
const HB = {
  pos: { A: 'Adjective', C: 'Conjunction', D: 'Adverb', N: 'Noun', P: 'Pronoun', R: 'Preposition', S: 'Suffix', T: 'Particle', V: 'Verb' },
  stemH: { q: 'Qal', N: 'Niphal', p: 'Piel', P: 'Pual', h: 'Hiphil', H: 'Hophal', t: 'Hithpael', o: 'Polel', O: 'Polal', r: 'Hithpolel',
    m: 'Poel', M: 'Poal', k: 'Palel', K: 'Pulal', Q: 'Qal passive', l: 'Pilpel', L: 'Polpal', f: 'Hithpalpel', D: 'Nithpael',
    j: 'Pealal', i: 'Pilel', u: 'Hothpaal', c: 'Tiphil', v: 'Hishtaphel', w: 'Nithpalel', y: 'Nithpoel', z: 'Hithpoel' },
  stemA: { q: 'Peal', Q: 'Peil', u: 'Hithpeel', p: 'Pael', P: 'Ithpaal', M: 'Hithpaal', a: 'Aphel', h: 'Haphel', s: 'Saphel',
    e: 'Shaphel', H: 'Hophal', i: 'Ithpeel', t: 'Hishtaphel', v: 'Ishtaphel', w: 'Hithaphel', o: 'Polel', z: 'Ithpoel',
    r: 'Hithpolel', f: 'Hithpalpel', b: 'Hephal', c: 'Tiphel', m: 'Poel', l: 'Palpel', L: 'Ithpalpel', O: 'Ithpolel', G: 'Ittaphal' },
  vtype: { p: 'perfect', q: 'sequential perfect', i: 'imperfect', w: 'sequential imperfect', h: 'cohortative', j: 'jussive',
    v: 'imperative', r: 'active participle', s: 'passive participle', a: 'infinitive absolute', c: 'infinitive construct' },
  gen: { m: 'masculine', f: 'feminine', b: 'masculine or feminine', c: 'common' }, num: { s: 'singular', p: 'plural', d: 'dual' },
  state: { a: 'absolute', c: 'construct', d: 'determined' },
  ntype: { c: '', g: 'gentilic', p: 'proper name' },
  ttype: { a: 'affirmation', d: 'definite article', e: 'exhortation', i: 'interrogative', j: 'interjection', m: 'demonstrative',
    n: 'negative', o: 'direct object marker', r: 'relative' },
  ptype: { d: 'demonstrative', f: 'indefinite', i: 'interrogative', p: 'personal', r: 'relative' },
  atype: { a: '', c: 'cardinal number', g: 'gentilic', o: 'ordinal number' },
};
function hebrewMorph(m) {
  const lang = m[0] === 'A' ? 'Aramaic' : 'Hebrew', c = m.slice(1), p = c[0], out = [HB.pos[p] || p];
  const pgn = s => { const r = []; let i = 0;
    if (/[123]/.test(s[i])) { r.push(`${s[i]}${['', 'st', 'nd', 'rd'][s[i]]} person`); i++; }
    if (HB.gen[s[i]]) r.push(HB.gen[s[i++]]); if (HB.num[s[i]]) r.push(HB.num[s[i++]]); if (HB.state[s[i]]) r.push(HB.state[s[i++]]);
    return r; };
  if (p === 'V') out.push((m[0] === 'A' ? HB.stemA : HB.stemH)[c[1]] || '', HB.vtype[c[2]] || '', ...pgn(c.slice(3)));
  else if (p === 'N') out.push(HB.ntype[c[1]] || '', ...pgn(c.slice(2)));
  else if (p === 'A') out.push(HB.atype[c[1]] || '', ...pgn(c.slice(2)));
  else if (p === 'P') out.push(HB.ptype[c[1]] || '', ...pgn(c.slice(2)));
  else if (p === 'T') out.push(HB.ttype[c[1]] || '');
  else if (p === 'R' && c[1] === 'd') out.push('with the article');
  else if (p === 'C') out.push(c[1] === 's' ? 'sequential' : '');
  return out.filter(Boolean).join(', ') + (lang === 'Aramaic' ? ' (Aramaic)' : '');
}
const morphText = (m, greek) => !m ? '' : greek ? greekMorph(m) : hebrewMorph(m);
function posText(p) {
  if (!p) return '';
  const [lang, code = ''] = p.split(':'), parts = code.split(/[-\s/]+/);
  const base = { N: 'Noun', V: 'Verb', A: 'Adjective', ADV: 'Adverb', Adv: 'Adverb', CONJ: 'Conjunction', Conj: 'Conjunction', PREP: 'Preposition',
    Prep: 'Preposition', PRT: 'Particle', INJ: 'Interjection', Intj: 'Interjection', DemP: 'Demonstrative pronoun', Intg: 'Interrogative',
    Neg: 'Negative particle', P: 'Pronoun', T: 'Article', R: 'Relative pronoun', I: 'Interrogative pronoun', X: 'Indefinite pronoun', F: 'Reflexive pronoun', S: 'Possessive pronoun', C: 'Reciprocal pronoun', K: 'Correlative pronoun', D: 'Demonstrative', COND: 'Conditional' }[parts[0]] || parts[0];
  const g = { M: 'masculine', F: 'feminine', N: 'neuter' }[parts[1]] || '';
  const kind = code.includes('-P') && lang === 'N' ? (code.endsWith('L') || code.includes('-L') ? 'place' : 'person') : '';
  const name = lang === 'N' ? (code.includes('L') ? 'Name of a place' : code.includes('T') ? 'Name of a people' : 'Name of a person') : '';
  return name || [base, g].filter(Boolean).join(', ') + (lang === 'A' ? ' (Aramaic)' : '') || kind;
}

/* The sheet: the chapter word by word, then a word's study */
let og = null;   // {b, c, v} of the chapter shown
const ilOpts = Object.assign({ tr: true, sn: false, en: true }, store.get('ilOpts', {}));
async function openOriginal(b, c, v) {
  openSheet('orig'); loadHebrewFont();
  showIl(); await renderIl(b, c, v);
}
function showIl() { $('ogBody').hidden = false; $('wsBody').hidden = true; $('ogBack').hidden = true; $('ogPrev').hidden = $('ogNext').hidden = false; if (og) $('ogTitle').textContent = ilTitle(); }
const ilTitle = () => `${BOOKS[og.b].name} ${og.c} · ${og.b < 39 ? 'Hebrew' : 'Greek'}`;
async function renderIl(b, c, v = 1) {
  og = { b, c, v }; $('ogTitle').textContent = ilTitle();
  const body = $('ogBody'), greek = b >= 39;
  body.innerHTML = '<p class="hint">Opening…</p>';
  let book, en = null;
  try { [book, en] = await Promise.all([ilBook(b), ilOpts.en ? getText('bsb', b, c).catch(() => null) : null]); }
  catch { body.innerHTML = '<p class="empty">The Hebrew and Greek text could not be loaded. It needs a connection the first time each book is opened.</p>'; return; }
  if (og.b !== b || og.c !== c) return;
  const verses = book[c - 1] || [];
  const opt = k => `<button class="chip${ilOpts[k] ? ' on' : ''}" data-opt="${k}" aria-pressed="${!!ilOpts[k]}">${{ tr: 'Pronunciation', sn: "Strong's numbers", en: 'English (BSB)' }[k]}</button>`;
  body.innerHTML = `<div class="il-opts">${opt('tr')}${opt('sn')}${opt('en')}</div>` +
    verses.map((ws, i) => `<div class="ilv" data-v="${i + 1}"><div class="ilv-head"><span class="ilv-n">${i + 1}</span>` +
      (en && en.verses[i] ? `<p class="ilv-en">${esc(en.verses[i])}</p>` : '') + '</div>' +
      `<div class="ilw-row${greek ? ' gk' : ' hb'}" dir="${greek ? 'ltr' : 'rtl'}">` +
      ws.map((w, j) => `<button class="ilw" data-w="${i}.${j}"${w[3] ? '' : ' disabled'}><span class="il-o" lang="${greek ? 'grc' : 'he'}">${esc(w[0])}</span>` +
        (ilOpts.tr ? `<span class="il-t" dir="ltr">${esc(w[1])}</span>` : '') + `<span class="il-g" dir="ltr">${esc(w[2])}</span>` +
        (ilOpts.sn && w[3] ? `<span class="il-s" dir="ltr">${esc(eStrong(w[3]))}</span>` : '') + '</button>').join('') + '</div></div>').join('') +
    '<p class="il-credit">Hebrew and Greek words, glosses and grammar: STEPBible.org, Tyndale House Cambridge (CC BY 4.0).</p>';
  const at = body.querySelector(`.ilv[data-v="${v}"]`);
  body.scrollTop = 0;
  if (at && v > 1) requestAnimationFrame(() => { at.scrollIntoView({ block: 'start' }); at.classList.add('flash'); });
}
$('ogBody').onclick = async e => {
  const o = e.target.closest('[data-opt]');
  if (o) { ilOpts[o.dataset.opt] = !ilOpts[o.dataset.opt]; store.set('ilOpts', ilOpts); const top = firstShownVerse(); return renderIl(og.b, og.c, top); }
  const w = e.target.closest('.ilw'); if (!w) return;
  const [i, j] = w.dataset.w.split('.').map(Number), word = (await ilBook(og.b))[og.c - 1][i][j];
  openStudy(word, og.b, og.c, i + 1);
};
function firstShownVerse() {
  const body = $('ogBody'), top = body.getBoundingClientRect().top;
  for (const el of body.querySelectorAll('.ilv')) if (el.getBoundingClientRect().bottom > top + 40) return +el.dataset.v;
  return 1;
}
$('ogPrev').onclick = () => { const n = neighbour(og.b, og.c, -1); if (n) renderIl(n[0], n[1]); };
$('ogNext').onclick = () => { const n = neighbour(og.b, og.c, 1); if (n) renderIl(n[0], n[1]); };

let wsList = null;   // the verses of the word being studied, and how many are shown
async function openStudy(word, b, c, v) {
  const greek = b >= 39, d = word[3], body = $('wsBody');
  og.scroll = $('ogBody').scrollTop;
  $('ogBody').hidden = true; body.hidden = false; $('ogBack').hidden = false; $('ogPrev').hidden = $('ogNext').hidden = true;
  $('ogTitle').textContent = 'Word study';
  try { if (!history.state?.ws) history.pushState({ sheet: 1, ws: 1 }, ''); } catch {}
  body.innerHTML = '<p class="hint">Opening…</p>'; body.scrollTop = 0;
  let ent;
  try { ent = await lexEntry(d); } catch { body.innerHTML = '<p class="empty">The word study could not be loaded. It needs a connection the first time.</p>'; return; }
  ent = ent || { l: word[0], t: word[1], g: word[2], p: '', d: '', s: [], n: 0, r: '', e: [] };
  const lang = greek ? 'grc' : 'he', sense = ent.s.find(s => s[0] === d);
  const books = new Map();
  const refs = ent.r ? ent.r.split(' ').map(r => r.split('.').map(Number)) : [];
  for (const [rb] of refs) books.set(rb, (books.get(rb) || 0) + 1);
  wsList = { refs, shown: 0, lang };
  body.innerHTML = `<div class="ws-head"><div class="ws-lemma" lang="${lang}" dir="${greek ? 'ltr' : 'rtl'}">${esc(ent.l || word[0])}</div>
      <div class="ws-sub">${esc(ent.t)}${ent.t ? ' · ' : ''}${esc(eStrong(d))}${ent.p ? ' · ' + esc(posText(ent.p)) : ''}</div>
      <div class="ws-gloss">${esc(sense ? sense[1] : ent.g)}</div></div>
    <div class="ws-here"><div class="ws-k">In ${esc(BOOKS[b].name)} ${c}:${v}</div>
      <div><span class="ws-form" lang="${lang}">${esc(word[0])}</span> <span class="ws-tr">${esc(word[1])}</span> · “${esc(word[2])}”</div>
      ${word[4] ? `<div class="ws-morph">${esc(morphText(word[4], greek))}</div>` : ''}</div>
    ${ent.e.length ? `<h3>Translated as</h3><div class="ws-chips">${ent.e.map(([w, n]) => `<span class="chip">${esc(w)} <b>${n.toLocaleString()}</b></span>`).join('')}</div>` : ''}
    ${ent.d ? `<h3>Meaning</h3><div class="ws-def clamp">${ent.d}</div><button class="quiet ws-more">Show more</button>` : ''}
    ${ent.s.length ? `<h3>Senses</h3><ul class="ws-senses">${ent.s.map(s => `<li${s[0] === d ? ' class="here"' : ''}>${esc(s[1])}</li>`).join('')}</ul>` : ''}
    <h3>${ent.n.toLocaleString()} verse${ent.n === 1 ? '' : 's'}</h3>
    ${books.size > 1 ? `<div class="ws-chips ws-books">${[...books].map(([bb, n]) => `<button class="chip" data-book="${bb}">${esc(BOOKS[bb].name)} <b>${n}</b></button>`).join('')}</div>` : ''}
    <div class="list" id="wsVerses"></div><button class="pill ws-load" hidden>Show more verses</button>
    <p class="il-credit">Lexicon: STEPBible.org brief lexicons (CC BY 4.0), from Abbott-Smith for Greek and BDB for Hebrew.</p>`;
  const def = body.querySelector('.ws-def');
  if (def && def.scrollHeight <= def.clientHeight + 4) { def.classList.remove('clamp'); body.querySelector('.ws-more').remove(); }
  moreVerses();
}
async function moreVerses(from) {
  const list = $('wsVerses'), L0 = wsList; if (!list) return;
  if (from !== undefined) { list.innerHTML = ''; L0.shown = from; }
  const slice = L0.refs.slice(L0.shown, L0.shown + 40); L0.shown += slice.length;
  const rows = await Promise.all(slice.map(async ([b, c, v]) => {
    const t = await getText('bsb', b, c).catch(() => null);
    return `<button class="item" data-b="${b}" data-c="${c}" data-v="${v}"><span class="dot"></span>
      <span><b>${esc(BOOKS[b].name)} ${c}:${v}</b><p>${esc(t?.verses[v - 1] || '')}</p></span><span></span></button>`;
  }));
  if (wsList !== L0) return;
  list.insertAdjacentHTML('beforeend', rows.join(''));
  $('wsBody').querySelector('.ws-load').hidden = L0.shown >= L0.refs.length;
}
$('wsBody').onclick = e => {
  const t = e.target;
  if (t.closest('.ws-more')) { const d = $('wsBody').querySelector('.ws-def'); d.classList.toggle('clamp'); t.closest('.ws-more').textContent = d.classList.contains('clamp') ? 'Show more' : 'Show less'; return; }
  if (t.closest('.ws-load')) return moreVerses();
  const bk = t.closest('[data-book]');
  if (bk) { const i = wsList.refs.findIndex(r => r[0] === +bk.dataset.book); moreVerses(i); return $('wsVerses').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  const r = t.closest('a[data-r]');
  if (r) {
    const m = r.dataset.r.match(/^([1-3]?[A-Z][a-z]{1,2})\.(\d+)(?:\.(\d+))?/);
    const b = m ? STEP.indexOf(m[1]) : -1;
    if (b >= 0) { closeSheets(); goTo(b, +m[2], +(m[3] || 1), S.pos.t, true); }
    return;
  }
  const it = t.closest('.item[data-b]');
  if (it) { closeSheets(); goTo(+it.dataset.b, +it.dataset.c, +it.dataset.v, S.pos.t, true); }
};
function backToIl() { showIl(); requestAnimationFrame(() => ($('ogBody').scrollTop = og.scroll || 0)); }
$('ogBack').onclick = () => { if (history.state?.ws) history.back(); else backToIl(); };
$('vbMap').onclick = () => { const vs = selList(); clearSel(); openAtlas(vs); };
$('vbOrig').onclick = () => { const C = view.C, v = selList()[0]; openOriginal(C.b, C.c, v); };

/* ================= Atlas: a 3D map of the places, journeys and eras of the Bible =================
   Places: OpenBible.info Bible Geocoding Data (CC BY 4.0). Elevation: Mapzen Terrain Tiles. Water: Natural Earth.
   The terrain is drawn with WebGL2 from two height maps (the whole region, and the Holy Land in detail);
   names, routes and markers are drawn on a 2D canvas laid over it. World units: x = (lon − 35.3)·K, z = 31.8 − lat,
   y = metres · EX / 111 km. Everything is drawn only when something changes. */
const AT = { data: null, ter: null, loading: null, byChap: null, byVerse: null, focus: [], sel: -1, all: false, q: '', tab: 'places',
  journey: null, era: null, ref: null, cam: { x: 0, z: 0, d: 4, pitch: 0.96, bear: 0 }, w: 0, h: 0, gl: null, col: null, dirty: false, hits: [] };
const K = 0.85, LON0 = 35.3, LAT0 = 31.8, EX = 7, FOV = 0.7;
const SURE = ['Agreed by scholars', 'Probable', 'Debated', 'Uncertain'];
const TONES = ['#d65a4f', '#e3a034', '#6faa4c', '#4a95cf', '#9468c2', '#cf6f9f', '#36a89c', '#bd7f4f', '#8aa53a', '#6577d2', '#c7aa2c', '#7d8a93'];
const wx = lon => (lon - LON0) * K, wz = lat => LAT0 - lat, wlon = x => x / K + LON0, wlat = z => LAT0 - z;

/* ---- data: places, journeys, eras, and the terrain images */
async function pixels(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(r.status);
  const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bm, 0, 0);
  return x.getImageData(0, 0, bm.width, bm.height).data;
}
async function layer(meta, url) {
  const px = await pixels(url), [w, h] = meta.size, n = w * h, hgt = new Int16Array(n), wat = new Uint8Array(n);
  for (let i = 0; i < n; i++) { hgt[i] = px[i * 4] * 256 + px[i * 4 + 1] - 500; wat[i] = px[i * 4 + 2]; }
  return { b: meta.bounds, w, h, hgt, wat };
}
function atlasData() {
  return AT.loading ||= (async () => {
    const [d, tm] = await Promise.all(['data/atlas.json', 'data/terrain.json'].map(u => fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })));
    AT.data = d.places; AT.journeys = d.journeys; AT.eras = d.eras; AT.byChap = new Map(); AT.byVerse = new Map();
    d.places.forEach((p, i) => p[5].forEach(n => {
      const ck = Math.floor(n / 1000), a = AT.byChap.get(ck) || AT.byChap.set(ck, []).get(ck);
      if (a[a.length - 1] !== i) a.push(i);
      (AT.byVerse.get(n) || AT.byVerse.set(n, []).get(n)).push(i);
    }));
    AT.terMeta = tm;
  })().catch(e => { AT.loading = null; throw e; });
}
function terrainData() {
  return AT.terLoading ||= Promise.all([layer(AT.terMeta.world, 'data/terrain-world.webp'), layer(AT.terMeta.levant, 'data/terrain-levant.webp'),
    pixels('data/terrain-dry.webp')]).then(([world, levant, dry]) => { AT.ter = { world, levant, dry }; }).catch(e => { AT.terLoading = null; throw e; });
}
const vKey = (b, c, v) => b * 1000000 + c * 1000 + v;
function placesFor(b, c, vs) {
  if (!AT.data) return [];
  const list = vs ? [...new Set(vs.flatMap(v => AT.byVerse.get(vKey(b, c, v)) || []))] : (AT.byChap.get(b * 1000 + c) || []).slice();
  const first = i => AT.data[i][5].find(n => Math.floor(n / 1000) === b * 1000 + c) || 0;
  return list.sort((x, y) => first(x) - first(y) || AT.data[y][5].length - AT.data[x][5].length);
}
const inChapters = (chs, b, c) => chs.some(([bb, c1, c2]) => bb === b && c >= c1 && c <= c2);

/* ---- height lookups on the CPU, for placing names on the ground */
function sampleH(L, lon, lat) {
  const [W, S, E, N] = L.b, fx = (lon - W) / (E - W) * L.w - .5, fy = (N - lat) / (N - S) * L.h - .5;
  if (fx < 0 || fy < 0 || fx > L.w - 1 || fy > L.h - 1) return null;
  const x = fx | 0, y = fy | 0, ax = fx - x, ay = fy - y, i = y * L.w + x, H = L.hgt;
  return (H[i] * (1 - ax) + H[i + 1] * ax) * (1 - ay) + (H[i + L.w] * (1 - ax) + H[i + L.w + 1] * ax) * ay;
}
function groundM(lon, lat) {
  if (!AT.ter) return 0;
  const h = sampleH(AT.ter.levant, lon, lat) ?? sampleH(AT.ter.world, lon, lat) ?? 0;
  return Math.max(h, -450);
}
// relief is exaggerated more when zoomed out, so mountains still read; less up close, so they stay true
const exag = () => Math.min(EX, 2.2 + 1.5 * AT.cam.d);
const groundY = (lon, lat) => groundM(lon, lat) * exag() / 111000;

/* ---- matrices */
const M4 = {
  mul(a, b) { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; },
  persp(f, asp, n, fa) { const t = 1 / Math.tan(f / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (fa + n) / (n - fa); o[11] = -1; o[14] = 2 * fa * n / (n - fa); return o; },
  look(e, c, u) {
    const z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]), x = norm(cross(u, z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
  },
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
function camera() {
  const c = AT.cam, cp = Math.cos(c.pitch), sp = Math.sin(c.pitch), sb = Math.sin(c.bear), cb = Math.cos(c.bear);
  const ty = groundY(wlon(c.x), wlat(c.z)), eye = [c.x - sb * cp * c.d, ty + sp * c.d, c.z + cb * cp * c.d];
  const view = M4.look(eye, [c.x, ty, c.z], [0, 1, 0]), proj = M4.persp(FOV, AT.w / AT.h, c.d * 0.02, c.d * 14);
  return AT.m = { mvp: M4.mul(proj, view), eye, cp, sp, sb, cb };
}
function project(lon, lat, lift = 0) {
  const m = AT.m.mvp, x = wx(lon), z = wz(lat), y = groundY(lon, lat) + lift * AT.cam.d;
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= 0.0001) return null;
  return [(cx / cw + 1) / 2 * AT.w, (1 - cy / cw) / 2 * AT.h, cw];
}

/* ---- WebGL */
const VS = `#version 300 es
precision highp float;
in vec2 a; uniform vec3 patchp; uniform mat4 mvp; uniform sampler2D hW, hL; uniform vec4 bW, bL; uniform float ex;
out vec2 vLL; out float vEdge; out vec3 vPos;
vec2 uvOf(vec2 ll, vec4 b) { return vec2((ll.x - b.x) / (b.z - b.x), (b.w - ll.y) / (b.w - b.y)); }
float edgeW(vec2 u) { return smoothstep(0.0, 0.04, min(min(u.x, u.y), min(1.0 - u.x, 1.0 - u.y))); }
void main() {
  vec2 p = patchp.xy + a * patchp.z, ll = vec2(p.x / ${K.toFixed(2)} + ${LON0.toFixed(2)}, ${LAT0.toFixed(2)} - p.y);
  vec2 uw = uvOf(ll, bW), ul = uvOf(ll, bL);
  float h = texture(hW, uw).r, wl = edgeW(ul);
  if (wl > 0.0) h = mix(h, texture(hL, ul).r, wl);
  vPos = vec3(p.x, max(h, -450.0) * ex / 111000.0, p.y); vLL = ll; vEdge = min(min(a.x, a.y), min(1.0 - a.x, 1.0 - a.y));
  gl_Position = mvp * vec4(vPos, 1.0);
}`;
const FS = `#version 300 es
precision highp float;
in vec2 vLL; in float vEdge; in vec3 vPos;
uniform sampler2D hW, hL, wW, wL, dry, oW, oL; uniform vec4 bW, bL; uniform vec2 stW, stL; uniform float ex, dark, fogD, ovOn;
uniform vec3 sea, sky, eye;
out vec4 o;
vec2 uvOf(vec2 ll, vec4 b) { return vec2((ll.x - b.x) / (b.z - b.x), (b.w - ll.y) / (b.w - b.y)); }
float edgeW(vec2 u) { return smoothstep(0.0, 0.04, min(min(u.x, u.y), min(1.0 - u.x, 1.0 - u.y))); }
vec3 ramp(float h, float d) {
  vec3 g0 = vec3(.62,.70,.53), g1 = vec3(.72,.78,.58), g2 = vec3(.80,.81,.62), g3 = vec3(.83,.77,.60), g4 = vec3(.75,.65,.52), g5 = vec3(.66,.58,.50), g6 = vec3(.84,.82,.79), g7 = vec3(.96,.96,.95);
  vec3 d1 = vec3(.89,.82,.66), d2 = vec3(.87,.78,.60), d3 = vec3(.82,.70,.53);
  vec3 c = h < 0.0 ? mix(g0, g1, clamp((h + 450.0) / 450.0, 0.0, 1.0)) : h < 300.0 ? mix(g1, g2, h / 300.0) : h < 900.0 ? mix(g2, g3, (h - 300.0) / 600.0)
    : h < 1700.0 ? mix(g3, g4, (h - 900.0) / 800.0) : h < 2700.0 ? mix(g4, g5, (h - 1700.0) / 1000.0) : h < 3800.0 ? mix(g5, g6, (h - 2700.0) / 1100.0) : mix(g6, g7, clamp((h - 3800.0) / 900.0, 0.0, 1.0));
  vec3 dc = h < 400.0 ? mix(d1, d2, clamp(h / 400.0, 0.0, 1.0)) : h < 1500.0 ? mix(d2, d3, (h - 400.0) / 1100.0) : c;
  return mix(c, dc, d * smoothstep(3200.0, 1800.0, h));
}
float H(vec2 ll, float wl) { float h = texture(hW, uvOf(ll, bW)).r; if (wl > 0.0) h = mix(h, texture(hL, uvOf(ll, bL)).r, wl); return h; }
void main() {
  vec2 uw = uvOf(vLL, bW), ul = uvOf(vLL, bL);
  if (uw.x < 0.0 || uw.y < 0.0 || uw.x > 1.0 || uw.y > 1.0) { o = vec4(mix(sky, sea, smoothstep(0.0, 0.08, vEdge)), 1.0); return; }
  float wl = edgeW(ul);
  vec2 st = mix(stW, stL, step(0.5, wl));
  float h = H(vLL, wl), hx = H(vLL + vec2(st.x, 0.0), wl) - H(vLL - vec2(st.x, 0.0), wl), hz = H(vLL - vec2(0.0, st.y), wl) - H(vLL + vec2(0.0, st.y), wl);
  float k = ex * 1.8 / 111000.0;
  vec3 n = normalize(vec3(-hx * k / (2.0 * st.x * ${K.toFixed(2)}), 1.0, -hz * k / (2.0 * st.y)));
  float lit = max(dot(n, normalize(vec3(-0.9, 1.25, -0.8))), 0.0);
  float w = texture(wW, uw).r; if (wl > 0.0) w = mix(w, texture(wL, ul).r, wl);
  vec3 c = ramp(h, texture(dry, uw).r) * (0.52 + 0.62 * lit);
  c = mix(c, c * vec3(.42, .44, .48), dark);
  c = mix(c, sea * (0.92 + 0.08 * lit), smoothstep(0.32, 0.62, w));
  if (ovOn > 0.5) { vec4 ov = texture(oW, uw); if (wl > 0.0) ov = mix(ov, texture(oL, ul), wl); c = mix(c, ov.rgb, ov.a); }
  float f = smoothstep(fogD * 0.55, fogD, distance(vPos, eye));
  o = vec4(mix(c, sky, max(f, 1.0 - smoothstep(0.0, 0.08, vEdge))), 1.0);
}`;
function glInit() {
  const cv = $('atlasGL'), gl = cv.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  const N = 200, v = new Float32Array((N + 1) * (N + 1) * 2), ix = new Uint32Array(N * N * 6);
  for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++) { v[k++] = i / N; v[k++] = j / N; }
  for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; ix.set([a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2], k); k += 6; }
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
  const tex = (unit, w, h, fmt, ifmt, type, data) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const T = AT.ter, f32 = L => Float32Array.from(L.hgt);
  tex(0, T.world.w, T.world.h, gl.RED, gl.R16F, gl.FLOAT, f32(T.world));
  tex(1, T.levant.w, T.levant.h, gl.RED, gl.R16F, gl.FLOAT, f32(T.levant));
  tex(2, T.world.w, T.world.h, gl.RED, gl.R8, gl.UNSIGNED_BYTE, T.world.wat);
  tex(3, T.levant.w, T.levant.h, gl.RED, gl.R8, gl.UNSIGNED_BYTE, T.levant.wat);
  const dry = new Uint8Array(T.dry.length / 4); for (let i = 0; i < dry.length; i++) dry[i] = T.dry[i * 4];
  tex(4, 1024, 512, gl.RED, gl.R8, gl.UNSIGNED_BYTE, dry);
  const ovW = tex(5, 1, 1, gl.RGBA, gl.RGBA8, gl.UNSIGNED_BYTE, new Uint8Array(4)), ovL = tex(6, 1, 1, gl.RGBA, gl.RGBA8, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.useProgram(pr);
  const U = {}; for (const n of ['patchp', 'mvp', 'hW', 'hL', 'wW', 'wL', 'dry', 'oW', 'oL', 'bW', 'bL', 'stW', 'stL', 'ex', 'dark', 'fogD', 'ovOn', 'sea', 'sky', 'eye']) U[n] = gl.getUniformLocation(pr, n);
  ['hW', 'hL', 'wW', 'wL', 'dry', 'oW', 'oL'].forEach((n, i) => gl.uniform1i(U[n], i));
  gl.uniform4fv(U.bW, T.world.b); gl.uniform4fv(U.bL, T.levant.b);
  const st = L => [(L.b[2] - L.b[0]) / L.w, (L.b[3] - L.b[1]) / L.h];
  gl.uniform2fv(U.stW, st(T.world)); gl.uniform2fv(U.stL, st(T.levant)); gl.uniform1f(U.ex, EX);
  gl.enable(gl.DEPTH_TEST);
  return { gl, U, count: ix.length, ovW, ovL };
}
// The era's regions, painted into two textures laid over the terrain (the whole region, and the Holy Land finer).
function eraTextures() {
  const G = AT.gl; if (!G) return;
  const { gl } = G, era = AT.eras.find(e => e.id === AT.era);
  for (const [L, t, unit, scale] of [[AT.ter.world, G.ovW, 5, 1], [AT.ter.levant, G.ovL, 6, 0.6]]) {
    const w = Math.round(L.w * scale), h = Math.round(L.h * scale), [W, S, E, N] = L.b;
    const cv = document.createElement('canvas'); cv.width = era ? w : 1; cv.height = era ? h : 1;
    if (era) {
      const x = cv.getContext('2d'), sx = w / (E - W), sy = h / (N - S);
      x.lineJoin = 'round';
      for (const r of era.regions) {
        const p = new Path2D();
        for (const poly of r.rings) for (const ring of poly) for (let i = 0; i < ring.length; i += 2) p[i ? 'lineTo' : 'moveTo']((ring[i] / 100 - W) * sx, (N - ring[i + 1] / 100) * sy);
        x.globalAlpha = 0.42; x.fillStyle = TONES[r.tone]; x.fill(p, 'evenodd');
        x.globalAlpha = 0.95; x.strokeStyle = TONES[r.tone]; x.lineWidth = L === AT.ter.levant ? 2.2 : 1.6; x.stroke(p);
      }
    }
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  }
}

/* ---- opening */
async function openAtlas(vs) {
  const C = view ? view.C : S.pos;
  AT.ref = { b: C.b, c: C.c, vs: vs || null }; AT.sel = -1; AT.q = '';
  openSheet('atlas');
  $('atlasTitle').textContent = vs ? refLabel(C.b, C.c, vs) : `${BOOKS[C.b].name} ${C.c}`;
  $('atlasPanel').innerHTML = '<p class="at-note">Opening the Atlas…</p>';
  $('atlasMsg').hidden = false; $('atlasMsg').textContent = 'Drawing the land…';
  try { await atlasData(); } catch { $('atlasPanel').innerHTML = '<p class="at-note">The Atlas could not be opened. Try again once you are online.</p>'; return; }
  if ($('atlas').hidden) return;
  AT.focus = placesFor(C.b, C.c, vs);
  atlasPanel();
  try {
    await terrainData();
    if (!AT.gl) { AT.gl = glInit(); if (AT.gl) eraTextures(); }
    $('atlasMsg').hidden = !!AT.gl;
    if (!AT.gl) $('atlasMsg').textContent = 'This device cannot draw the 3D map.';
  } catch (e) { console.error(e); $('atlasMsg').textContent = 'The map could not be drawn. Try again once you are online.'; }
  atlasSize(); atlasFit(true);
}
function atlasSize() {
  const r = $('atlasCv').parentElement.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
  if (!r.width) return;
  AT.w = r.width; AT.h = r.height; AT.dpr = d;
  for (const cv of [$('atlasCv'), $('atlasGL')]) { cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); }
  atlasColours(); atlasDraw(true);
}
function atlasColours() {
  const probe = document.createElement('i'); $('atlas').appendChild(probe);
  const get = v => { probe.style.color = `var(${v})`; return (getComputedStyle(probe).color.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number); };
  const page = get('--page'), accent = get('--accent'), ink = get('--ink'), soft = get('--soft');
  probe.remove();
  const dark = page[0] + page[1] + page[2] < 300, rgb = a => `rgb(${a.map(Math.round).join(',')})`;
  AT.col = { dark, ink: rgb(ink), soft: rgb(soft), accent: rgb(accent), halo: dark ? 'rgba(20,20,22,.85)' : 'rgba(255,255,255,.9)',
    sea: dark ? [.13, .19, .27] : [.64, .77, .87], sky: dark ? [.07, .08, .09] : [.90, .92, .93], dim: dark ? 'rgba(220,215,205,.55)' : 'rgba(60,55,50,.55)' };
}

/* ---- the camera: fit, fly, keep in bounds */
function clampCam() {
  const c = AT.cam;
  c.d = Math.min(60, Math.max(0.05, c.d)); c.pitch = Math.min(1.5, Math.max(0.6, c.pitch));
  c.x = Math.min(wx(70), Math.max(wx(-11), c.x)); c.z = Math.min(wz(9), Math.max(wz(47), c.z));
}
function fitTo(lls, now) {
  const c = AT.cam;
  if (!lls.length) return flyTo({ x: wx(35.4), z: wz(31.7), d: 3.6 }, now);
  const xs = lls.map(p => wx(p[0])), zs = lls.map(p => wz(p[1]));
  const sx = Math.max(...xs) - Math.min(...xs), sz = Math.max(...zs) - Math.min(...zs), t = Math.tan(FOV / 2), asp = (AT.w || 1) / (AT.h || 1);
  const d = Math.max(sx / (2 * t * asp), sz * Math.sin(c.pitch) / (2 * t)) * 1.5 + 0.25;
  flyTo({ x: (Math.max(...xs) + Math.min(...xs)) / 2, z: (Math.max(...zs) + Math.min(...zs)) / 2 + sz * 0.08, d: Math.max(d, lls.length === 1 ? 1.1 : 0.5) }, now);
}
const ll = i => [AT.data[i][1], AT.data[i][2]];
function atlasFit(now) {
  if (AT.sel >= 0) return fitTo([ll(AT.sel)], now);
  const j = AT.journey && AT.journeys.find(x => x.id === AT.journey);
  if (j && AT.tab === 'journeys') return fitTo(routePoints(j), now);
  const e = AT.era && AT.eras.find(x => x.id === AT.era);
  if (e && AT.tab === 'eras' && e.fit) return fitTo([e.fit.slice(0, 2), e.fit.slice(2)], now);
  if (e && AT.tab === 'eras') return fitTo(e.regions.flatMap(r => r.rings.flatMap(p => { const a = p[0], o = []; for (let i = 0; i < a.length; i += 2) o.push([a[i] / 100, a[i + 1] / 100]); return o; })), now);
  fitTo(AT.focus.map(ll), now);
}
let flyRaf = 0;
function flyTo(to, now) {
  cancelAnimationFrame(flyRaf);
  const c = AT.cam;
  if (now || reduced.matches) { Object.assign(c, to); clampCam(); return atlasDraw(true); }
  const from = { ...c }, t0 = performance.now();
  const step = t => {
    const k = Math.min(1, (t - t0) / 650), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    for (const key of Object.keys(to)) c[key] = key === 'd' ? Math.exp(Math.log(from.d) + (Math.log(to.d) - Math.log(from.d)) * e) : from[key] + (to[key] - from[key]) * e;
    clampCam(); atlasDraw(true);
    if (k < 1) flyRaf = requestAnimationFrame(step);
  };
  flyRaf = requestAnimationFrame(step);
}

/* ---- drawing */
function atlasDraw(now) {
  if (!now) { if (!AT.dirty) { AT.dirty = true; requestAnimationFrame(() => { AT.dirty = false; atlasDraw(true); }); } return; }
  if (!AT.data || !AT.w) return;
  const m = camera(), c = AT.cam;
  if (AT.gl) {
    const { gl, U, count } = AT.gl, col = AT.col;
    gl.viewport(0, 0, $('atlasGL').width, $('atlasGL').height);
    gl.clearColor(...col.sky, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const size = c.d * (2.2 + 6 * m.cp * m.cp), ahead = c.d * m.cp * 1.1;
    const px = c.x + m.sb * ahead - size / 2, pz = c.z - m.cb * ahead - size / 2;
    gl.uniform3f(U.patchp, px, pz, size); gl.uniformMatrix4fv(U.mvp, false, m.mvp);
    gl.uniform1f(U.dark, col.dark ? 1 : 0); gl.uniform1f(U.fogD, c.d * (1.6 + 4 * m.cp)); gl.uniform1f(U.ovOn, AT.era ? 1 : 0);
    gl.uniform1f(U.ex, exag()); gl.uniform3fv(U.sea, col.sea); gl.uniform3fv(U.sky, col.sky); gl.uniform3fv(U.eye, m.eye);
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
  }
  drawMarks();
}
function routePoints(j) { return j.stops.map(s => s.length === 2 && Number.isInteger(s[0]) && s[1] > 1000 ? ll(s[0]) : s); }
function drawMarks() {
  const cv = $('atlasCv'), x = cv.getContext('2d'), c = AT.col, d = AT.dpr;
  x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, AT.w, AT.h);
  const boxes = [], hit = b => boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  const font = (w, sz) => `${w} ${sz}px Figtree, system-ui, sans-serif`;
  const inView = q => q && q[0] > -40 && q[0] < AT.w + 40 && q[1] > -20 && q[1] < AT.h + 20;
  AT.hits = [];
  const text = (txt, lx, ly, fill, sz, wgt, caps) => {
    x.font = font(wgt, sz); x.letterSpacing = caps ? '1.5px' : '0px'; x.textBaseline = 'top';
    x.lineWidth = 3.5; x.strokeStyle = c.halo; x.lineJoin = 'round'; x.strokeText(txt, lx, ly); x.fillStyle = fill; x.fillText(txt, lx, ly);
  };
  const label = (i, q, on, gap = 9) => {
    const p = AT.data[i], region = p[3] === 'region', txt = region ? p[0].toUpperCase() : p[0], sz = on ? 14 : region ? 11 : 12;
    x.font = font(on ? 700 : region ? 600 : 500, sz); x.letterSpacing = region ? '1.5px' : '0px';
    const w = x.measureText(txt).width, h = sz + 2, [px, py] = q;
    const tries = region ? [[px - w / 2, py - h / 2]] : [[px + gap, py - h / 2], [px - gap - w, py - h / 2], [px - w / 2, py - gap - h], [px - w / 2, py + gap]];
    for (const [lx, ly] of tries) {
      const b = [lx - 2, ly - 1, lx + w + 2, ly + h + 1]; if (hit(b)) continue;
      boxes.push(b);
      text(txt, lx, ly, on ? (i === AT.sel || region || p[3] === 'water' ? c.accent : c.ink) : c.dim, sz, on ? 700 : region ? 600 : 500, region);
      AT.hits.push([i, b]); return true;
    }
    return false;
  };
  const dot = (i, q, on) => {
    const p = AT.data[i]; if (p[3] === 'region') return;
    const r = on ? (i === AT.sel ? 7 : 5.5) : 2.6, [px, py] = q;
    x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2);
    if (on) {
      x.lineWidth = 2.5; x.strokeStyle = c.halo; x.stroke();
      if (p[4] === 2) { x.fillStyle = c.accent; x.fill(); } else { x.fillStyle = c.halo; x.fill(); x.lineWidth = 2; x.strokeStyle = c.accent; x.stroke(); }
      if (i === AT.sel) { x.beginPath(); x.arc(px, py, r + 5, 0, Math.PI * 2); x.lineWidth = 2; x.strokeStyle = c.accent; x.stroke(); }
    } else { x.fillStyle = c.dim; x.fill(); }
    boxes.push([px - r, py - r, px + r, py + r]); AT.hits.push([i, [px - 13, py - 13, px + 13, py + 13]]);
  };
  // an era's region names
  const era = AT.era && AT.eras.find(e => e.id === AT.era);
  if (era) for (const r of era.regions) {
    const q = project(r.at[0], r.at[1], 0.004); if (!inView(q)) continue;
    const txt = r.name.toUpperCase(); x.font = font(700, 11); x.letterSpacing = '1.5px';
    const w = x.measureText(txt).width, b = [q[0] - w / 2 - 2, q[1] - 7, q[0] + w / 2 + 2, q[1] + 8];
    if (hit(b)) continue; boxes.push(b); text(txt, q[0] - w / 2, q[1] - 6, c.dark ? '#f1ece2' : shadeTone(TONES[r.tone]), 11, 700, true);
  }
  // a journey's route, with numbered stops
  // a route steps aside while the eras are being browsed
  const j = AT.journey && AT.tab !== 'eras' && AT.journeys.find(x => x.id === AT.journey), stopAt = [];
  if (j) {
    const pts = routePoints(j), path = [];
    for (let k = 0; k < pts.length; k++) {
      if (!k) { path.push(pts[0]); continue; }
      const [a, b] = [pts[k - 1], pts[k]], n = Math.max(2, Math.min(60, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.04)));
      for (let s = 1; s <= n; s++) path.push([a[0] + (b[0] - a[0]) * s / n, a[1] + (b[1] - a[1]) * s / n]);
    }
    const qs = path.map(p => project(p[0], p[1], 0.003));
    const line = (w, col) => { x.beginPath(); let on = false; qs.forEach(q => { if (!q) { on = false; return; } on ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]); on = true; }); x.lineWidth = w; x.strokeStyle = col; x.lineCap = x.lineJoin = 'round'; x.stroke(); };
    line(7, c.halo); line(3.2, c.accent);
    for (let k = 6; k < qs.length - 1; k += 14) { // arrows along the way
      const a = qs[k - 1], b = qs[k + 1]; if (!a || !b || !inView(qs[k])) continue;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]); x.save(); x.translate(qs[k][0], qs[k][1]); x.rotate(ang);
      x.beginPath(); x.moveTo(5, 0); x.lineTo(-4, -4.5); x.lineTo(-4, 4.5); x.closePath(); x.fillStyle = c.accent; x.fill(); x.restore();
    }
    let n = 0;
    j.stops.forEach(s => { if (!(s.length === 2 && s[1] > 1000)) return; n++; const q = project(...ll(s[0]), 0.003); if (inView(q)) stopAt.push([s[0], q, n]); });
    const seen = new Set();
    for (const [i, q, num] of stopAt) {
      x.beginPath(); x.arc(q[0], q[1], 9, 0, Math.PI * 2); x.fillStyle = c.accent; x.fill(); x.lineWidth = 2; x.strokeStyle = c.halo; x.stroke();
      x.font = font(700, 10); x.letterSpacing = '0px'; x.fillStyle = c.dark ? '#0b1636' : '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(seen.has(i) ? '' : num, q[0], q[1] + .5); x.textAlign = 'start';
      boxes.push([q[0] - 9, q[1] - 9, q[0] + 9, q[1] + 9]); AT.hits.push([i, [q[0] - 13, q[1] - 13, q[0] + 13, q[1] + 13]]); seen.add(i);
    }
    const named = new Set(); for (const [i, q] of stopAt) if (!named.has(i)) { named.add(i); label(i, q, true, 13); }
  }
  // the chapter's places, then the rest of the map for context
  const focus = new Set(j ? [] : AT.focus); if (AT.sel >= 0) focus.add(AT.sel);
  const order = [AT.sel, ...(j ? [] : AT.focus)].filter((i, k, a) => i >= 0 && a.indexOf(i) === k);
  const fp = order.map(i => [i, project(...ll(i), 0.002)]).filter(([, q]) => inView(q));
  fp.forEach(([i, q]) => dot(i, q, true)); fp.forEach(([i, q]) => label(i, q, true));
  if (AT.all || AT.cam.d < 1.2) {
    const op = []; for (let i = 0; i < AT.data.length; i++) { if (focus.has(i)) continue; const q = project(...ll(i), 0.002); if (inView(q) && q[2] < AT.cam.d * 3) op.push([i, q]); }
    op.forEach(([i, q]) => dot(i, q, false));
    let room = AT.all ? 60 : 16; for (const [i, q] of op) { if (room <= 0) break; if (label(i, q, false)) room--; }
  }
  x.letterSpacing = '0px';
}
const shadeTone = h => { const n = parseInt(h.slice(1), 16); return `rgb(${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(v * .55)).join(',')})`; };

/* ---- panel: Places, Journeys and Eras */
const LANDS = new Set(['Syria', 'Pisidia', 'Galatia', 'Asia', 'Macedonia', 'Achaia', 'Judea', 'Samaria', 'Galilee', 'Egypt', 'Moab', 'Edom', 'Phoenicia',
  'Cilicia', 'Lycaonia', 'Phrygia', 'Pamphylia', 'Mesopotamia', 'Assyria', 'Gilead', 'Bashan', 'Ammonites', 'Media', 'Persia', 'Elam', 'Crete', 'Cyprus', 'Arabia', 'Italy']);
function nameOf(i, list) {
  const p = AT.data[i], known = { 'antioch-1': 'Antioch of Syria', 'antioch-2': 'Pisidian Antioch' }[p[6]];
  if (known) return known;
  if (!list || list.filter(j => AT.data[j][0] === p[0]).length < 2) return p[0];
  let best = null, bd = Infinity;
  AT.data.forEach(q => { if (!LANDS.has(q[0]) || q[0] === p[0]) return; const dd = (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2; if (dd < bd) { bd = dd; best = q[0]; } });
  return best ? `${p[0]} (${best})` : p[0];
}
const refText = n => { const b = Math.floor(n / 1e6), c = Math.floor(n / 1000) % 1000, v = n % 1000; return `${BOOKS[b].name} ${c}:${v}`; };
function atlasPanel(keep) {
  const el = $('atlasPanel'), r = AT.ref, tabs = `<div class="at-tabs" role="tablist">${[['places', 'Places'], ['journeys', 'Journeys'], ['eras', 'Eras']]
    .map(([k, t]) => `<button role="tab" data-tab="${k}" aria-selected="${AT.tab === k}"${AT.tab === k ? ' class="on"' : ''}>${t}</button>`).join('')}</div>`;
  let body = '';
  if (AT.sel >= 0) {
    const p = AT.data[AT.sel], here = r.b * 1000 + r.c, groups = new Map(), mine = p[5].filter(n => Math.floor(n / 1000) === here);
    if (mine.length) groups.set('here', mine);
    p[5].forEach(n => { const b = Math.floor(n / 1e6); (groups.get(b) || groups.set(b, []).get(b)).push(n); });
    const btn = n => `<button data-n="${n}"${Math.floor(n / 1000) === here ? ' class="here"' : ''}>${Math.floor(n / 1000) % 1000}:${n % 1000}</button>`;
    // an agreed place shows where it is today (its modern town, or the country)
    const where = p[8] === 0 && p[11] ? esc(p[11]) : p[8] === 2 ? `Debated: ${p[9]} proposed sites` : SURE[p[8]];
    body = `<div class="at-place"><button class="at-back" data-back aria-label="Back">‹</button><div><h3>${esc(nameOf(AT.sel))}</h3>
      ${p[10] ? `<p class="at-fact">${esc(p[10])}</p>` : ''}</div></div>
      <dl class="at-facts"><div><dt>Type</dt><dd>${esc(p[7])}</dd></div><div><dt>Location</dt><dd>${where}</dd></div>
        <div><dt>In Scripture</dt><dd>${p[5].length} verse${p[5].length === 1 ? '' : 's'}</dd></div></dl>
      <div class="at-verses">${[...groups].map(([b, ns]) => `<div class="at-book"><b>${b === 'here' ? 'In ' + BOOKS[r.b].name + ' ' + r.c : BOOKS[b].name}</b>${ns.map(btn).join('')}</div>`).join('')}</div>`;
  } else if (AT.tab === 'journeys') {
    const j = AT.journey && AT.journeys.find(x => x.id === AT.journey);
    if (j) {
      let n = 0;
      body = `<div class="at-place"><button class="at-back" data-unjourney aria-label="Back to journeys">‹</button><div><h3>${esc(j.title)}</h3><p class="at-fact">${esc(j.when)}${j.route ? ' · ' + esc(j.route) : ''}</p></div></div>
        <ol class="at-stops">${j.stops.filter(s => s[1] > 1000).map(s => `<li><button class="at-stop" data-i="${s[0]}"><i>${++n}</i>${esc(nameOf(s[0]))}</button><button class="at-ref" data-n="${s[1]}">${refText(s[1])}</button></li>`).join('')}</ol>`;
    } else {
      const list = (lo, hi) => AT.journeys.filter(x => x.chapters[0][0] >= lo && x.chapters[0][0] < hi)
        .map(x => `<button class="at-item" data-journey="${x.id}"><b>${esc(x.title)}</b><span>${esc(x.when)}</span></button>`).join('');
      body = `<h4 class="at-h">Old Testament</h4>${list(0, 39)}<h4 class="at-h">New Testament</h4>${list(39, 66)}`;
    }
  } else if (AT.tab === 'eras') {
    const e = AT.era && AT.eras.find(x => x.id === AT.era);
    if (e) {
      const names = [...new Map(e.regions.map(x => [x.name, x])).values()];
      body = `<div class="at-place"><button class="at-back" data-unera aria-label="Back to eras">‹</button><div><h3>${esc(e.title)}</h3><p class="at-fact">${esc(e.date)} · ${esc(e.about)}</p></div></div>
        <div class="at-legend2">${names.map(x => `<button data-region="${esc(x.name)}"><i style="background:${TONES[x.tone]}"></i>${esc(x.name)}</button>`).join('')}</div>
        <p class="at-credit">Borders are approximate.</p>`;
    } else body = AT.eras.map(x => `<button class="at-item" data-era="${x.id}"><b>${esc(x.title)}</b><span>${esc(x.date)}</span></button>`).join('');
  } else {
    const q = AT.q.trim().toLowerCase();
    const list = q ? AT.data.map((p, i) => i).filter(i => AT.data[i][0].toLowerCase().includes(q))
      .sort((a, b) => (AT.data[b][0].toLowerCase().startsWith(q) - AT.data[a][0].toLowerCase().startsWith(q)) || AT.data[b][5].length - AT.data[a][5].length).slice(0, 40) : AT.focus;
    const where = r.vs ? refLabel(r.b, r.c, r.vs) : `${BOOKS[r.b].name} ${r.c}`;
    const head = q ? (list.length ? `Places matching “${esc(AT.q.trim())}”` : `No place called “${esc(AT.q.trim())}”`)
      : list.length ? `${list.length} place${list.length === 1 ? '' : 's'} in ${where}` : `No places are named in ${where}`;
    const sj = AT.journeys.filter(x => inChapters(x.chapters, r.b, r.c)), se = AT.eras.filter(x => inChapters(x.chapters, r.b, r.c)).slice(0, 1);
    const sugg = q ? '' : [...sj.map(x => `<button data-journey="${x.id}"><svg viewBox="0 0 24 24"><path d="M5 19c4-1 3-7 7-8s3-6 7-6"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/></svg>${esc(x.title)}</button>`),
      ...se.map(x => `<button data-era="${x.id}"><svg viewBox="0 0 24 24"><path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/></svg>${esc(x.title)}</button>`)].join('');
    body = `<form class="at-find" role="search"><input id="atQ" type="search" placeholder="Find a place" autocomplete="off" enterkeyhint="search" value="${esc(AT.q)}"></form>
      ${sugg ? `<div class="at-sugg">${sugg}</div>` : ''}
      <p class="at-count">${head}</p>
      <div class="at-chips">${list.map(i => `<button data-i="${i}">${esc(nameOf(i, list))}</button>`).join('')}</div>
      ${r.vs && !q ? `<button class="at-more" data-chapter>All of ${BOOKS[r.b].name} ${r.c}</button>` : ''}
      <p class="at-legend"><span class="k1"></span>Location likely <span class="k0"></span>Uncertain</p>
      <p class="at-credit">Places from <a href="https://www.openbible.info/geo/" target="_blank" rel="noopener">OpenBible.info</a> (CC BY 4.0) · Elevation from Mapzen Terrain Tiles · Water from Natural Earth</p>`;
  }
  el.innerHTML = tabs + body;
  if (!keep) el.scrollTop = 0;
}
function atlasPick(i) {
  AT.sel = i; atlasPanel();
  const q = project(...ll(i), 0.002), m = 60;
  if (q && q[0] > m && q[0] < AT.w - m && q[1] > m && q[1] < AT.h - m && AT.cam.d < 3) atlasDraw();
  else fitTo([ll(i)]);
}
$('atlasPanel').addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const D = t.dataset;
  if (D.tab) { AT.tab = D.tab; AT.sel = -1; atlasPanel(); atlasDraw(); if ((D.tab === 'journeys' && AT.journey) || (D.tab === 'eras' && AT.era)) atlasFit(); return; }
  if (D.journey) { AT.journey = D.journey; AT.tab = 'journeys'; AT.sel = -1; atlasPanel(); return atlasFit(); }
  if ('unjourney' in D) { AT.journey = null; atlasPanel(); atlasDraw(); return; }
  if (D.era) { AT.era = D.era; AT.tab = 'eras'; AT.sel = -1; eraTextures(); atlasPanel(); return atlasFit(); }
  if ('unera' in D) { AT.era = null; eraTextures(); atlasPanel(); atlasDraw(); return; }
  if (D.region) { const r = AT.eras.find(x => x.id === AT.era).regions.find(x => x.name === D.region); return fitTo(r.rings.flatMap(p => { const a = p[0], o = []; for (let i = 0; i < a.length; i += 2) o.push([a[i] / 100, a[i + 1] / 100]); return o; })); }
  if (D.i) return atlasPick(+D.i);
  if ('back' in D) { AT.sel = -1; atlasPanel(); return atlasFit(); }
  if ('chapter' in D) return openAtlas();
  if (D.n) { const n = +D.n; closeSheets(); goTo(Math.floor(n / 1e6), Math.floor(n / 1000) % 1000, n % 1000, S.pos.t, 'pulse'); }
});
$('atlasPanel').addEventListener('input', e => { if (e.target.id !== 'atQ') return; AT.q = e.target.value; const pos = e.target.selectionStart; atlasPanel(true); const f = $('atQ'); f.focus(); f.setSelectionRange(pos, pos); });
$('atlasPanel').addEventListener('submit', e => { e.preventDefault(); const b = $('atlasPanel').querySelector('.at-chips button'); if (b) { $('atQ').blur(); atlasPick(+b.dataset.i); } });
$('atlasAll').onclick = () => { AT.all = !AT.all; $('atlasAll').setAttribute('aria-pressed', AT.all); atlasDraw(); };
$('azIn').onclick = () => flyTo({ d: AT.cam.d / 2 });
$('azOut').onclick = () => flyTo({ d: AT.cam.d * 2 });
$('azFit').onclick = () => atlasFit();
$('azTilt').onclick = () => flyTo({ pitch: AT.cam.pitch > 1.3 ? 0.96 : 1.5, bear: 0 });
new ResizeObserver(() => { if (!$('atlas').hidden && AT.data) atlasSize(); }).observe($('atlasCv').parentElement);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (AT.data) { atlasColours(); atlasDraw(); } });
$('atlasGL').addEventListener('webglcontextlost', e => { e.preventDefault(); AT.gl = null; });
$('atlasGL').addEventListener('webglcontextrestored', () => { AT.gl = glInit(); eraTextures(); atlasDraw(); });
/* ---- gestures: drag to move, pinch to zoom, twist to turn, two fingers up or down to tilt; with a mouse, right-drag turns and tilts */
{
  const cv = $('atlasCv'), pts = new Map(); let start = null, moved = 0, two = null;
  const local = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const pan = (dx, dy) => {
    const c = AT.cam, u = 2 * c.d * Math.tan(FOV / 2) / AT.h, sb = Math.sin(c.bear), cb = Math.cos(c.bear), sp = Math.max(Math.sin(c.pitch), 0.45);
    c.x -= (cb * dx - sb * dy / sp) * u; c.z -= (sb * dx + cb * dy / sp) * u; clampCam(); atlasDraw();
  };
  const turn = (dx, dy) => { AT.cam.bear += dx * 0.006; AT.cam.pitch -= dy * 0.005; clampCam(); atlasDraw(); };
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    cancelAnimationFrame(flyRaf); cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e));
    if (pts.size === 1) { start = { t: Date.now(), p: local(e), turn: e.button === 2 || e.ctrlKey || e.shiftKey }; moved = 0; }
    if (pts.size === 2) { const [a, b] = [...pts.values()]; two = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), ang: Math.atan2(b[1] - a[1], b[0] - a[0]), y: (a[1] + b[1]) / 2 }; }
  });
  cv.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId) || !AT.data) return;
    const prev = pts.get(e.pointerId), now = local(e); pts.set(e.pointerId, now);
    if (pts.size === 1) {
      moved += Math.hypot(now[0] - prev[0], now[1] - prev[1]);
      start?.turn ? turn(now[0] - prev[0], now[1] - prev[1]) : pan(now[0] - prev[0], now[1] - prev[1]);
    } else if (pts.size === 2 && two) {
      moved = 99; const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]), y = (a[1] + b[1]) / 2;
      let da = ang - two.ang; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      AT.cam.d *= two.d / d; AT.cam.bear -= da;
      if (Math.abs(d - two.d) < 4) AT.cam.pitch -= (y - two.y) * 0.006; // both fingers moving together: tilt
      two = { d, ang, y }; clampCam(); atlasDraw();
    }
  });
  const up = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId); if (pts.size < 2) two = null;
    if (pts.size || !start) return;
    if (moved < 8 && Date.now() - start.t < 500) {
      const [mx, my] = start.p, h = AT.hits.filter(([, b]) => mx >= b[0] && mx <= b[2] && my >= b[1] && my <= b[3]);
      if (h.length) atlasPick(h[h.length - 1][0]);
    }
    start = null;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); AT.cam.d *= Math.exp(e.deltaY * 0.0016); clampCam(); atlasDraw(); }, { passive: false });
  cv.addEventListener('dblclick', () => flyTo({ d: AT.cam.d / 2 }));
}

/* ================= Relayout ================= */
let relayoutTimer;
function relayoutSoon() { clearTimeout(relayoutTimer); relayoutTimer = setTimeout(relayout, 120); }
function relayout() {
  const next = computeLayout();
  if (L && next.sig === L.sig) return;
  L = next; chapCache = new Map();
  if (!view) return;
  // Keep to the verse the page was anchored on before: working it out afresh after each re-layout (the keyboard
  // coming up for a note, then going down) can settle on the verse before it, a page back.
  const C = view.C, v = view.anchor ?? firstVerse(C, view.s);
  const txt = peekText(C.t, C.b, C.c);
  const C2 = txt ? buildChapter(C.t, C.b, C.c, txt) : buildChapter(C.t, C.b, C.c, null, new Error('Reload this chapter.'));
  view = { C: C2, s: startFor(C2, v), anchor: v };
  render();
}
new ResizeObserver(relayoutSoon).observe(stage);

/* ================= Misc ================= */
let toastTimer;
/* ================= First-launch welcome and sharing ================= */
// A new device (no saved place or settings yet) gets a short tour once. Settings can show it again.
const firstRun = !store.get('welcomed', false) && localStorage.getItem(PREFIX + 'pos') === null && localStorage.getItem(PREFIX + 'settings') === null;
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (!$('welcome').hidden) installText(); });
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installText() {
  const t = $('wInstallText'), b = $('wInstallBtn');
  b.hidden = !installEvt;
  t.textContent = installEvt ? 'Install Charis so it opens like an app, full screen, even offline.'
    : isIOS ? 'In Safari, tap the Share button, then “Add to Home Screen”. Charis then opens like an app, even offline.'
    : 'In Chrome, tap the ⋮ menu, then “Install app” or “Add to Home screen”. Charis then opens like an app, even offline.';
}
function openWelcome() {
  const w = $('welcome'), track = $('wTrack');
  // Already installed: no need for the last slide.
  $('wInstall').hidden = installed.matches;
  const slides = [...track.children].filter(el => !el.hidden);
  $('wDots').innerHTML = slides.map(() => '<i></i>').join('');
  installText();
  w.hidden = false; track.scrollLeft = 0; mark();
  setTimeout(() => $('wNext').focus(), 50);
  function at() { return Math.round(track.scrollLeft / track.clientWidth); }
  function mark() {
    const i = at();
    [...$('wDots').children].forEach((d, k) => d.classList.toggle('on', k === i));
    $('wNext').textContent = i >= slides.length - 1 ? 'Start reading' : 'Next';
  }
  track.onscroll = () => requestAnimationFrame(mark);
  const done = () => { w.hidden = true; store.set('welcomed', true); };
  $('wNext').onclick = () => {
    const i = at();
    if (i >= slides.length - 1) return done();
    track.scrollTo({ left: (i + 1) * track.clientWidth, behavior: reduced.matches ? 'auto' : 'smooth' });
  };
  $('wSkip').onclick = done;
  $('wInstallBtn').onclick = async () => {
    if (!installEvt) return;
    installEvt.prompt();
    try { await installEvt.userChoice; } catch {}
    installEvt = null; installText();
  };
  w.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); done(); } };
}
$('tourBtn').onclick = () => { closeSheets(true); openWelcome(); };
$('shareBtn').onclick = async () => {
  const url = 'https://matthewmarshall14-cpu.github.io/Charis/';
  const data = { title: 'Charis', text: 'Charis: a Bible app that reads like a book.', url };
  try {
    if (navigator.share) return await navigator.share(data);
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { prompt('Copy this link:', url); }
};
if (firstRun) setTimeout(openWelcome, 400);
store.set('welcomed', store.get('welcomed', false) || !firstRun);

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200); }

if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window) {
  try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch {}
}

/* ================= Start ================= */
Promise.all([applyLook(), document.fonts ? document.fonts.ready : null]).then(() => {
  L = computeLayout();
  if (!translations().some(t => t.id === S.pos.t)) S.pos.t = 'bsb';
  // A link such as ?go=58.1.17 (from the home-screen widget) opens that verse: book index, chapter, verse.
  const go = (new URLSearchParams(location.search).get('go') || '').split('.').map(Number);
  if (go.length === 3 && BOOKS[go[0]] && go[1] >= 1 && go[1] <= BOOKS[go[0]].chapters && go[2] >= 1) {
    try { history.replaceState(history.state, '', location.pathname); } catch {}
    S.pos.b = go[0]; S.pos.c = go[1]; S.pos.v = go[2];
  }
  goTo(S.pos.b, S.pos.c, S.pos.v, S.pos.t);
});
}
