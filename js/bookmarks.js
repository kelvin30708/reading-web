// Bookmarks (書籤): stick a coloured, optionally labelled ribbon on the page you are reading, jump back later.
// Data: store.data.bookmarks = [{ id, doc, c, s, q, tq, sec, color, label, created, mt }]
//   c = anchor id of the text block (b12, b12-zh) or PDF page (p7); s = character offset inside it, so the place
//   survives reflow (360 / 412 / 1440, 直排 / 橫排, text size). tq = first characters of the 墨書 page, to find the page again.
import { store, uid } from './store.js';
import { t, uiLang } from './i18n.js';
import { rangeToParts, containerText, tidyCJK } from './anchor.js';

export const BM_COLORS = ['shu', 'kin', 'matsu', 'ai', 'sakura', 'sumi'];
const NAME = { shu: 'bmShu', kin: 'bmKin', matsu: 'bmMatsu', ai: 'bmAi', sakura: 'bmSakura', sumi: 'bmSumi' };
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hanOnly = s => String(s || '').replace(/[^\u3400-\u9fff]/g, '');
const num = a => +String(a).replace(/^[a-z]+/i, '').replace(/-.*$/, '') || 0;
const RIBBON = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path class="rb-shape" d="M5 2.6h8v12.6l-4-3.1-4 3.1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';

let pending = null;       // a jump to another text, finished once that reader has opened

export function bmList() { return (store.data.bookmarks ||= []); }
export function bmCount(doc) { return bmList().filter(b => b.doc === doc).length; }
const cmp = (a, b) => (num(a.c) - num(b.c)) || ((a.s || 0) - (b.s || 0)) || (a.created - b.created);

