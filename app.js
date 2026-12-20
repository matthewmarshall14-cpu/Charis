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
  pager: true, immersive: false, menus: 'auto', drawer: 'classic', keys: { nlt: '', ab: '' }, abBibles: [] };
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
  let verses, attrib;
  if (tr.id === 'nlt') {
    const q = new URLSearchParams({ ref: `${bk.name.replace(/ /g, '')}.${c}`, version: 'NLT', key });
    const r = await fetch('https://api.nlt.to/api/passages?' + q);
    if (!r.ok) throw new Error('The NLT service answered ' + r.status);
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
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
  }
  const v = { verses, attrib };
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
    sig: [W, H, spread, imm, S.set.size, S.set.lead, S.set.font, S.set.flow, fontGen].join() };
}

/* ================= Chapters → pages ================= */
const ICON_NOTE = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
const ICON_BM = '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>';
function chapterHTML(t, b, c, txt) {
  const bk = BOOKS[b];
  let h = `<div class="ch-head"><span class="bk">${esc(bk.name)} ${c}</span></div>`;
  const spans = txt.verses.map((tx, i) => {
    if (!tx) return '';
    const v = i + 1, k = `${b}.${c}.${v}`, hl = S.ann.hl[k];
    const mk = (S.ann.notes[k] ? `<span class="mk" data-note="${k}">${ICON_NOTE}</span>` : '') + (S.ann.bm[k] ? `<span class="mk bm">${ICON_BM}</span>` : '');
    return `<span class="v${hl ? ' hl-' + hl.c : ''}" data-v="${v}"><sup>${v}</sup>${esc(tx)}${mk}</span>${S.set.flow === 'para' ? ' ' : ''}`;
  }).join('');
  h += S.set.flow === 'para' ? `<p>${spans}</p>` : spans;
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
  el.className = 'page ' + side + (blank ? ' blank' : '');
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
  view = { C, s: startFor(C, v) };
  render(); prefetch();
  S.hist = [{ b, c }, ...S.hist.filter(h => h.b !== b || h.c !== c)].slice(0, 40);
  store.set('hist', S.hist);
  if (flash && v > 1) { S.sel = new Set([v]); applySel(); showBar(); }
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
  $('verseBar').hidden = false;
}
function hideBar() { $('verseBar').hidden = true; }
function refreshChapter() {
  const C = view.C, txt = peekText(C.t, C.b, C.c); if (!txt) return;
  chapCache.delete(C.key);
  const C2 = buildChapter(C.t, C.b, C.c, txt);
  view = { C: C2, s: Math.min(view.s, lastStart(C2)) };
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
let drOpen = null;
const drawerOpen = () => document.body.classList.contains('drawer-open');
function openDrawer(books) {
  closeSheets(true); clearSel();
  drOpen = null;
  renderDrawer();
  document.body.classList.add('drawer-open'); drawer.inert = false; $('menuBtn').setAttribute('aria-expanded', 'true');
  // From the reference at the top: straight to the books, the current one in view. From the menu button: the menu first.
  if (books) drawer.querySelector('.dr-book.here')?.scrollIntoView({ block: 'center' }); else drawer.scrollTop = 0;
  spyTabs();
  try { if (!history.state?.sheet) history.pushState({ sheet: 1 }, ''); } catch {}
}
function closeDrawer(silent) {
  if (!drawerOpen()) return;
  document.body.classList.remove('drawer-open'); drawer.inert = true; $('menuBtn').setAttribute('aria-expanded', 'false');
  if (!silent) try { if (history.state?.sheet) history.back(); } catch {}
}
// One list of all 66 books, Old Testament then New, as in the ESV app; a tap on a book opens its chapters under it.
function renderDrawer() {
  const cur = view ? view.C : { b: S.pos.b, c: S.pos.c };
  const chapters = b => `<div class="dr-ch" role="group" aria-label="${esc(b.name)} chapters">` +
    Array.from({ length: b.chapters }, (_, i) => `<button data-b="${b.i}" data-c="${i + 1}"${b.i === cur.b && i + 1 === cur.c ? ' class="here" aria-current="true"' : ''}>${i + 1}</button>`).join('') + '</div>';
  $('drBooks').innerHTML = BOOKS.map(b => (b.i === 39 ? '<hr class="dr-div">' : '') +
    `<button class="dr-book${b.i === drOpen ? ' open' : ''}${b.i === cur.b ? ' here' : ''}" data-b="${b.i}" aria-expanded="${b.i === drOpen}">` +
    `<i class="cat-${b.cat}" title="${esc(CATS[b.cat].label)}"></i>${esc(b.name)}</button>` + (b.i === drOpen ? chapters(b) : '')).join('');
}
// Where a part of the list sits in the menu's own scrolling.
const drTop = el => el.getBoundingClientRect().top - drawer.getBoundingClientRect().top + drawer.scrollTop;
// The underline slides from Old to New Testament as the New Testament comes up under the tabs.
function spyTabs() {
  const tabs = drawer.querySelector('.dr-tabs'), div = drawer.querySelector('.dr-div'); if (!div) return;
  const line = drawer.scrollTop + tabs.offsetHeight, nt = drTop(div), run = 160;
  let p = Math.min(1, Math.max(0, (line - (nt - run)) / run));
  if (drawer.scrollTop + drawer.clientHeight >= drawer.scrollHeight - 2 && drTop(tabs) - drawer.scrollTop <= 1 && line > nt - run) p = 1;
  tabs.style.setProperty('--p', p.toFixed(3));
  tabs.querySelectorAll('[data-t]').forEach((t, i) => { const on = (p >= .5) === (i === 1); t.classList.toggle('on', on); t.setAttribute('aria-selected', on); });
}
drawer.addEventListener('scroll', spyTabs, { passive: true });
drawer.querySelector('.dr-tabs').onclick = e => {
  const t = e.target.closest('[data-t]'); if (!t) return;
  const tabs = drawer.querySelector('.dr-tabs'), b = drawer.querySelector(`.dr-book[data-b="${t.dataset.t}"]`);
  const to = t.dataset.t === '0' ? drTop($('drBooks')) - tabs.offsetHeight : drTop(b) - tabs.offsetHeight - 8;
  drawer.scrollTo({ top: to, behavior: reduced.matches ? 'auto' : 'smooth' });
};
$('drBooks').onclick = e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.c) { closeDrawer(); return goTo(+t.dataset.b, +t.dataset.c); }
  const b = +t.dataset.b;
  drOpen = drOpen === b ? null : b;
  renderDrawer();
  const ch = $('drBooks').querySelector('.dr-ch');
  if (ch) {
    // Keep the book's name in view under the tabs, with as many chapters below it as fit.
    const head = $('drBooks').querySelector('.dr-book.open'), tabsH = drawer.querySelector('.dr-tabs').offsetHeight;
    const top = drTop(head) - tabsH - 4, bottom = drTop(ch) + ch.offsetHeight + 12 - drawer.clientHeight;
    const to = Math.min(top, Math.max(drawer.scrollTop, bottom));
    if (to !== drawer.scrollTop) drawer.scrollTo({ top: to, behavior: reduced.matches ? 'auto' : 'smooth' });
  }
  spyTabs();
};
drawer.querySelector('.dr-menu').onclick = e => {
  const g = e.target.closest('[data-go]')?.dataset.go; if (!g) return;
  if (['hist', 'bm', 'notes', 'hl'].includes(g)) { libTab = g; return openSheet('lib'); }
  if (g === 'backup') { openSheet('settings'); return setTimeout(() => $('dataHead').scrollIntoView({ block: 'start' }), 60); }
  openSheet(g);
};
$('appScrim').onclick = () => closeDrawer();
// Swipe the menu (or the pushed-aside page) to the left to close it.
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
  $('sPager').checked = S.set.pager; $('sImm').checked = S.set.immersive;
  $('kNlt').value = S.set.keys.nlt; $('kAb').value = S.set.keys.ab;
  renderAb();
}
const bindSet = (id, k, num) => $(id).addEventListener('input', () => {
  S.set[k] = num ? +$(id).value : $(id).value; saveSet(); applyLook(); relayoutSoon();
});
bindSet('sTheme', 'theme'); bindSet('sMenus', 'menus'); bindSet('sDrawer', 'drawer'); bindSet('sSize', 'size', 1); bindSet('sLead', 'lead', 1);
bindSet('sFlow', 'flow'); bindSet('sLayout', 'layout'); bindSet('sTurn', 'turn');
for (const [id, k] of [['sPager', 'pager'], ['sImm', 'immersive']])
  $(id).addEventListener('change', () => { S.set[k] = $(id).checked; saveSet(); applyChrome(); if (k === 'immersive') enterFullscreen(); });