export function setupBookmarks(R, ctx) {
  let pop = null, scrim = null, scope = 'doc', editing = null, openedBy = null;
  const { toast, announce, docName } = ctx;
  const reader = $('.reader');
  const mine = () => bmList().filter(b => b.doc === R.id).sort(cmp);
  const bar = () => $('.rbar').getBoundingClientRect().bottom;
  const byAnchor = c => R.root.querySelector('[data-anchor="' + c + '"]') || R.root.querySelector('[data-anchor^="' + c + '-"]');
  const when = ts => { const d = new Date(ts), y = d.getFullYear() !== new Date().getFullYear(); return d.toLocaleDateString(uiLang() === 'en' ? 'en' : 'zh-Hant', y ? { year: 'numeric', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' }); };
  const snip = (s, n = 28) => tidyCJK(String(s || '').replace(/\s+/g, ' ')).trim().slice(0, n);

  // ---------- where am I? ----------
  const sectionOf = anchor => {
    if (R.kind !== 'text') return '';
    let cur = '';
    for (const c of R.containers()) { if (c.tagName === 'H3') cur = c.textContent.split('『')[0].trim(); if (c.dataset.anchor === anchor || c.dataset.anchor.startsWith(anchor + '-')) return cur; }
    return cur;
  };
  const caretAt = (x, y) => {
    if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
    const p = document.caretPositionFromPoint?.(x, y); if (!p) return null;
    const r = document.createRange(); r.setStart(p.offsetNode, p.offset); r.collapse(true); return r;
  };
  const posFromCaret = r => {
    if (!r) return null;
    const n = r.startContainer, el = n.nodeType === 1 ? n : n.parentElement, c = el?.closest?.('[data-anchor]');
    if (!c || !R.root.contains(c) || c.closest('.ink')) return null;
    const rg = document.createRange(); rg.setStart(r.startContainer, r.startOffset); rg.setEnd(c, c.childNodes.length);
    const part = rangeToParts(rg, R.root).find(p => p.c === c.dataset.anchor);
    return { c: c.dataset.anchor, s: part ? part.s : 0 };
  };
  // the first character at the top of the page (horizontal) or at the start of the right-most column (直排)
  function textPos() {
    const d = R.vdoc && R.vdoc();
    const tries = [];
    if (d) {
      const dr = d.getBoundingClientRect(), cs = getComputedStyle(d), y = Math.max(dr.top + parseFloat(cs.paddingTop), bar()) + 12;
      for (let x = dr.right - parseFloat(cs.paddingRight) - 6; x > dr.left + 12; x -= 12) tries.push([x, y]);
    } else {
      const doc = $('.doc', R.root), dr = doc.getBoundingClientRect(), cs = getComputedStyle(doc), x = dr.left + parseFloat(cs.paddingLeft) + 10;
      for (let y = bar() + 26; y < Math.min(innerHeight - 20, bar() + 340); y += 12) tries.push([x, y]);
    }
    for (const [x, y] of tries) { const p = posFromCaret(caretAt(x, y)); if (p) return p; }
    const all = R.containers().filter(c => !c.closest('.ink'));
    const vis = all.find(c => { const r = c.getBoundingClientRect(); return d ? (r.right > 0 && r.left < innerWidth && r.width) : (r.bottom > bar() && r.top < innerHeight && r.height); });
    return vis ? { c: vis.dataset.anchor, s: 0 } : (all[0] ? { c: all[0].dataset.anchor, s: 0 } : null);
  }
  function pdfPos() {
    const top = bar() + 24, pg = $$('.page', R.root).find(p => p.getBoundingClientRect().bottom > top); if (!pg) return null;
    const c = 'p' + pg.dataset.page, tl = pg.querySelector('.textLayer');
    let s = 0;
    if (tl && pg.getBoundingClientRect().top < top) {
      let acc = 0;
      for (const n of tl.querySelectorAll('span')) { const tx = n.textContent || ''; if (!tx) continue; const r = n.getBoundingClientRect(); if (r.bottom > top && r.height) { s = acc; break; } acc += tx.length; s = acc; }
    }
    return { c, s };
  }
  function dlgPos() {
    const D = R.dlg, i = D.idx, tr = i >= 0 ? D.turns[i] : null, b = tr ? tr[2] : 0;
    return { c: 'b' + b, s: 0, tq: tr ? hanOnly(tr[1]).slice(0, 14) : '', q: tr ? snip(tr[1].replace(/\n/g, '')) : '' };
  }
  function here() {
    // the sheet and its scrim sit over the page: take them out of hit-testing while we look at what is underneath
    const cover = [scrim, pop].filter(Boolean); cover.forEach(e => { e.style.visibility = 'hidden'; });
    let p; try { p = R.mode === 'dlg' && R.dlg ? dlgPos() : (R.kind === 'pdf' ? pdfPos() : textPos()); } finally { cover.forEach(e => { e.style.visibility = ''; }); }
    if (!p) return null;
    if (p.q == null) { const el = byAnchor(p.c); p.q = el ? snip(containerText(el).slice(p.s)) : ''; if (!p.q && el) p.q = snip(containerText(el)); }
    return p;
  }
  const whereText = p => R.kind === 'pdf' ? t('bmPage', { n: num(p.c) }) : (sectionOf(p.c) || '');

  // ---------- ribbons on the page ----------
  const flagLabel = b => (b.label || b.q || '') ;
  function mkFlag(b) {
    const f = document.createElement('span');
    f.className = 'bm-flag bm-c-' + b.color; f.dataset.id = b.id; f.setAttribute('role', 'button'); f.tabIndex = 0; f.contentEditable = 'false';
    f.setAttribute('aria-label', t('bmFlagAria', { name: flagLabel(b) || t('bmTitle') })); f.title = flagLabel(b) || t('bmTitle');
    return f;
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => scheduleLayout()) : null;
  let tmLay = 0;
  const scheduleLayout = () => { cancelAnimationFrame(tmLay); tmLay = requestAnimationFrame(layoutFlags); };
  function clearFlags() { ro?.disconnect(); for (const f of $$('.bm-flag:not(.bm-stage)', R.root)) f.remove(); }
  function placeFlag(b) {
    if (R.kind === 'pdf') {
      const pg = $('.page[data-page="' + num(b.c) + '"]', R.root); if (!pg) return;
      const f = mkFlag(b); f.classList.add('bm-pg'); const k = $$('.bm-flag', pg).length; f.style.setProperty('--k', k); pg.appendChild(f); return;
    }
    const el = byAnchor(b.c); if (!el) return;
    const f = mkFlag(b); f.dataset.s = b.s || 0; el.insertBefore(f, el.firstChild); ro?.observe(el);
  }
  // the ribbon sits beside the line (橫排) or above the column (直排) that holds the bookmarked character
  function layoutFlags() {
    if (R.dead) return;
    const seen = new Map();
    for (const f of $$('.bm-flag:not(.bm-pg):not(.bm-stage)', R.root)) {
      const host = f.parentElement; if (!host) continue;
      const hr = host.getBoundingClientRect(); if (!hr.width && !hr.height) continue;
      const rg = rangeAt(host, +f.dataset.s || 0), cr = rg && rg.getClientRects()[0];
      const vert = !!host.closest('.doc.vertical');
      if (!cr) { f.style.removeProperty('top'); f.style.removeProperty('right'); continue; }
      // ribbons on the very same line / column fan out a little so every colour stays visible
      const key = vert ? Math.round(cr.right) : Math.round(cr.top), k = seen.get(host) || {}; const n = k[key] = (k[key] || 0) + 1; seen.set(host, k);
      if (vert) { f.style.right = Math.round(hr.right - cr.right - 4 + (n - 1) * 14) + 'px'; f.style.left = 'auto'; f.style.removeProperty('top'); }
      else { f.style.top = Math.round(cr.top - hr.top + (n - 1) * 14) + 'px'; f.style.removeProperty('right'); f.style.removeProperty('left'); }
    }
    updateBtn();
  }
  const sig = () => mine().map(b => [b.id, b.c, b.s, b.color, b.label || ''].join(':')).join('|');
  let flagSig = null, applying = false;
  function flagsOk() {
    if (flagSig !== sig()) return false;
    for (const b of mine()) { const host = R.kind === 'pdf' ? $('.page[data-page="' + num(b.c) + '"]', R.root) : byAnchor(b.c); if (host && !host.querySelector('.bm-flag[data-id="' + b.id + '"]')) return false; }
    return true;
  }
  function syncFlags(force) {
    if (R.dead || applying || (!force && flagsOk())) { updateBtn(); return; }
    applying = true;
    try { clearFlags(); for (const b of mine()) placeFlag(b); flagSig = sig(); layoutFlags(); } finally { applying = false; }
    stageFlag(); updateBtn();
  }
  // 墨書: one ribbon at the top edge while the shown page has a bookmark
  let stageEl = null;
  function stageFlag() {
    if (R.mode !== 'dlg' || !R.dlg) { stageEl?.remove(); stageEl = null; return; }
    const D = R.dlg, i = D.idx, tr = i >= 0 ? D.turns[i] : null, b = tr ? tr[2] : 0, key = tr ? hanOnly(tr[1]).slice(0, 14) : '';
    const hit = mine().filter(x => num(x.c) === b && (!x.tq || !key || x.tq === key || hanOnly(tr?.[1] || '').includes(x.tq)));
    const stage = $('#dlgStage'); if (!stage) return;
    if (!hit.length) { stageEl?.remove(); stageEl = null; return; }
    if (!stageEl) { stageEl = document.createElement('div'); stageEl.className = 'bm-stagebox'; stage.appendChild(stageEl); }
    stageEl.innerHTML = hit.map((x, k) => '<button type="button" class="bm-flag bm-stage bm-c-' + x.color + '" style="--k:' + k + '" data-id="' + x.id + '" aria-label="' + esc(t('bmFlagAria', { name: flagLabel(x) || t('bmTitle') })) + '" title="' + esc(flagLabel(x) || t('bmTitle')) + '"></button>').join('');
  }
  const mo = new MutationObserver(() => { if (!applying && !flagsOk()) syncFlags(); });
  mo.observe(R.root, { childList: true, subtree: true });
  R.cleanup.push(() => { mo.disconnect(); pop?.remove(); scrim?.remove(); });

  // ---------- the reader-bar button ----------
  const btns = () => $$('#bmBtn, #tabBm');
  function updateBtn() {
    let on = null;
    if (R.mode === 'dlg') on = stageEl ? mine().find(b => b.id === stageEl.firstElementChild?.dataset.id) : null;
    else {
      const top = bar();
      for (const f of $$('.bm-flag:not(.bm-stage)', R.root)) { const r = f.getBoundingClientRect(); if (r.width && r.bottom > top && r.top < innerHeight && r.right > 0 && r.left < innerWidth) { on = mine().find(b => b.id === f.dataset.id); break; } }
    }
    for (const b of btns()) { b.classList.toggle('has', !!on); if (on) b.style.setProperty('--bmc', 'var(--bm-' + on.color + ')'); else b.style.removeProperty('--bmc'); b.setAttribute('aria-pressed', String(!!on)); }
    $$('.bm-n').forEach(n => { const c = mine().length; n.textContent = c ? String(c) : ''; });
  }
  const tick = () => { let tm = 0; return () => { clearTimeout(tm); tm = setTimeout(() => { if (!R.dead) updateBtn(); }, 120); }; };
  const onScroll = tick();
  document.addEventListener('scroll', onScroll, { capture: true, passive: true }); R.cleanup.push(() => document.removeEventListener('scroll', onScroll, true));

  // ---------- jumping ----------
  const rangeAt = (el, s) => {
    const tn = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) tn.push(n);
    let a = 0; const total = tn.reduce((x, y) => x + y.data.length, 0); s = Math.max(0, Math.min(s, Math.max(0, total - 1)));
    for (const x of tn) { const e = a + x.data.length; if (s < e) { const r = document.createRange(); r.setStart(x, s - a); r.setEnd(x, s - a + 1); return r; } a = e; }
    return null;
  };
  const raf2 = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  async function go(b, { quiet = false } = {}) {
    if (b.doc !== R.id) { pending = { doc: b.doc, id: b.id }; closePop(); location.hash = '#/read/' + encodeURIComponent(b.doc); return; }
    closePop();
    if (R.mode === 'dlg' && R.dlg) {
      const D = R.dlg, bl = num(b.c), tt = D.turns;
      let i = b.tq ? tt.findIndex(x => x[2] === bl && hanOnly(x[1]).slice(0, 14) === b.tq) : -1;
      if (i < 0 && b.tq) i = tt.findIndex(x => x[2] === bl && hanOnly(x[1]).includes(b.tq));
      if (i < 0) i = tt.findIndex(x => x[2] >= bl);
      D.open(Math.max(0, i), 'fade'); setTimeout(stageFlag, 80); return;
    }
    if (R.mode === 'dlg' && R.toReading) { R.toReading(); await raf2(); }
    const d = R.vdoc && R.vdoc();
    if (R.kind === 'pdf') {
      const pg = $('.page[data-page="' + num(b.c) + '"]', R.root); if (!pg) return;
      scrollTo(0, scrollY + pg.getBoundingClientRect().top - bar() - 8);
      await R.renderPage(num(b.c)); if (R.dead) return;
      const tl = pg.querySelector('.textLayer'), r = tl && b.s > 0 ? rangeAt(tl, b.s) : null;
      const rr = r && r.getClientRects()[0];
      scrollTo(0, scrollY + (rr ? rr.top : pg.getBoundingClientRect().top) - bar() - (rr ? 24 : 8));
      pulse(b); return;
    }
    const el = byAnchor(b.c); if (!el) { if (!quiet) toast(t('bmGone')); return; }
    const r = rangeAt(el, b.s || 0), rr = (r && r.getClientRects()[0]) || el.getBoundingClientRect();
    if (d) { const dr = d.getBoundingClientRect(); d.scrollLeft += rr.right - (dr.right - parseFloat(getComputedStyle(d).paddingRight)); }
    else scrollTo(0, scrollY + rr.top - bar() - 24);
    el.classList.add('flash-sec'); setTimeout(() => el.classList.remove('flash-sec'), 1400);
    pulse(b); R.markToc?.(); R.edge?.(); setTimeout(updateBtn, 60);
  }
  function pulse(b) { const f = $('.bm-flag[data-id="' + b.id + '"]', R.root); if (f) { f.classList.remove('bm-pulse'); void f.offsetWidth; f.classList.add('bm-pulse'); setTimeout(() => f.classList.remove('bm-pulse'), 1800); } setTimeout(updateBtn, 80); }
  R.bookmarks = { list: mine, go, here, add: (o) => add(o), sync: syncFlags };

  // ---------- add / edit / remove ----------
  const st = store.data.settings;
  const lastColor = () => (BM_COLORS.includes(st.bmColor) ? st.bmColor : 'shu');
  function add({ color, label } = {}) {
    const p = here(); if (!p) { toast(t('bmNoPlace')); return null; }
    const b = { id: uid(), doc: R.id, c: p.c, s: p.s || 0, q: p.q || '', sec: whereText(p), color: BM_COLORS.includes(color) ? color : lastColor(), label: String(label || '').trim().slice(0, 40), created: Date.now() };
    if (p.tq) b.tq = p.tq;
    store.touch(b); bmList().push(b); st.bmColor = b.color;
    if (!store.save()) { bmList().pop(); toast(t('bmNotSaved')); return null; }
    syncFlags(true); announce(t('bmAdded')); return b;
  }
  function update(id, patch) {
    const b = bmList().find(x => x.id === id); if (!b) return;
    if (patch.color && BM_COLORS.includes(patch.color)) b.color = patch.color;
    if (patch.label != null) b.label = String(patch.label).trim().slice(0, 40);
    store.touch(b); store.save(); syncFlags(true);
  }
  function remove(id) {
    const i = bmList().findIndex(x => x.id === id); if (i < 0) return;
    const [b] = bmList().splice(i, 1); store.tomb(id); store.save(); syncFlags(true); renderList();
    toast(t('bmRemoved'), { label: t('bmUndo'), fn: () => { delete store.data.deleted[b.id]; b.mt = Date.now(); bmList().push(b); store.save(); syncFlags(true); if (pop && !pop.hidden) renderList(); } });
  }
  R.bookmarks.update = update; R.bookmarks.remove = remove;

  // ---------- the popover / sheet ----------
  const palette = (name, cur) => '<div class="bm-pal" role="radiogroup" aria-label="' + esc(t('bmColor')) + '">' + BM_COLORS.map(c => '<button type="button" role="radio" class="bm-sw bm-c-' + c + '" data-c="' + c + '" aria-checked="' + (c === cur) + '" aria-label="' + esc(t(NAME[c])) + '" title="' + esc(t(NAME[c])) + '"></button>').join('') + '</div>';
  function build() {
    scrim = document.createElement('div'); scrim.className = 'bm-scrim'; scrim.hidden = true; scrim.onclick = closePop;
    pop = document.createElement('div'); pop.className = 'bm-pop'; pop.id = 'bmPop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-labelledby', 'bmH'); pop.tabIndex = -1;
    pop.innerHTML = '<div class="bm-head"><h4 id="bmH">' + esc(t('bmTitle')) + '</h4><div class="bm-scope seg" role="group" aria-label="' + esc(t('bmScope')) + '"><button type="button" data-sc="doc" aria-pressed="true">' + esc(t('bmThis')) + '</button><button type="button" data-sc="all" aria-pressed="false">' + esc(t('bmAll')) + '</button></div><button type="button" class="bm-x" aria-label="' + esc(t('bmClose')) + '">✕</button></div>'
      + '<form class="bm-new" id="bmNew"><p class="bm-where" id="bmWhere"></p><div class="bm-palrow"></div><div class="bm-row"><input class="field bm-in" id="bmLabel" type="text" maxlength="40" enterkeyhint="done" autocomplete="off" placeholder="' + esc(t('bmLabelPh')) + '" aria-label="' + esc(t('bmLabel')) + '"><button class="btn primary bm-add" type="submit">' + esc(t('bmAdd')) + '</button></div></form>'
      + '<ul class="bm-list" id="bmList"></ul>';
    (reader || document.body).appendChild(scrim); (reader || document.body).appendChild(pop);
    pop.querySelector('.bm-x').onclick = closePop;
    $$('.bm-scope button', pop).forEach(b => b.onclick = () => { scope = b.dataset.sc; $$('.bm-scope button', pop).forEach(x => x.setAttribute('aria-pressed', String(x === b))); renderList(); });
    pop.querySelector('.bm-new').addEventListener('click', e => { const sw = e.target.closest('.bm-sw'); if (!sw) return; st.bmColor = sw.dataset.c; $$('.bm-sw', pop.querySelector('.bm-new')).forEach(x => x.setAttribute('aria-checked', String(x === sw))); });
    pop.querySelector('.bm-new').addEventListener('submit', e => {
      e.preventDefault(); const inp = $('#bmLabel', pop);
      const b = add({ color: st.bmColor, label: inp.value }); if (!b) return;
      inp.value = ''; scope = 'doc'; $$('.bm-scope button', pop).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.sc === 'doc'))); renderList(b.id);
    });
    pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closePop(true); } });
    pop.addEventListener('click', onListClick);
    pop.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.bm-edin')) { e.preventDefault(); const li = e.target.closest('.bm-item'); saveEdit(li); } });
  }
  function renderWhere() {
    const w = $('#bmWhere', pop); if (!w) return; const p = here();
    w.innerHTML = p ? '<span class="bm-here">' + esc(t('bmHere')) + '</span> ' + esc([whereText(p), p.q].filter(Boolean).join(' · ')) : '';
  }
  function renderList(flashId) {
    const ul = $('#bmList', pop); if (!ul) return;
    const all = scope === 'all', rows = (all ? bmList().slice().sort((a, b) => (a.doc === R.id ? 0 : 1) - (b.doc === R.id ? 0 : 1) || a.doc.localeCompare(b.doc) || cmp(a, b)) : mine());
    $('.bm-head h4', pop).innerHTML = esc(t('bmTitle')) + ' <span class="bm-count">' + mine().length + '</span><span class="bm-doc">' + esc(docName(R.id)) + '</span>';
    ul.innerHTML = rows.length ? rows.map(b => {
      const lab = b.label, sn = b.q || '', meta = [all ? docName(b.doc) : '', b.sec || (b.c[0] === 'p' ? t('bmPage', { n: num(b.c) }) : ''), when(b.created)].filter(Boolean).join(' · ');
      return '<li class="bm-item bm-c-' + b.color + (b.id === flashId ? ' bm-new-row' : '') + '" data-id="' + b.id + '"><div class="bm-line"><button type="button" class="bm-go"><i class="bm-chip" aria-hidden="true"></i><span class="bm-txt"><span class="bm-lab">' + esc(lab || sn || t('bmUntitled')) + '</span>' + (lab && sn ? '<span class="bm-sn">' + esc(sn) + '</span>' : '') + '<span class="bm-meta">' + esc(meta) + '</span></span></button>'
        + '<button type="button" class="bm-ed" aria-label="' + esc(t('bmEdit')) + '" title="' + esc(t('bmEdit')) + '">✎</button><button type="button" class="bm-rm" aria-label="' + esc(t('bmRemove')) + '" title="' + esc(t('bmRemove')) + '">✕</button></div>'
        + (editing === b.id ? '<div class="bm-editor">' + palette('', b.color) + '<div class="bm-row"><input class="field bm-edin" type="text" maxlength="40" value="' + esc(b.label || '') + '" placeholder="' + esc(t('bmLabelPh')) + '" aria-label="' + esc(t('bmLabel')) + '"><button type="button" class="btn small primary bm-sv">' + esc(t('bmSave')) + '</button><button type="button" class="btn small ghost bm-cx">' + esc(t('bmCancel')) + '</button></div></div>' : '') + '</li>';
    }).join('') : '<li class="bm-empty">' + esc(t('bmEmpty')) + '</li>';
    if (flashId) setTimeout(() => $('.bm-item[data-id="' + flashId + '"]', pop)?.scrollIntoView({ block: 'nearest' }), 30);
    if (editing) setTimeout(() => $('.bm-edin', pop)?.focus({ preventScroll: true }), 30);
  }
  function saveEdit(li) {
    if (!li) return; const id = li.dataset.id, cur = $('.bm-sw[aria-checked=true]', li)?.dataset.c, lab = $('.bm-edin', li).value;
    editing = null; update(id, { color: cur, label: lab }); renderList(id);
  }
  function onListClick(e) {
    const li = e.target.closest('.bm-item'); if (!li) return; const id = li.dataset.id, b = bmList().find(x => x.id === id); if (!b) return;
    if (e.target.closest('.bm-go')) return go(b);
    if (e.target.closest('.bm-rm')) { editing = null; return remove(id); }
    if (e.target.closest('.bm-ed')) { editing = editing === id ? null : id; return renderList(); }
    const sw = e.target.closest('.bm-sw'); if (sw && li.querySelector('.bm-editor')) { $$('.bm-sw', li).forEach(x => x.setAttribute('aria-checked', String(x === sw))); return; }
    if (e.target.closest('.bm-sv')) return saveEdit(li);
    if (e.target.closest('.bm-cx')) { editing = null; return renderList(); }
  }
  function openPop(by, focusId) {
    if (!pop) build();
    openedBy = by || null; scope = 'doc'; editing = focusId || null; $$('.bm-scope button', pop).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.sc === 'doc')));
    $('.bm-palrow', pop).innerHTML = palette('', lastColor());
    reader?.classList.toggle('bm-vert', !!(R.vdoc && R.vdoc()) && R.mode !== 'dlg');
    renderWhere(); renderList(); scrim.hidden = false; pop.hidden = false; btns().forEach(b => b.setAttribute('aria-expanded', 'true'));
    requestAnimationFrame(() => pop.classList.add('open'));
    if (!focusId) $('.bm-add', pop).focus({ preventScroll: true });
    if (focusId) setTimeout(() => $('.bm-item[data-id="' + focusId + '"]', pop)?.scrollIntoView({ block: 'nearest' }), 40);
  }
  function closePop(refocus) {
    if (!pop || pop.hidden) return; pop.classList.remove('open'); pop.hidden = true; scrim.hidden = true; editing = null;
    btns().forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (refocus === true) (openedBy && openedBy.isConnected ? openedBy : $('#bmBtn'))?.focus?.({ preventScroll: true });
  }
  R.bookmarks.open = openPop; R.bookmarks.close = closePop;
  const onWhere = () => { if (pop && !pop.hidden) renderWhere(); };
  const whereTick = (() => { let tm = 0; return () => { clearTimeout(tm); tm = setTimeout(onWhere, 140); }; })();
  document.addEventListener('scroll', whereTick, { capture: true, passive: true }); R.cleanup.push(() => document.removeEventListener('scroll', whereTick, true));

  // ---------- wiring ----------
  const toggle = e => { const b = e.currentTarget; if (pop && !pop.hidden) closePop(true); else openPop(b); };
  btns().forEach(b => { b.onclick = toggle; });
  R.root.addEventListener('click', e => { const f = e.target.closest('.bm-flag'); if (f) { e.preventDefault(); e.stopPropagation(); openPop(f, f.dataset.id); } }, true);
  R.root.addEventListener('keydown', e => { const f = e.target.closest?.('.bm-flag'); if (f && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openPop(f, f.dataset.id); } });
  // 墨書 tool row: a bookmark button beside 目錄
  function addStageButton() {
    const toc = $('#dlgStage [data-a="toc"]'); if (!toc || $('#dlgStage .ik-bm')) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ik ik-bm bm-btn'; b.setAttribute('aria-label', t('bmOpen')); b.title = t('bmOpen'); b.innerHTML = RIBBON;
    b.onclick = e => { e.stopPropagation(); toggle({ currentTarget: b }); };
    toc.before(b);
  }
  addStageButton();
  const onDlgOpen = () => { setTimeout(() => { stageFlag(); updateBtn(); }, 120); };
  document.addEventListener('rw:dlg-open', onDlgOpen); R.cleanup.push(() => document.removeEventListener('rw:dlg-open', onDlgOpen));
  const stage = $('#dlgStage');
  if (stage) {
    const so = new MutationObserver(() => { if (R.mode === 'dlg') stageFlag(); });
    const field = $('#inkField', stage); if (field) so.observe(field, { childList: true });
    R.cleanup.push(() => so.disconnect());
  }
  const baseSet = R.setMode;
  if (baseSet) R.setMode = (m, o) => { const r = baseSet(m, o); setTimeout(() => { stageFlag(); updateBtn(); syncFlags(); }, 180); return r; };
  const onKey = e => { if (e.key === 'Escape' && pop && !pop.hidden) { closePop(true); e.stopPropagation(); } };
  document.addEventListener('keydown', onKey, true); R.cleanup.push(() => document.removeEventListener('keydown', onKey, true));

  syncFlags(true);
  if (pending && pending.doc === R.id) {
    const id = pending.id; pending = null;
    setTimeout(() => { const b = bmList().find(x => x.id === id); if (b && !R.dead) go(b, { quiet: true }); }, 450);
  }
}