// Which bars are on screen. The stage is resized by the layout, and the ResizeObserver repaginates it.
function applyChrome() {
  const cl = document.body.classList;
  cl.toggle('no-pager', !S.set.pager);
  cl.toggle('immersive', !!S.set.immersive);
  if (!S.set.immersive) showTopBar(false);
  if (L) relayoutSoon(); // not on first load: the opening layout reads these settings itself
}
// The installed app keeps the phone's status and navigation bars hidden. The manifest asks for
// full screen at launch; where the phone brings the bars back (for example after leaving the app
// and returning), the next tap hides them again, since browsers allow that only in answer to a tap.
// In an ordinary browser tab this happens only in immersive mode.
const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)');
function enterFullscreen() {
  const d = document.documentElement;
  if (document.fullscreenElement || !d.requestFullscreen || !(installed.matches || S.set.immersive)) return;
  d.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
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
$('aboutText').textContent = 'Charis. BSB text: Berean Standard Bible, public domain. KJV and ASV: public domain.';

/* ================= Relayout ================= */
let relayoutTimer;
function relayoutSoon() { clearTimeout(relayoutTimer); relayoutTimer = setTimeout(relayout, 120); }
function relayout() {
  const next = computeLayout();
  if (L && next.sig === L.sig) return;
  L = next; chapCache = new Map();
  if (!view) return;
  const C = view.C, v = firstVerse(C, view.s);
  const txt = peekText(C.t, C.b, C.c);
  const C2 = txt ? buildChapter(C.t, C.b, C.c, txt) : buildChapter(C.t, C.b, C.c, null, new Error('Reload this chapter.'));
  view = { C: C2, s: startFor(C2, v) };
  render();
}
new ResizeObserver(relayoutSoon).observe(stage);

/* ================= Misc ================= */
let toastTimer;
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
