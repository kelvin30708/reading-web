import { store, files, uid, grade, isDue, BOX_DAYS, startOfNextDay, startOfDayPlus, mergeInto } from './store.js';
import { t, isZh, uiLang, applyChrome, toggleUiLang, sOne, inkLabelHTML } from './i18n.js';
import { rangeToParts, partsText, paint, containerText, sentenceAround, tidyCJK, healForContainer } from './anchor.js';
import { setupTapSelect } from './tapselect.js';
import { textToc, pdfOutline, pdfDetect, renderTocList } from './toc.js';
import { setupDialogue } from './dialogue.js';
import { paintLinks, unpaintLinks } from './links.js';
import { renderBookDoc, bindBookCtx, detectFmt, BOOK_ACCEPT, FMT_LABEL, stripExt, forgetBook } from './books.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Fullscreen (documentElement + webkit). Hidden when the API is missing (e.g. iPhone Safari).
const fsIcon = on => on
  ? `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3v3H3M13 6h-3V3M10 13v-3h3M3 10h3v3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  : `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const canFullscreen = () => {
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen;
  if (typeof req !== 'function') return false;
  if (document.fullscreenEnabled === false || document.webkitFullscreenEnabled === false) return false;
  return true;
};
const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const requestFullscreen = () => {
  const el = document.documentElement;
  const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen;
  try { const p = fn?.call(el); if (p && p.catch) p.catch(() => {}); } catch {}
};
const exitFullscreen = () => {
  const fn = document.exitFullscreen || document.webkitExitFullscreen || document.webkitCancelFullScreen;
  try { const p = fn?.call(document); if (p && p.catch) p.catch(() => {}); } catch {}
};
const syncFullscreenBtns = () => {
  const on = isFullscreen();
  const lbl = on ? t('exitFullscreen') : t('fullscreen');
  const ok = canFullscreen();
  $$('.fs-btn').forEach(b => {
    b.hidden = !ok;
    if (!ok) return;
    b.innerHTML = fsIcon(on);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', lbl);
    b.title = lbl;
  });
  document.documentElement.classList.toggle('is-fs', on);
};

const COLORS = { yellow: 'var(--sw-yellow)', green: 'var(--sw-green)', pink: 'var(--sw-pink)', blue: 'var(--sw-blue)' };
const COLOR_KEYS = { yellow: 'colorYamabuki', green: 'colorMatcha', pink: 'colorSakura', blue: 'colorAi' };
const EMOJI_KEYS = { yellow: 'emojiYellow', green: 'emojiGreen', pink: 'emojiPink', blue: 'emojiBlue' };
const colorName = c => t(COLOR_KEYS[c] || c);
const emojiOf = c => t(EMOJI_KEYS[c] || c);
const META = window.RW_META;
const view = $('#view');
let pdfjsLib = null;
let reader = null;

store.load();
window.RW = { store, get reader() { return reader; } }; // handy for debugging / tests

// ---------- input modality (N5): focus moves for keyboard users only ----------
let lastInput = 'pointer', lastKey = null;
addEventListener('keydown', e => { lastInput = 'key'; lastKey = e; }, true);
addEventListener('pointerdown', () => { lastInput = 'pointer'; }, true);
const announce = msg => { const l = $('#live'); l.textContent = ''; setTimeout(() => { l.textContent = msg; }, 30); };

// ---------- helpers ----------
function toast(msg, action, keep = false) {
  const t = $('#toast'); t.textContent = msg; toast.keep = keep;
  if (action) { const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label; b.onclick = () => { t.classList.remove('show'); action.fn(); }; t.appendChild(b); }
  t.classList.toggle('has-action', !!action); t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), action ? 5000 : 2200);
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function download(name, text, type = 'text/markdown') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function fmtSize(n) { return n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB'; }
const loc = () => (uiLang() === 'en' ? 'en' : 'zh-Hant');
const fmtDate = (t, o = { year: 'numeric', month: 'short', day: 'numeric' }) => new Date(t).toLocaleDateString(loc(), o);
// calendar days, not 24-hour blocks (P3)
function dayLabel(t) {
  const d = Math.round((startOfDayPlus(t, 0) - startOfDayPlus(Date.now(), 0)) / 86400000);
  if (d <= 0) return t('today');
  if (d === 1) return t('tomorrow');
  if (d < 7) return fmtDate(t, { weekday: 'short' });
  return fmtDate(t, { weekday: 'short', day: 'numeric', month: 'short' });
}
function fmtDue(c) {
  if (isDue(c)) return t('dueNow');
  const d = Math.round((startOfDayPlus(c.due, 0) - startOfDayPlus(Date.now(), 0)) / 86400000);
  if (d <= 0) return t('today');
  if (d === 1) return t('tomorrow');
  if (d < 7) return fmtDate(c.due, { weekday: 'short' });
  return t('inDays', { d });
}
const localDate = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ago = ts => { const d = Math.round((startOfDayPlus(Date.now(), 0) - startOfDayPlus(ts, 0)) / 86400000); return d <= 0 ? t('today') : d === 1 ? t('yesterday') : t('daysAgo', { d }); };
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); });
}
async function getPdfjs() {
  if (!pdfjsLib) {
    pdfjsLib = await import('../vendor/pdfjs/pdf.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjsLib;
}
// v32 books: your uploads (PDF, EPUB, TXT, HTML, DOCX) open as readable pages (js/books.js)
const bookCtx = { store, files, getPdfjs, toast: (m, a, k) => toast(m, a, k), debounce, openCardDialog: o => openCardDialog(o), docId: () => reader?.id };
bindBookCtx(bookCtx);
function docInfo(id) {
  const m = META.find(d => d.id === id); if (m) return m;
  const u = store.data.uploads.find(d => d.id === id);
  if (u) return { id, kind: 'pdf', fmt: u.fmt || 'pdf', lang: 'en', title: stripExt(u.name), short: stripExt(u.name), subtitle: `${t('uploaded', { date: fmtDate(u.added) })} · ${fmtSize(u.size)}`, userFile: true, group: 'user', file: u };
  return null;
}

// ---------- settings ----------
function applySettings() {
  const s = store.data.settings;
  const theme = s.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  $('meta[name=theme-color]').content = theme === 'dark' ? '#15171C' : '#F7F4EE';
  document.documentElement.style.setProperty('--fs', (s.fs || 19) + 'px');
  $('#fsVal').textContent = s.fs || 19;
  if (reader && reader.fitVertical) reader.fitVertical();
}
$('#themeBtn').onclick = () => { const cur = document.documentElement.dataset.theme; store.data.settings.theme = cur === 'dark' ? 'light' : 'dark'; store.save(); applySettings(); };
function changeSize(dir) {
  const s = store.data.settings;
  if (reader && reader.kind === 'pdf') {
    s.pdfZoom = Math.min(2.5, Math.max(0.5, +((s.pdfZoom || 1) + dir * 0.15).toFixed(2))); store.save();
    reader.relayout(); toast(t('zoom', { n: Math.round(s.pdfZoom * 100) }));
  } else {
    const keep = reader && reader.firstVisible ? reader.firstVisible() : null;
    const cap = reader && reader.vdoc && reader.vdoc() && reader.vMax;
    if (dir < 0 && cap && (s.fs || 19) > cap) s.fs = cap; // step down from what is actually shown
    if (dir > 0 && cap && (s.fs || 19) >= cap) { toast(t('vertSizeCap', { cap })); return; } // P10
    s.fs = Math.min(32, Math.max(14, (s.fs || 19) + dir)); store.save(); applySettings();
    toast(t('textSizePx', { n: s.fs }));
    if (keep) requestAnimationFrame(() => reader && reader.restoreTo(keep));
  }
}
$('#fontUp').onclick = () => changeSize(1);
$('#fontDown').onclick = () => changeSize(-1);
// N1: on narrow phones A−/A+ live in a small "Aa" popover so the top bar fits 360px
{ const btn = $('#sizeBtn'), pop = $('#sizePop');
  const set = open => { pop.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); };
  btn.onclick = () => { const open = !pop.classList.contains('open'); set(open); if (open && lastInput === 'key') $('#fontUp').focus(); };
  document.addEventListener('pointerdown', e => { if (pop.classList.contains('open') && !pop.contains(e.target) && e.target !== btn) set(false); });
  pop.addEventListener('keydown', e => { if (e.key === 'Escape' && pop.classList.contains('open')) { e.stopPropagation(); set(false); btn.focus(); } });
  addEventListener('hashchange', () => set(false)); }
applySettings();
applyChrome();

// ---------- data safety (P1, P2) ----------
// storage full / blocked: keep what is on screen in memory and say so clearly
store.onError = e => {
  const full = e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014);
  toast(full ? t('saveFull') : t('saveFailed') + (e?.message || e),
    { label: t('backup'), fn: backup }, true);
  console.warn('save failed', e);
};
// ask the browser to keep our data (not evict it) once there is something worth keeping
function askPersist() {
  const s = store.data.settings; if (s.askedPersist) return;
  s.askedPersist = Date.now(); store.save();
  navigator.storage?.persist?.().then(ok => { s.persisted = !!ok; store.save(); }).catch(() => {});
}
function backupData() { return { app: 'reading-web', version: 1, exportedAt: Date.now(), ...store.data }; }
function backup() {
  download(`reading-web-backup-${localDate()}.json`, JSON.stringify(backupData(), null, 1), 'application/json');
  store.data.settings.lastBackup = Date.now(); store.save();
  toast(t('backedUp'), null, true);
  if (!reader && /^#\/(library)?$|^$/.test(location.hash)) renderLibrary();
}
const countItems = d => ({ hl: Object.values(d.highlights || {}).reduce((n, a) => n + a.length, 0), cards: (d.cards || []).length });
// "Your data" row: last backup, counts, and a gentle reminder (P2)
function dataRow(small = false) {
  const s = store.data.settings, { hl, cards } = countItems(store.data);
  const since = s.lastBackup || 0;
  const changed = Object.values(store.data.highlights).flat().concat(store.data.cards).filter(o => (o.mt || o.created || 0) > since).length;
  const stale = !since || Date.now() - since > 14 * 86400000;
  const today = localDate();
  const remind = !small && stale && changed >= 20 && (!s.remindDay || s.remindDay === today);
  if (remind && s.remindDay !== today) { s.remindDay = today; store.save(); }
  const last = since ? t('lastBackup', { ago: ago(since) }) : t('notBackedUp');
  const msg = remind ? (since ? t('backupRemindDays', { d: Math.round((Date.now() - since) / 86400000) }) : t('backupRemindChanges', { n: changed })) : last;
  return `<section class="datarow${small ? ' small' : ''}${remind ? ' remind' : ''}" aria-label="${t('yourData')}">
    <span class="dr-label">${t('dataLabel')}</span><span class="dr-msg">${esc(msg)}</span><span class="hint dr-count">${t('statsLine', { h: hl, hs: sOne(hl), c: cards, cs: sOne(cards) })}</span>
    <span class="grow"></span><span class="dr-btns"><button class="btn small" data-backup>${t('backup')}</button><button class="btn small ghost" data-restore>${t('restore')}</button></span></section>`;
}
function wireDataRow(root) {
  $$('[data-backup]', root).forEach(b => b.onclick = backup);
  $$('[data-restore]', root).forEach(b => b.onclick = () => { $('#importInput').value = ''; $('#importInput').click(); });
}
// another tab saved: merge and refresh what is on screen (P1)
addEventListener('storage', e => {
  if (e.key !== 'readingweb:v1' || !store.sync()) return;
  updateBadge();
  const busy = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (reader) {
    reader.repaint();
    if (busy && $('#panel')?.contains(document.activeElement)) refreshView.pending = true; else renderPanel();
  } else if (location.hash.startsWith('#/cards')) { if (!busy && !dlg.open) renderCards(); }
  else if (!location.hash.startsWith('#/review')) renderLibrary();
});
function refreshView() { if (reader && refreshView.pending) { refreshView.pending = false; renderPanel(); } }
document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement || !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) refreshView(); }, 0));
// offline + install (P5)
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // Reload once when a new SW takes control, so phones pick up cache bumps without a manual refresh.
  // First install (no previous controller) does not reload; a sessionStorage guard stops reload loops.
  const hadSW = !!navigator.serviceWorker.controller;
  const armed = sessionStorage.getItem('rw-sw-reloaded') === '1';
  const reloadOnce = () => {
    if (sessionStorage.getItem('rw-sw-reloaded') === '1') return;
    sessionStorage.setItem('rw-sw-reloaded', '1');
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !armed) reloadOnce(); });
  navigator.serviceWorker.addEventListener('message', e => { if (e.data?.type === 'rw-sw-updated') reloadOnce(); });
  addEventListener('load', () => {
    if (armed) sessionStorage.removeItem('rw-sw-reloaded');
    // Drop the SW bump query after a forced navigate so the address bar stays clean.
    { const u = new URL(location.href); if (u.searchParams.has('rwsw')) { u.searchParams.delete('rwsw'); history.replaceState(null, '', u.href); } }
    navigator.serviceWorker.register('sw.js', { scope: './' }).then(reg => {
      const poke = () => reg.update().catch(() => {});
      poke();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poke(); });
    }).catch(e => console.warn('sw', e));
  });
}

// ---- collapsible top bar. Outside the reader it has its own tab; in the reader one control folds both bars (one tab, not two).
function applyTop(inReader = /^#\/read\//.test(location.hash)) {
  const min = inReader ? !!store.data.settings.barCollapsed : !!store.data.settings.topCollapsed;
  document.body.classList.toggle('top-min', min);
  const b = $('#topToggle'), lbl = min ? t('showTop') : t('hideTop');
  b.setAttribute('aria-expanded', String(!min)); b.setAttribute('aria-label', lbl); b.title = lbl;
}
$('#topToggle').onclick = () => { store.data.settings.topCollapsed = !store.data.settings.topCollapsed; store.save(); applyTop(); announce(store.data.settings.topCollapsed ? t('topHidden') : t('topShown')); };
$('#langBtn').onclick = () => { toggleUiLang(); refreshUiLang(); };
// The due count lives on the Flashcards page only (next to Review), not in the nav or the reader: no badge to update.
function updateBadge() {}

// ---------- router ----------
function route() {
  const h = location.hash || '#/library';
  if (reader) { if (reader.linkSrc) endLink(); reader.destroy(); reader = null; }
  hideBar(); $('#backPill').hidden = true; $('#ctxMenu').hidden = true;
  if (toast.keep) toast.keep = false; else { $('#toast').classList.remove('show'); clearTimeout(toast.t); } // P9
  const [, name, arg] = h.split('/');
  $$('.nav a').forEach(a => a.classList.toggle('on', a.dataset.nav === (name === 'review' ? 'cards' : name)));
  window.scrollTo(0, 0);
  if (name === 'read' && arg) openReader(decodeURIComponent(arg));
  else if (name === 'cards') renderCards();
  else if (name === 'review') renderReview(arg ? decodeURIComponent(arg) : null);
  else renderLibrary();
  updateBadge(); applyTop(name === 'read');
  $('[data-skip=notes]').hidden = name !== 'read';
  if (name !== 'read') { document.title = name === 'cards' ? t('titleCards') : name === 'review' ? t('titleReview') : t('titleLibrary'); focusHeading(); }
}
addEventListener('hashchange', route);
// after a view change, keyboard users land on the page heading (N5c)
function focusHeading() {
  if (lastInput !== 'key' || !route.ran) { route.ran = true; return; }
  requestAnimationFrame(() => { const h = $('#view [data-heading]'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } });
}
// skip links (N5a): they are handled in JS because the URL hash is the router
$$('.skip').forEach(a => a.onclick = e => {
  e.preventDefault();
  if (a.dataset.skip === 'notes' && reader) { reader.openPanel(); setTimeout(() => ($('#hlSearch') || $('#panel')).focus(), 50); return; }
  const t = (reader && $('mark.hl[tabindex="0"]', reader.root)) || $('#view .doc') || $('#view [data-heading]') || view;
  if (!t.hasAttribute('tabindex')) t.tabIndex = -1;
  t.focus();
});

// ---------- library ----------
function statsFor(id) {
  const h = (store.data.highlights[id] || []).length, c = store.data.cards.filter(x => x.docId === id).length;
  return t('statsLine', { h, hs: sOne(h), c, cs: sOne(c) });
}
function renderLibrary() {
  const peak = store.data.peakFile;
  const pct = id => Math.round((store.data.pos[id] || 0) * 100);
  const readLabel = (id, base) => pct(id) > 1 ? t('continuePct', { n: pct(id) }) : base;
  const progLine = id => pct(id) > 1 ? `<span class="prog" style="width:${pct(id)}%" aria-hidden="true"></span>` : '';
  const last = store.data.settings.lastDoc && docInfo(store.data.settings.lastDoc);
  const cards = META.map(m => {
    const isPeak = m.id === 'peak';
    const actions = isPeak
      ? (peak ? `<a class="btn primary" href="#/read/peak">${readLabel('peak', t('open'))}</a><button class="btn ghost small" data-upload="peak">${t('replacePdf')}</button>` :
        `<button class="btn primary" data-upload="peak">${t('uploadYourCopy')}</button>`)
      : `<a class="btn primary" href="#/read/${m.id}"${m.dialogue ? ' data-mode="read"' : ''}>${readLabel(m.id, t('read'))}</a>`
        + (m.dialogue ? `<a class="btn ghost chat-open" href="#/read/${m.id}" data-mode="dlg" aria-label="${t('dialogueAria')}"><svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4.2h8.6a1.4 1.4 0 0 1 1.4 1.4v3.2a1.4 1.4 0 0 1-1.4 1.4H7.4L4.6 12.6V10.2H3a1.4 1.4 0 0 1-1.4-1.4V5.6A1.4 1.4 0 0 1 3 4.2z M14 7.4h1a1.4 1.4 0 0 1 1.4 1.4V12a1.4 1.4 0 0 1-1.4 1.4h-.4v1.9l-2.4-1.9H9.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/></svg>${inkLabelHTML()}${(store.data.settings.dlgPos?.[m.id] || 0) > 0 ? ` · ${store.data.settings.dlgPos[m.id]}/${m.dialogue}` : ''}</a>` : '');
    const inkTag = m.dialogue ? `<span class="tag tag-dlg${isZh() ? ' label-gyosho' : ''}"${isZh() ? ' lang="zh-Hant"' : ''}>${isZh() ? '墨書' : t('dialogue')}</span>` : '';
    return `<article class="card cover-${m.group}">
      ${inkTag}
      <h2>${esc(m.short)}</h2>
      <p>${esc(isPeak && peak ? `${peak.name} · ${fmtSize(peak.size)}` : m.subtitle)}</p>
      <div class="actions">${actions}<span class="stats">${(isPeak && !peak) ? '' : statsFor(m.id)}</span></div>${progLine(m.id)}
    </article>`;
  }).join('');
  const ups = store.data.uploads.map(u => `<article class="card cover-user">
      <span class="tag">${(u.fmt || 'pdf') === 'pdf' ? t('tagYourPdf') : t('tagYourBook', { fmt: FMT_LABEL[u.fmt] || u.fmt })}</span><h2>${esc(stripExt(u.name))}</h2>
      <p>${fmtSize(u.size)} · ${t('addedOn', { date: fmtDate(u.added) })}</p>
      <div class="actions"><a class="btn primary" href="#/read/${u.id}">${readLabel(u.id, t('open'))}</a><button class="btn ghost small danger" data-del="${u.id}">${t('remove')}</button><span class="stats">${statsFor(u.id)}</span></div>${progLine(u.id)}
    </article>`).join('');
  const heroInner = isZh() ? '<span lang="zh-Hant">書房</span>' : t('library');
  view.innerHTML = `<div class="wrap">
    <section class="hero"><h1 data-heading aria-label="${t('library')}">${heroInner}</h1></section>
    ${last ? `<a class="resume" href="#/read/${encodeURIComponent(last.id)}"><span class="hint">${t('continueReading')}</span><b>${esc(last.short)}</b>${pct(last.id) > 0 ? `<span class="hint">${pct(last.id)}%</span>` : ''}</a>` : ''}
    ${dataRow()}
    <div class="grid">${cards}
      <article class="card cover-upload" id="uploadCard" tabindex="0" role="button" aria-label="${t('uploadOwnPdf')}">
        <span class="tag">${t('uploadTag')}</span><h2>${t('uploadCardTitle')}</h2><p>${t('uploadCardBody')}</p>
      </article>
    </div>
    ${ups ? `<h3 class="section">${t('yourPdfs')}</h3><div class="grid">${ups}</div>` : ''}
    <div class="about">
      <h3 class="section">${t('textsLicenses')}</h3>
      <ul>${META.filter(m => !m.userFile).map(m => `<li><b>${esc(m.short)}</b> — ${esc(m.subtitle)}. ${t('source')}: ${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.source)}</a>` : esc(m.source)}. ${esc(m.license)}</li>`).join('')}
      <li><b>刻意練習 Peak</b> ${t('peakCopyright')}</li>
      <li><b>${t('inkArt')}</b> — pines from Hasegawa Tōhaku's <i>Pine Trees</i> screen (16th c., <a href="https://commons.wikimedia.org/wiki/File:Hasegawa_Tohaku_-_Pine_Trees_(Sh%C5%8Drin-zu_by%C5%8Dbu)_-_right_hand_screen.jpg" target="_blank" rel="noopener">Wikimedia Commons</a>, public domain); ensō drawn for this app and hairline section marks (CC0). <a href="CREDITS.txt" target="_blank" rel="noopener">${t('credits')}</a></li></ul>
      <p class="hint">${t('aboutBackup')}</p>
    </div></div>`;
  $$('[data-upload]', view).forEach(b => b.onclick = () => pickFile(b.dataset.upload));
  // texts with a 對話 Dialogue mode: the button you pressed decides how the reader opens
  $$('a[data-mode]', view).forEach(a => a.addEventListener('click', () => { const id = decodeURIComponent(a.getAttribute('href').split('/').pop()); ((store.data.settings.modeByDoc ||= {})[id] = a.dataset.mode); store.save(); }));
  $$('[data-del]', view).forEach(b => b.onclick = async () => {
    const id = b.dataset.del; if (!confirm(t('confirmRemovePdf'))) return;
    store.data.uploads = store.data.uploads.filter(u => u.id !== id); store.tomb(id);
    for (const h of store.data.highlights[id] || []) store.tomb(h.id);
    delete store.data.highlights[id]; store.save();
    await files.del(id); await forgetBook(id); renderLibrary();
  });
  const up = $('#uploadCard');
  up.onclick = () => pickFile('new');
  up.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile('new'); } };
  up.ondragover = e => { e.preventDefault(); up.classList.add('drag'); };
  up.ondragleave = () => up.classList.remove('drag');
  up.ondrop = e => { e.preventDefault(); up.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) saveUpload(f, 'new'); };
  wireDataRow(view);
}
let uploadTarget = 'new';
function pickFile(target) { uploadTarget = target; const fi = $('#fileInput'); fi.accept = target === 'peak' ? 'application/pdf,.pdf' : BOOK_ACCEPT; fi.value = ''; fi.click(); }
$('#fileInput').onchange = e => { const f = e.target.files[0]; if (f) saveUpload(f, uploadTarget); };
$('#importInput').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  let obj; try { obj = JSON.parse(await f.text()); if (!obj.highlights || !obj.cards) throw 0; } catch { toast(t('notBackup')); return; }
  openRestore(obj);
};
// restore: merge by default, replace only on purpose (P4)
function openRestore(obj) {
  const d = $('#restoreDlg'), a = countItems(obj), b = countItems(store.data);
  const when = obj.exportedAt ? fmtDate(obj.exportedAt) + ' ' + new Date(obj.exportedAt).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }) : t('unknownDate');
  const pdfs = (obj.uploads || []).length + (obj.peakFile ? 1 : 0);
  const pack = (nHl, nCards) => t('statsLine', { h: nHl, hs: sOne(nHl), c: nCards, cs: sOne(nCards) });
  $('#restoreInfo').innerHTML = `<p><b>${t('backup')}</b> ${esc(when)} · ${pack(a.hl, a.cards)}</p>
    <p><b>${t('thisBrowser')}</b> · ${pack(b.hl, b.cards)}</p>
    <p class="hint">${t('restoreHint')}${pdfs ? ' ' + t('restoreNoPdf', { n: pdfs }) : ''}</p>`;
  d.returnValue = ''; d.showModal();
  d.onclose = () => {
    if (d.returnValue === 'merge') { mergeInto(store.data, obj); store.save(); toast(t('backupMerged'), null, true); route(); }
    else if (d.returnValue === 'replace') {
      download(`reading-web-before-restore-${localDate()}.json`, JSON.stringify(backupData(), null, 1), 'application/json');
      const keep = store.data.settings; const { app, version, exportedAt, ...rest } = obj;
      store.replaceAll(rest); store.data.settings = { ...store.data.settings, lastBackup: keep.lastBackup, askedPersist: keep.askedPersist }; store.save();
      applySettings(); applyChrome(); toast(t('backupRestored'), null, true); route();
    }
  };
}
$('#restoreMerge').onclick = () => $('#restoreDlg').close('merge');
$('#restoreReplace').onclick = () => $('#restoreDlg').close('replace');
$('#restoreCancel').onclick = () => $('#restoreDlg').close('cancel');
export async function saveUpload(file, target) {
  const fmt = detectFmt(file);
  if (target === 'peak' && fmt !== 'pdf') { toast(t('choosePdf')); return; }
  if (!fmt || fmt === 'kindle') { toast(t(fmt === 'kindle' ? 'kindleNo' : 'chooseBook'), null, true); return; }
  const existing = target !== 'new' && target !== 'peak' && store.data.uploads.find(u => u.id === target);
  const id = target === 'peak' ? 'peak' : existing ? existing.id : 'up-' + uid();
  const old = id === 'peak' ? store.data.peakFile : existing;
  try { await files.put(id, file); } catch (e) { toast(t('storePdfFull'), { label: t('backup'), fn: backup }, true); return; }
  let msg = t('pdfSaved');
  const n = store.hls(id).length;
  if (old && old.size && old.size !== file.size && n) msg = t('reattachedSize', { size: fmtSize(old.size) });
  else if (old && n) msg = t('reattachedHl', { n, s: sOne(n) });
  const meta = { id, name: file.name, size: file.size, fmt, added: old?.added || Date.now() };
  await forgetBook(id); // a replaced file is parsed again on open
  if (id === 'peak') store.data.peakFile = meta; else if (existing) Object.assign(existing, meta); else store.data.uploads.push(meta);
  store.save(); toast(msg, null, true);
  if (location.hash === '#/read/' + id) route(); else location.hash = '#/read/' + id; // re-attach from the open reader
}

// ---------- reader ----------
async function openReader(id) {
  const info = docInfo(id);
  if (!info) { view.innerHTML = `<div class="wrap"><p>${t('docNotFound')} <a href="#/library">${t('backToLibrary')}</a></p></div>`; return; }
  // phones always start with the notes sheet closed; desktop remembers the user's choice
  const closed = innerWidth < 860 ? true : (store.data.settings.panelClosed ?? false);
  store.data.settings.lastDoc = id; store.save();
  const zh = info.kind === 'text' && info.lang.startsWith('zh');
  // v32: uploads and PDFs read as extracted pages ('book'); a PDF can switch back to its original pages
  const isPdfFile = info.kind === 'pdf' && (info.fmt || 'pdf') === 'pdf';
  const kind = info.kind === 'pdf' && (!isPdfFile || store.data.settings.pdfView?.[id] !== 'page') ? 'book' : info.kind;
  const L = { notes: t('notes'), exp: t('export'), rev: t('review'), ph: t('addANote'), head: t('notesHead'), filter: t('filter') };
  document.title = `${info.short} · ${t('brand')}`;
  const barCollapsed = !!store.data.settings.barCollapsed;
  const tapOn = !!store.data.settings.tapSelect;
  const tocTab = store.data.settings.panelTab === 'toc';
  const headMin = !!store.data.settings.panelHeadMin;
  view.innerHTML = `<div class="reader ${closed ? 'panel-closed' : ''}${barCollapsed ? ' bar-collapsed' : ''}${tapOn ? ' tool-on' : ''}" data-lang="${info.kind === 'text' ? info.lang : ''}"${info.dialogue ? ' data-dlg="1"' : ''}${zh ? ' lang="zh-Hant"' : ''}>
    <div class="reader-main">
      <div class="rbar" id="rbar"><a class="btn small ghost rb-back" href="#/library" aria-label="${t('backToLibrary')}">←</a>
        <h1 class="title" data-heading>${esc(info.short)}</h1>
        ${info.dialogue ? `<div class="seg only-dlg" id="modeSeg" role="group" aria-label="${t('mode')}"><button type="button" data-m="read" aria-pressed="true" title="${t('reading')}" aria-label="${t('reading')}">${t('reading')}</button><button type="button" data-m="dlg" aria-pressed="false" title="${t('dialogue')}" aria-label="${t('dialogue')}">${inkLabelHTML()}</button></div><button type="button" class="btn small ghost mode-btn" id="modeBtn" aria-label="${t('switchToDialogue')}" title="${t('switchToDialogue')}">${inkLabelHTML()}</button>` : ''}
        ${info.kind === 'text' ? `<button type="button" class="btn small ghost ts-btn" id="tapSelBtn" aria-pressed="${tapOn}" aria-label="${t('tapSelectAria')}" title="${t('tapSelectTitle')}"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 3v12M6.5 3h5M6.5 15h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="9" cy="3" r="1.9" fill="currentColor"/><circle cx="9" cy="15" r="1.9" fill="currentColor"/></svg></button>` : ''}
        <div class="seg only-zh" id="vertSeg" role="group" aria-label="${t('direction')}"><button type="button" data-v="1" aria-pressed="true" title="${t('vertical')}" aria-label="${t('vertical')}">${t('vertShort')}</button><button type="button" data-v="0" aria-pressed="false" title="${t('horizontal')}" aria-label="${t('horizontal')}">${t('horizShort')}</button></div>
        <div class="land-tools only-land"><button class="btn small ghost" id="landAa" aria-label="${t('sizeAndTheme')}" aria-expanded="false">Aa</button>
          <div class="land-pop" id="landPop" role="group" aria-label="${t('sizeAndTheme')}"><button class="icon-btn" data-size="-1" aria-label="${t('smallerText')}">A−</button><button class="icon-btn" data-size="1" aria-label="${t('largerText')}">A+</button><button class="icon-btn" data-theme aria-label="${t('toggleTheme')}">◐</button></div></div>
        ${isPdfFile ? `<button type="button" class="btn small ghost pv-btn" id="pdfViewBtn" aria-pressed="${kind === 'pdf'}" title="${kind === 'book' ? t('pdfViewPagesTitle') : t('pdfViewTextTitle')}">${kind === 'book' ? t('pdfViewPages') : t('pdfViewText')}</button>` : ''}
        <button class="btn small" id="panelBtn" aria-controls="panel" aria-expanded="${!closed}">${L.notes} <span id="hlCount"></span></button>
        <div class="rb-tab"><button type="button" class="rb-dot" id="rbDot" aria-expanded="false" aria-label="${t('showReaderTools')}" title="${t('showReaderTools')}"></button>${info.dialogue ? `<button type="button" class="rb-notes" id="tabMode" aria-pressed="false" aria-label="${t('switchToDialogue')}" title="${t('switchToDialogue')}"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4.2h8.6a1.4 1.4 0 0 1 1.4 1.4v3.2a1.4 1.4 0 0 1-1.4 1.4H7.4L4.6 12.6V10.2H3a1.4 1.4 0 0 1-1.4-1.4V5.6A1.4 1.4 0 0 1 3 4.2z M14 7.4h1a1.4 1.4 0 0 1 1.4 1.4V12a1.4 1.4 0 0 1-1.4 1.4h-.4v1.9l-2.4-1.9H9.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/></svg></button>` : ''}${info.kind === 'text' ? `<button type="button" class="rb-notes ts-btn" id="tabTapSel" aria-pressed="${tapOn}" aria-label="${t('tapSelect')}" title="${t('tapSelect')}"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 3v12M6.5 3h5M6.5 15h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="9" cy="3" r="1.9" fill="currentColor"/><circle cx="9" cy="15" r="1.9" fill="currentColor"/></svg></button>` : ''}<button type="button" class="rb-notes" id="tabNotes" aria-controls="panel" aria-label="${t('notes')}" title="${t('notes')}">✎</button><button type="button" class="fs-btn" id="fsBtn" ${canFullscreen() ? '' : 'hidden '}aria-pressed="false" aria-label="${t('fullscreen')}" title="${t('fullscreen')}">${fsIcon(false)}</button><button type="button" class="rb-toggle" id="barToggle" aria-controls="rbar" aria-expanded="${!barCollapsed}" aria-label="${barCollapsed ? t('showBars') : t('hideBars')}" title="${barCollapsed ? t('showBars') : t('hideBars')}"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 9 L7 5 L11 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
        <div class="progress" id="prog"></div></div>
      <div id="docRoot"></div>
    </div>
    <aside class="panel${headMin ? ' head-min' : ''}" id="panel" aria-label="${t('hlAndNotes')}" tabindex="-1">
      <div class="prail" role="group" aria-label="${t('sidePanel')}">
        <button type="button" class="icon-btn" id="railOpen" aria-controls="panel" aria-expanded="false" aria-label="${t('openSidePanel')}" title="${t('openSidePanel')}"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M5 3 L9 7 L5 11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <button type="button" class="icon-btn rail-t" id="railNotes" aria-label="${t('notes')}" title="${t('notes')}"><span>${t('notes')}</span><span class="rail-n" id="railCount"></span></button>
        <button type="button" class="icon-btn rail-t" id="railToc" aria-label="${t('contents')}" title="${t('contents')}"><span>${t('contents')}</span></button>
      </div>
      <div class="panel-head" id="panelHead"><h4>${esc(L.head)}</h4>
        <button class="btn small" id="exportBtn" title="${t('downloadNotesMd')}">${L.exp}</button>
        <a class="btn small ghost" href="#/review/${encodeURIComponent(id)}" title="${t('reviewCardsFromText')}">${L.rev}</a>
        <button class="btn small ghost only-mobile" id="panelClose" aria-label="${t('closeNotes')}">✕</button>
        <button type="button" class="icon-btn only-desk p-collapse" id="panelCollapse" aria-controls="panel" aria-label="${t('foldPanel')}" title="${t('foldToEdge')}"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M5 3 L9 7 L5 11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
      <div class="ptabs" role="tablist" aria-label="${t('panel')}">
        <button type="button" role="tab" id="ptNotes" aria-controls="hlPane" aria-selected="${!tocTab}" tabindex="${tocTab ? -1 : 0}">${t('notes')}</button>
        <button type="button" role="tab" id="ptToc" aria-controls="tocPane" aria-selected="${tocTab}" tabindex="${tocTab ? 0 : -1}">${t('contents')}</button>
        <button type="button" class="icon-btn ph-min" id="phMin" aria-expanded="${!headMin}" aria-label="${headMin ? t('showPanelHeader') : t('compactPanelHeader')}" title="${headMin ? t('showPanelHeader') : t('compactPanelHeader')}"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 9 L7 5 L11 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
      <div id="tocPane" role="tabpanel" aria-labelledby="ptToc" class="toc-pane"${tocTab ? '' : ' hidden'}><div id="tocList"></div></div>
      <div id="hlPane" role="tabpanel" aria-labelledby="ptNotes" class="hl-pane"${tocTab ? ' hidden' : ''}>
      <div class="psearch"><input type="search" class="field" id="hlSearch" placeholder="${t('searchHlNotes')}" aria-label="${t('searchHlNotes')}"></div>
      <div class="filters" id="filters"><span class="hint flabel">${L.filter}</span>${Object.keys(COLORS).map(c => `<button class="sw sw-${c}" data-f="${c}" title="${t('showHide', { color: colorName(c) })}" aria-label="${t('showOrHide', { color: colorName(c) })}" aria-pressed="true"><span class="n">0</span></button>`).join('')}<button class="chip" id="noteChip" aria-pressed="false" title="${t('onlyWithNotes')}">${t('withNotes')}</button></div>
      <div class="hl-list" id="hlList"></div></div>
    </aside>
    <div class="sheet-scrim" id="sheetScrim" aria-hidden="true"></div></div>`;
  const R = { id, info, kind, root: $('#docRoot'), hidden: new Set(), cleanup: [], L };
  $('#pdfViewBtn')?.addEventListener('click', () => { const s = store.data.settings; (s.pdfView ||= {})[id] = kind === 'book' ? 'page' : 'book'; store.save(); route(); });
  reader = R;
  R.destroy = () => { R.dead = true; R.cleanup.forEach(f => f()); $$('#fontUp').forEach(b => { b.removeAttribute('aria-disabled'); b.title = t('largerText'); }); };
  R.hls = () => store.hls(id);
  R.containers = () => $$('[data-anchor]', R.root);
  R.links = () => { const a = (store.data.links ||= []).filter(l => l.doc === id); return R.tempSrc ? a.concat(R.tempSrc) : a; };
  R.paint = c => {
    const recs = [], owners = new Map();
    for (const h of R.hls()) { recs.push(h); owners.set(h, h); }
    for (const L of R.links()) {
      if (L.src) { recs.push(L.src); owners.set(L.src, L.id ? L : null); }
      if (L.dst) { recs.push(L.dst); owners.set(L.dst, L.id ? L : null); }
    }
    for (const card of store.data.cards || []) {
      if ((card.docId === id || card.doc === id) && card.parts?.length) { recs.push(card); owners.set(card, card); }
    }
    const moved = healForContainer(c, recs);
    if (moved.length) {
      for (const rec of moved) { const o = owners.get(rec); if (o?.id && o.id !== '__pending') store.touch(o); }
      store.save();
    }
    unpaintLinks(c); paint(c, R.hls()); paintLinks(c, R.links()); decorateCards(c, R); rove(R);
  };
  R.repaint = (keys) => { for (const c of R.containers()) if (!keys || keys.includes(c.dataset.anchor)) R.paint(c); };
  const toggle = (open) => {
    const el = $('.reader'); if (!el) return;
    const isClosed = open === undefined ? !el.classList.contains('panel-closed') : !open;
    el.classList.toggle('panel-closed', isClosed);
    $$('#panelBtn, #tabNotes, #railOpen').forEach(b => b.setAttribute('aria-expanded', String(!isClosed)));
    if (!isClosed) $('.vcoach button')?.click();
    if (innerWidth >= 860) { store.data.settings.panelClosed = isClosed; store.save(); } // the phone sheet is transient
    if (R.kind === 'pdf' && innerWidth >= 860) setTimeout(() => R.relayout(), 260);
  };
  R.openPanel = () => toggle(true);
  R.closePanel = () => toggle(false);
  R.sheetOpen = () => innerWidth < 860 && !$('.reader')?.classList.contains('panel-closed');
  $('#sheetScrim').onclick = () => toggle(false);
  // drag the sheet's grab area down to close it
  { const head = $('#panelHead'); let y0 = null;
    head.addEventListener('pointerdown', e => { if (innerWidth < 860 && !e.target.closest('button,a')) { y0 = e.clientY; head.setPointerCapture?.(e.pointerId); } });
    head.addEventListener('pointermove', e => { if (y0 != null && e.clientY - y0 > 80) { y0 = null; toggle(false); } });
    head.addEventListener('pointerup', () => { y0 = null; }); head.addEventListener('pointercancel', () => { y0 = null; }); }
  // first visible text block, used to keep the reading place across layout changes (直/橫, text size)
  R.firstVisible = () => {
    const doc = $('.doc', R.root); if (!doc) return null;
    const v = doc.classList.contains('vertical'), vr = doc.getBoundingClientRect();
    return $$('[data-anchor]', doc).find(b => { const r = b.getBoundingClientRect(); return v ? (r.left < vr.right - 8 && r.right > vr.left) : (r.bottom > 130 && r.top < innerHeight); }) || null;
  };
  R.restoreTo = el => {
    if (!el || !el.isConnected) return;
    const doc = $('.doc', R.root);
    if (doc && doc.classList.contains('vertical')) { scrollTo(0, 0); el.scrollIntoView({ block: 'start', inline: 'nearest' }); scrollTo(0, 0); }
    else { el.scrollIntoView({ block: 'start' }); scrollBy(0, -130); }
  };
  { const aa = $('#landAa'), pop = $('#landPop');
    aa.onclick = () => { const o = pop.classList.toggle('open'); aa.setAttribute('aria-expanded', String(o)); };
    $$('[data-size]', pop).forEach(b => b.onclick = () => changeSize(+b.dataset.size));
    $('[data-theme]', pop).onclick = () => $('#themeBtn').click();
    const off = e => { if (pop.classList.contains('open') && !e.target.closest('.land-tools')) { pop.classList.remove('open'); aa.setAttribute('aria-expanded', 'false'); } };
    document.addEventListener('pointerdown', off); R.cleanup.push(() => document.removeEventListener('pointerdown', off)); }
  $('#panelBtn').onclick = () => toggle();
  $('#tabNotes').onclick = () => toggle();
  // desktop: the closed panel stays as a slim rail at the edge (expand, 筆記, 目錄)
  $('#railOpen').onclick = () => { toggle(true); setTimeout(() => $('#panelCollapse').focus(), 30); };
  $('#railNotes').onclick = () => { R.showTab('notes'); toggle(true); setTimeout(() => $('#ptNotes').focus(), 30); };
  $('#railToc').onclick = () => { R.showTab('toc'); toggle(true); setTimeout(() => $('#ptToc').focus(), 30); };
  $('#panelCollapse').onclick = () => { toggle(false); setTimeout(() => $('#railOpen').focus(), 30); };
  // compact header: hide title / Export / filters so the list gets the room
  $('#phMin').onclick = () => {
    const min = !$('#panel').classList.contains('head-min'); $('#panel').classList.toggle('head-min', min);
    store.data.settings.panelHeadMin = min; store.save();
    const lbl = min ? 'Show panel header 展開標題' : 'Compact panel header 精簡標題';
    const b = $('#phMin'); b.setAttribute('aria-expanded', String(!min)); b.setAttribute('aria-label', lbl); b.title = lbl;
  };
  // collapsible reader bar: the choice is remembered; the reading place is kept across the layout change
  R.setBar = collapsed => {
    const el = $('.reader'), tb = $('#barToggle'); if (!el) return;
    const keep = R.firstVisible();
    el.classList.toggle('bar-collapsed', collapsed);
    el.classList.remove('bar-peek');
    store.data.settings.barCollapsed = collapsed; applyTop();
    const lbl = collapsed ? 'Show bars 展開工具列' : 'Hide bars 收合工具列';
    tb.setAttribute('aria-expanded', String(!collapsed)); tb.setAttribute('aria-label', lbl); tb.title = lbl;
    store.data.settings.barCollapsed = collapsed; store.save();
    $('#landPop')?.classList.remove('open');
    if (R.fitVertical) R.fitVertical();
    if (keep) requestAnimationFrame(() => { R.restoreTo(keep); R.edge && R.edge(); });
    announce(collapsed ? t('barsHidden') : t('barsShown'));
  };
  $('#barToggle').onclick = () => R.setBar(!$('.reader').classList.contains('bar-collapsed'));
  // full screen: same control in the expanded bar and in the collapsed peek tools
  const fsBtn = $('#fsBtn');
  if (fsBtn) {
    if (!canFullscreen()) fsBtn.hidden = true;
    else { syncFullscreenBtns(); fsBtn.onclick = () => { isFullscreen() ? exitFullscreen() : requestFullscreen(); }; }
  }
  const onFsChange = () => { syncFullscreenBtns(); if (R.fitVertical) R.fitVertical(); if (R.edge) R.edge(); };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  R.cleanup.push(() => {
    document.removeEventListener('fullscreenchange', onFsChange);
    document.removeEventListener('webkitfullscreenchange', onFsChange);
    if (isFullscreen()) exitFullscreen();
  });
  // collapsed corner: a faint dot peeks the mini tools; idle or a tap outside hides them again
  const PEEK_MS = 3200;
  let peekT = 0;
  const setPeek = (on, { focus, restore = true } = {}) => {
    const el = $('.reader'); if (!el || !el.classList.contains('bar-collapsed')) return;
    const tab = $('.rb-tab');
    const hadFocus = !!tab?.contains(document.activeElement);
    el.classList.toggle('bar-peek', !!on);
    $('#rbDot')?.setAttribute('aria-expanded', String(!!on));
    clearTimeout(peekT);
    if (on) {
      peekT = setTimeout(() => setPeek(false), PEEK_MS);
      // the dot is hidden while peeked; move focus to a tool so hiding it does not drop focus
      if (focus || hadFocus) ($('#tabTapSel') || $('#tabNotes') || $('#barToggle'))?.focus();
    } else if (hadFocus && restore) {
      $('#rbDot')?.focus();
    }
  };
  const bumpPeek = () => {
    if (!$('.reader')?.classList.contains('bar-peek')) return;
    clearTimeout(peekT);
    peekT = setTimeout(() => setPeek(false), PEEK_MS);
  };
  $('#rbDot').onclick = e => setPeek(true, { focus: e.detail === 0 });
  $('.rb-tab').addEventListener('pointerdown', bumpPeek);
  $('.rb-tab').addEventListener('focusin', bumpPeek);
  const offPeek = e => { if (!$('.reader')?.classList.contains('bar-peek') || e.target.closest?.('.rb-tab')) return; setPeek(false, { restore: false }); };
  const onPeekKey = e => { if (e.key === 'Escape' && $('.reader')?.classList.contains('bar-peek')) setPeek(false); };
  document.addEventListener('pointerdown', offPeek);
  document.addEventListener('keydown', onPeekKey);
  R.setPeek = setPeek;
  R.cleanup.push(() => { document.removeEventListener('pointerdown', offPeek); document.removeEventListener('keydown', onPeekKey); clearTimeout(peekT); });
  // 點選 tap-select mode (texts): remembered per device
  R.tapOn = () => !!store.data.settings.tapSelect;
  const setTap = on => {
    store.data.settings.tapSelect = on; store.save();
    $$('.ts-btn').forEach(b => b.setAttribute('aria-pressed', String(on)));
    $('.reader')?.classList.toggle('tool-on', on);
    $('.doc', R.root)?.classList.toggle('tapsel', on);
    if (!on) R.tapSel?.clear();
    toast(on ? t('tapOnHint') : t('tapOffHint'));
    if (on) { $('.vcoach button')?.click(); }
  };
  $$('.ts-btn').forEach(b => b.onclick = () => setTap(!R.tapOn()));
  // panel tabs: 筆記 Notes | 目錄 Contents
  const showTab = (t, focus) => {
    const toc = t === 'toc';
    $('#ptNotes').setAttribute('aria-selected', String(!toc)); $('#ptToc').setAttribute('aria-selected', String(toc));
    $('#ptNotes').tabIndex = toc ? -1 : 0; $('#ptToc').tabIndex = toc ? 0 : -1;
    $('#hlPane').hidden = toc; $('#tocPane').hidden = !toc;
    $('#panel').classList.toggle('on-toc', toc);
    store.data.settings.panelTab = toc ? 'toc' : 'notes'; store.save();
    if (toc) R.loadToc?.();
    if (focus) $(toc ? '#ptToc' : '#ptNotes').focus();
  };
  R.showTab = showTab;
  $('#ptNotes').onclick = () => showTab('notes'); $('#ptToc').onclick = () => showTab('toc');
  $('.ptabs').addEventListener('keydown', e => { if (/^Arrow(Left|Right)$|^Home$|^End$/.test(e.key)) { e.preventDefault(); showTab($('#ptToc').getAttribute('aria-selected') === 'true' ? 'notes' : 'toc', true); } });
  R.toc = null;
  R.renderToc = () => {
    const el = $('#tocList'); if (!el) return;
    renderTocList(el, R.toc, { auto: R.tocAuto, landmark: R.toc?.some(e => e.landmark), empty: R.tocMsg || t('readingOutline') });
    R.markToc?.(true);
  };
  $('#tocList').addEventListener('click', e => { const b = e.target.closest('.toc-item'); if (!b || !R.toc) return; R.gotoToc(R.toc[+b.dataset.i]); });
  // which entry are we reading? (aria-current, kept in view inside the list)
  R.markToc = (scrollList) => {
    if (!R.toc || !R.toc.length || !R.curToc) return; const i = R.curToc();
    $$('#tocList .toc-item').forEach(b => { const on = +b.dataset.i === i; b.classList.toggle('cur', on); on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); });
    if (scrollList) { const b = $('#tocList .toc-item.cur'); if (b && !$('#tocPane').hidden) b.scrollIntoView({ block: 'center' }); }
  };
  const tocTick = debounce(() => { if (!R.dead && !$('#tocPane').hidden) R.markToc(); }, 120);
  addEventListener('scroll', tocTick, { passive: true }); R.cleanup.push(() => removeEventListener('scroll', tocTick));
  R.tocTick = tocTick;
  $('#panelClose').onclick = () => toggle(false);
  $('#exportBtn').onclick = () => exportMarkdown(R);
  R.q = ''; R.onlyNotes = false;
  $('#hlSearch').oninput = debounce(e => { R.q = e.target.value.trim().toLowerCase(); renderPanel(); }, 150);
  $('#noteChip').onclick = e => { R.onlyNotes = !R.onlyNotes; e.currentTarget.setAttribute('aria-pressed', String(R.onlyNotes)); renderPanel(); };
  $$('#filters [data-f]').forEach(b => b.onclick = () => { const c = b.dataset.f; R.hidden.has(c) ? R.hidden.delete(c) : R.hidden.add(c); b.classList.toggle('off'); b.setAttribute('aria-pressed', String(!R.hidden.has(c))); renderPanel(); });
  const onScroll = () => {
    if (R.kind === 'book') return; // books keep their own chapter + scroll place (js/books.js)
    const max = document.documentElement.scrollHeight - innerHeight; const p = max > 0 ? scrollY / max : 0;
    $('#prog').style.width = (p * 100).toFixed(1) + '%';
    savePos(p);
  };
  const savePos = debounce(p => { if (!R.dead) { store.data.pos[id] = p; store.save(); } }, 400);
  addEventListener('scroll', onScroll, { passive: true }); R.cleanup.push(() => removeEventListener('scroll', onScroll));

  try {
    if (info.kind === 'text') await renderTextDoc(R);
    else if (R.kind === 'book') { if (!(await renderBookDoc(R, bookCtx)) && !R.dead) { R.kind = 'pdf'; await renderPdfDoc(R); } } // no stored file: the re-attach card
    else await renderPdfDoc(R);
  } catch (e) { console.error(e); R.root.innerHTML = `<div class="pdf-empty"><p>Could not open this document: ${esc(e.message)}</p></div>`; }
  if (R.dead) return;
  renderPanel();
  if (!$('#tocPane').hidden) R.loadToc?.();
  focusHeading();
  const p = store.data.pos[id];
  requestAnimationFrame(() => {
    if (R.dead) return;
    const d = R.vdoc && R.vdoc();
    if (p && R.kind === 'text') {
      if (d) d.scrollLeft = -p * (d.scrollWidth - d.clientWidth);
      else scrollTo(0, p * (document.documentElement.scrollHeight - innerHeight));
    }
    if (d) { R.edge(); showVCoach(R); } // after the restore, so restoring isn't mistaken for the first scroll
  });
}

// Presentational phrase wrappers for Chinese typography. Every source character
// (including typographic \n and punctuation) stays in the DOM in the same order,
// so highlight / link / tap-select offsets inside [data-anchor] stay valid.
// Punctuation is not drawn (same rule as 對話): marks sit in .ph-mark (no box);
// ，；： leave a small phrase gap and 。！？ a larger one, as padding on the
// preceding clause; enumeration 、 is hidden with no gap and does not split the
// list. Line and column breaks fall at those phrase boundaries. Source text is
// not edited.
const READ_MINOR = /[，；：,;:]/;
const READ_ENUM = /[、､]/;
const READ_MAJOR = /[。！？!?．]/;
const READ_DROP = /[「」『』《》〈〉（）()\[\]【】"'“”‘’·・—–…～~﹁﹂﹃﹄]/;
const READ_OPEN = /[「『（《〈【“‘﹁﹃(\[]/;
function phraseHTML(s) {
  if (!s) return '';
  let out = '', buf = '', gap = 0;
  const flush = () => {
    if (!buf) return;
    const cls = gap === 2 ? 'ph g2' : gap === 1 ? 'ph g1' : 'ph';
    out += `<span class="${cls}">${buf}</span>`;
    buf = '';
    gap = 0;
  };
  for (const c of s) {
    if (c === '\n') { flush(); out += `<span class="ph-nl">\n</span>`; continue; }
    if (READ_ENUM.test(c)) { buf += `<span class="ph-mark">${esc(c)}</span>`; continue; }
    if (READ_DROP.test(c)) {
      buf += `<span class="ph-mark">${esc(c)}</span>`;
      if (READ_OPEN.test(c) && buf) gap = Math.max(gap, 1);
      continue;
    }
    if (READ_MINOR.test(c)) { buf += `<span class="ph-mark">${esc(c)}</span>`; gap = Math.max(gap, 1); flush(); continue; }
    if (READ_MAJOR.test(c)) { buf += `<span class="ph-mark">${esc(c)}</span>`; gap = 2; flush(); continue; }
    if (/[\s\u3000]/.test(c)) { buf += esc(c); flush(); continue; }
    buf += esc(c);
  }
  flush();
  return out || esc(s);
}

async function renderTextDoc(R) {
  if (!window.RW_TEXTS?.[R.id]) await loadScript(`texts/${R.id}.js`);
  const blocks = window.RW_TEXTS[R.id];
  const m = R.info;
  // Zen ink art for the sutras: a sumi-e header (Tōhaku's pines, public domain), hairline section marks (CSS), a closing ensō.
  // Decorative only (aria-hidden, outside every [data-anchor]), so highlight offsets are untouched.
  const art = /^(diamond|medicine|qixin)-/.test(R.id);
  const blockHTML = (b, i) => {
    const kind = b[0];
    if (kind === 'bi') {
      return `<div class="bi-verse"><div class="bi-zh"><p data-anchor="b${i}-zh" lang="zh-Hant" class="verse">${phraseHTML(b[1])}</p></div><div class="bi-bo"><p data-anchor="b${i}-bo" lang="bo">${esc(b[2] || '')}</p></div></div>`;
    }
    if (kind === 'bo') return `<p data-anchor="b${i}" class="bo-block" lang="bo">${esc(b[1])}</p>`;
    if (kind === 'n') return `<p data-anchor="b${i}" class="ednote">${esc(b[1])}</p>`;
    const txt = m.lang.startsWith('zh') ? phraseHTML(b[1]) : esc(b[1]);
    return kind === 'h' ? `<h3 data-anchor="b${i}">${txt}</h3>` : `<p data-anchor="b${i}" class="${kind === 'v' ? 'verse' : ''}">${txt}</p>`;
  };
  R.root.innerHTML = `<article class="doc${art ? ' art' : ''}${R.id.startsWith('diamond-') ? ' div-plain' : ''}${m.bilingual ? ' bilingual' : ''}${R.tapOn() ? ' tapsel' : ''}" lang="${m.lang}">
    ${art ? `<figure class="art-head" aria-hidden="true"><img class="art-wide" src="img/art/pines-wide.webp" width="1400" height="606" alt="" loading="lazy" decoding="async"><img class="art-tall" src="img/art/pines-tall.webp" width="460" height="825" alt="" loading="lazy" decoding="async"></figure>` : ''}
    <h1>${esc(m.title)}</h1><div class="sub">${m.lang.startsWith('zh') ? phraseHTML(m.subtitle) : esc(m.subtitle)}</div>
    ${blocks.map((b, i) => blockHTML(b, i)).join('')}
    ${art ? `<div class="art-end" aria-hidden="true"><img src="img/art/enso.webp" width="560" height="560" alt="" loading="lazy" decoding="async"></div>` : ''}
    <div class="colophon">${t('source')} ${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener" lang="en">${esc(m.source)}</a>` : `<span lang="en">${esc(m.source)}</span>`}<br>${t('license')} <span lang="en">${esc(m.license)}</span></div>
  </article>`;
  R.repaint();
  if (m.lang.startsWith('zh')) setupVertical(R);
  R.tapSel = setupTapSelect(R, { isOn: R.tapOn, onCleared: () => hideBar() });
  // 目錄: section headings (or landmarks); jump keeps the place in 直排 and 橫排
  R.toc = textToc(R); R.tocMsg = '';
  // the current entry is the last heading the reader has reached (past the right edge in 直排, under the bar in 橫排)
  R.curToc = () => {
    const d = R.vdoc && R.vdoc(); let cur = 0;
    const lim = d ? d.getBoundingClientRect().right - parseFloat(getComputedStyle(d).paddingRight) - 24 : $('.rbar').getBoundingClientRect().bottom + 48;
    R.toc.forEach((e, i) => { const el = R.root.querySelector(`[data-anchor="${e.anchor}"]`); if (!el) return; const r = el.getBoundingClientRect(); if (d ? r.right >= lim : r.top <= lim) cur = i; });
    return cur;
  };
  R.gotoToc = e => {
    const el = R.root.querySelector(`[data-anchor="${e.anchor}"]`); if (!el) return;
    const d = R.vdoc && R.vdoc();
    if (d) { const dr = d.getBoundingClientRect(), r = el.getBoundingClientRect(); d.scrollLeft += r.right - (dr.right - parseFloat(getComputedStyle(d).paddingRight)); }
    else { const top = $('.rbar').getBoundingClientRect().bottom; scrollTo(0, scrollY + el.getBoundingClientRect().top - top - 16); }
    el.classList.add('flash-sec'); setTimeout(() => el.classList.remove('flash-sec'), 1400);
    if (innerWidth < 860) R.closePanel();
    setTimeout(() => R.markToc(), 60);
  };
  R.loadToc = () => R.renderToc();
  $('.doc', R.root).addEventListener('scroll', () => R.tocTick(), { passive: true });
  if (m.dialogue) setupDialogue(R, { store, $, $$, esc, announce, debounce, hideBar, fs: { toggle: () => { isFullscreen() ? exitFullscreen() : requestFullscreen(); }, sync: syncFullscreenBtns } });
}

// Optional vertical writing (直排) for Chinese sutras. Highlights are DOM-based, so they keep working.
function setupVertical(R) {
  const doc = $('.doc', R.root), seg = $('#vertSeg');
  R.vdoc = () => (doc.classList.contains('vertical') ? doc : null);
  // N14: in 直排 a column should hold at least 10 characters; cap the size for this layout only
  // If a nowrap clause is longer than the column / line, let it wrap normally so it cannot overflow.
  R.fitPhrases = () => {
    const d = doc; if (!d || !/^zh/i.test(d.getAttribute('lang') || '')) return;
    const vert = d.classList.contains('vertical');
    const cs = getComputedStyle(d);
    const room = vert
      ? d.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      : d.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (!(room > 0)) return;
    for (const s of d.querySelectorAll('.ph')) {
      s.classList.remove('ph-long');
      const size = vert ? s.offsetHeight : s.offsetWidth;
      if (size > room + 0.5) s.classList.add('ph-long');
    }
  };
  R.fitVertical = () => {
    doc.style.fontSize = ''; R.vCap = null; R.vMax = null;
    if (R.vdoc()) {
      const cs = getComputedStyle(doc), h = doc.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      R.vMax = Math.max(14, Math.floor(h / (10 * 1.12)));
      if ((store.data.settings.fs || 19) > R.vMax) { doc.style.fontSize = R.vMax + 'px'; R.vCap = R.vMax; }
    }
    const at = !!R.vMax && (store.data.settings.fs || 19) >= R.vMax;
    $$('#fontUp, #landPop [data-size="1"]').forEach(b => { b.setAttribute('aria-disabled', String(at)); b.title = at ? t('vertLimitToast') : t('largerText'); });
    R.fitPhrases();
  };
  const onRs = debounce(() => { if (!R.dead) R.fitVertical(); }, 200);
  addEventListener('resize', onRs); R.cleanup.push(() => removeEventListener('resize', onRs));
  // N8: the edge fade goes away at the end of the text
  R.edge = () => doc.classList.toggle('at-end', !!R.vdoc() && Math.abs(doc.scrollLeft) >= doc.scrollWidth - doc.clientWidth - 4);
  const apply = (on, keep = true) => {
    const anchor = keep ? R.firstVisible() : null;
    doc.classList.toggle('vertical', on);
    const rd = $('.reader'); if (rd) { rd.style.transition = 'none'; requestAnimationFrame(() => requestAnimationFrame(() => { rd.style.transition = ''; })); } // the panel swaps sides at once, no grid animation
    rd?.classList.toggle('is-vertical', on); // the bar reads right → left in 直排
    R.fitVertical();
    $$('button', seg).forEach(b => b.setAttribute('aria-pressed', String((b.dataset.v === '1') === on)));
    hideBar();
    if (!keep) return;
    requestAnimationFrame(() => {
      if (anchor) R.restoreTo(anchor); else { scrollTo(0, 0); doc.scrollLeft = 0; }
      R.edge();
      if (on) showVCoach(R);
    });
  };
  // Chinese sutras open in 直排 by default (bilingual Tara texts set verticalDefault: false). An explicit choice is remembered per text in settings.verticalByDoc.
  const prefs = (store.data.settings.verticalByDoc ||= {});
  const isOn = () => prefs[R.id] ?? (R.info.verticalDefault !== false);
  apply(isOn(), false);
  $$('button', seg).forEach(b => b.onclick = () => {
    const on = b.dataset.v === '1'; if (on === isOn()) return;
    prefs[R.id] = on; store.save(); apply(on); toast(on ? t('vertReadRtl') : t('horizText'));
  });
  // touch: a vertical swipe moves through the columns (finger up = read on)
  let t0 = null;
  doc.addEventListener('touchstart', e => { t0 = R.vdoc() && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
  doc.addEventListener('touchmove', e => {
    if (!t0 || !R.vdoc() || (!getSelection().isCollapsed && !R.tapOn())) return;
    const x = e.touches[0].clientX, y = e.touches[0].clientY, dx = x - t0.x, dy = y - t0.y;
    if (Math.abs(dy) > Math.abs(dx)) { e.preventDefault(); doc.scrollLeft += dy; }
    t0 = { x, y };
  }, { passive: false });
  // mouse wheel scrolls the vertical page sideways (right → left)
  doc.addEventListener('wheel', e => {
    if (!R.vdoc() || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); doc.scrollLeft -= e.deltaY;
  }, { passive: false });
  const save = debounce(p => { if (!R.dead) { store.data.pos[R.id] = p; store.save(); } }, 400);
  doc.addEventListener('scroll', () => {
    if (!R.vdoc()) return;
    const max = doc.scrollWidth - doc.clientWidth; const p = max > 0 ? Math.min(1, Math.abs(doc.scrollLeft) / max) : 0;
    $('#prog').style.width = (p * 100).toFixed(1) + '%'; save(p); R.edge();
    if (!bar.hidden) { if (pending) { const sel = getSelection(); if (sel.rangeCount && !sel.isCollapsed) placeBar(sel.getRangeAt(0).getBoundingClientRect()); } else hideBar(); }
  }, { passive: true });
}

// one-time cue for reading vertical text (H4)
function showVCoach(R) {
  const st = store.data.settings; if (st.seenVHint || $('.vcoach')) return;
  const doc = R.vdoc && R.vdoc(); if (!doc) return;
  const el = document.createElement('div'); el.className = 'vcoach'; el.setAttribute('role', 'status');
  const fine = matchMedia('(pointer:fine)').matches;
  el.innerHTML = fine ? `<span><b class="vc-arrow" aria-hidden="true">⇣</b> ${t('scrollToRead')}<br><small>${t('rightToLeft')}</small></span><button type="button" class="btn small ghost" aria-label="${t('dismiss')}">OK</button>`
    : `<span><b class="vc-arrow" aria-hidden="true">↑</b> ${t('swipeToRead')}<br><small>${t('rightToLeft')}</small></span><button type="button" class="btn small ghost" aria-label="${t('dismiss')}">OK</button>`;
  $('.reader-main').appendChild(el);
  const start = doc.scrollLeft; // baseline taken now, so the first real scroll dismisses (N3)
  const done = () => { if (!el.isConnected) return; el.remove(); st.seenVHint = true; store.save(); doc.removeEventListener('scroll', onSc); clearTimeout(tm); };
  const onSc = () => { if (Math.abs(doc.scrollLeft - start) > 40) done(); };
  doc.addEventListener('scroll', onSc, { passive: true });
  $('button', el).onclick = done;
  const tm = setTimeout(done, 6000);
  R.cleanup.push(() => { clearTimeout(tm); el.remove(); });
}

async function renderPdfDoc(R) {
  const blob = await files.get(R.id);
  if (R.dead) return; // N9: the reader was replaced while IndexedDB answered
  if (!blob) {
    const rec = R.id === 'peak' ? store.data.peakFile : R.info.file, n = R.hls().length;
    const sizeBit = rec.size ? ` (${fmtSize(rec.size)})` : '';
    const keepBit = n ? t('highlightsWillReappear', { n, s: sOne(n) }) : '';
    R.root.innerHTML = rec ? `<div class="pdf-empty"><h2>${esc(R.info.title)}</h2>
      <p>${t('reattachPdf', { name: esc(rec.name), size: sizeBit, keep: keepBit })}</p>
      <button class="btn primary" id="upHere">${t('chooseNamed', { name: esc(rec.name) })}</button></div>`
      : `<div class="pdf-empty"><h2>${esc(R.info.title)}</h2><p>${esc(R.info.subtitle)}</p>
      <p>${t('noPdfYet')}</p><button class="btn primary" id="upHere">${t('uploadPdf')}</button></div>`;
    $('#upHere', R.root).onclick = () => pickFile(R.id === 'peak' ? 'peak' : rec ? R.id : 'new');
    return;
  }
  const lib = await getPdfjs();
  if (R.dead) return;
  R.root.innerHTML = `<div class="pdfdoc" id="pdfdoc"><p class="hint">${t('loadingPdf')}</p></div>`;
  const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: 'vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: 'vendor/pdfjs/standard_fonts/' }).promise;
  if (R.dead) return;
  R.pdf = pdf;
  const first = await pdf.getPage(1); const base = first.getViewport({ scale: 1 });
  const host = $('#pdfdoc');
  const io = new IntersectionObserver(ents => ents.forEach(e => { if (e.isIntersecting) renderPage(+e.target.dataset.page); }), { rootMargin: '800px 0px' });
  R.cleanup.push(() => io.disconnect(), () => pdf.destroy());
  const rendered = new Map(); // page -> {scale, promise}
  const pageSizes = {};
  function scaleFor(vp) {
    const avail = Math.min(host.clientWidth - 48, 820);
    return (avail / vp.width) * (store.data.settings.pdfZoom || 1);
  }
  function layout() {
    host.innerHTML = ''; rendered.clear(); io.disconnect();
    for (let i = 1; i <= pdf.numPages; i++) {
      const vp = pageSizes[i] || base; const s = scaleFor(vp);
      const d = document.createElement('div'); d.className = 'page'; d.dataset.page = i;
      d.style.width = Math.floor(vp.width * s) + 'px'; d.style.height = Math.floor(vp.height * s) + 'px';
      d.innerHTML = `<span class="pno">${i}</span>`;
      host.appendChild(d); io.observe(d);
    }
  }
  async function renderPage(n) {
    if (rendered.has(n)) return rendered.get(n);
    const pr = (async () => {
      const page = await pdf.getPage(n); if (R.dead) return;
      const vp1 = page.getViewport({ scale: 1 }); pageSizes[n] = vp1;
      const scale = scaleFor(vp1); const vp = page.getViewport({ scale });
      const d = host.querySelector(`.page[data-page="${n}"]`); if (!d) return;
      d.style.width = Math.floor(vp.width) + 'px'; d.style.height = Math.floor(vp.height) + 'px';
      d.style.setProperty('--scale-factor', scale);
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const canvas = document.createElement('canvas'); canvas.width = Math.floor(vp.width * dpr); canvas.height = Math.floor(vp.height * dpr);
      const tl = document.createElement('div'); tl.className = 'textLayer'; tl.dataset.anchor = 'p' + n;
      d.prepend(canvas); d.appendChild(tl);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
      const textLayer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: vp });
      await textLayer.render();
      if (R.dead) return;
      R.paint(tl);
    })().catch(e => console.warn('page', n, e));
    rendered.set(n, pr); return pr;
  }
  R.renderPage = renderPage;
  R.pageSize = n => pageSizes[n] || base;
  // 目錄 for PDFs: the outline if there is one, else headings detected from the text layer (on first open of the tab)
  R.tocMsg = t('readingOutline');
  R.loadToc = async () => {
    if (R.tocLoading || R.toc) { R.renderToc(); return; }
    R.tocLoading = true; R.renderToc();
    let t = await pdfOutline(pdf);
    if (R.dead) return;
    if (!t) { R.tocAuto = true; R.tocMsg = 'No outline in this PDF — looking for headings… 自動偵測標題中'; R.renderToc();
      t = await pdfDetect(pdf, (n, N) => { R.tocMsg = `No outline in this PDF — looking for headings… ${n}/${N}`; if (!R.toc) R.renderToc(); }, () => R.dead); }
    if (R.dead || !t) return;
    R.toc = t; R.tocLoading = false; R.renderToc();
  };
  const pageAt = () => { const top = $('.rbar').getBoundingClientRect().bottom + 24; const pg = $$('.page', host).find(p => p.getBoundingClientRect().bottom > top); return pg ? [+pg.dataset.page, pg] : [1, null]; };
  R.curToc = () => {
    const [n, pg] = pageAt(); const vp = R.pageSize(n); const s = pg ? pg.offsetHeight / vp.height : 1;
    const y = pg ? ($('.rbar').getBoundingClientRect().bottom + 24 - pg.getBoundingClientRect().top) / s : 0; // points from the page top
    let cur = 0; R.toc.forEach((e, i) => { if (e.page != null && (e.page < n || (e.page === n && (e.top == null || vp.height - e.top <= y + 4)))) cur = i; }); return cur;
  };
  R.gotoToc = async e => {
    if (e.page == null) return;
    const pg = $(`.page[data-page="${e.page}"]`, host); if (!pg) return;
    await R.renderPage(e.page); if (R.dead) return;
    const vp = R.pageSize(e.page), s = pg.offsetHeight / vp.height;
    const off = e.top != null ? Math.max(0, (vp.height - e.top) * s - 12) : 0;
    const top = $('.rbar').getBoundingClientRect().bottom;
    scrollTo(0, scrollY + pg.getBoundingClientRect().top + off - top - 8);
    if (innerWidth < 860) R.closePanel();
    setTimeout(() => R.markToc(), 80);
  };
  R.relayout = debounce(() => { const p = scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight); layout(); scrollTo(0, p * (document.documentElement.scrollHeight - innerHeight)); }, 150);
  const onResize = debounce(() => R.relayout(), 300);
  addEventListener('resize', onResize); R.cleanup.push(() => removeEventListener('resize', onResize));
  layout();
  const p = store.data.pos[R.id]; if (p) scrollTo(0, p * (document.documentElement.scrollHeight - innerHeight));
}

function orderKey(h) { const p = h.parts[0]; return [+p.c.slice(1), p.s]; }
// ensō: a 300° brush circle for quiet empty and finished states (P6)
const ENSO = `<svg class="enso" width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 4 A16 16 0 1 1 6.14 12" fill="none" stroke="var(--line-strong)" stroke-width="1.5" stroke-linecap="round"/></svg>`;
// nearest preceding heading for each container (N6 section context)
function sectionMap(R) {
  if (R.secMap) return R.secMap;
  const map = {}; let cur = '';
  for (const c of R.containers()) { if (c.tagName === 'H3') cur = c.textContent.split('『')[0].trim(); map[c.dataset.anchor] = cur; }
  return (R.secMap = map);
}
const grow = ta => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
function openNote(id) {
  const item = $(`.hl-item[data-id="${id}"]`); if (!item) return;
  item.classList.add('writing', 'open'); const ta = $('textarea', item);
  grow(ta); ta.scrollIntoView({ block: 'nearest' }); ta.focus();
}
function renderPanel() {
  const R = reader; if (!R) return;
  const all = R.hls().slice().sort((a, b) => { const x = orderKey(a), y = orderKey(b); return x[0] - y[0] || x[1] - y[1]; });
  $('#hlCount').textContent = all.length ? `(${all.length})` : '';
  $('#railCount').textContent = all.length || '';
  const q = R.q || '';
  const list = all.filter(h => !R.hidden.has(h.color) && (!R.onlyNotes || h.note) && (!q || (tidyCJK(h.quote) + ' ' + (h.note || '')).toLowerCase().includes(q)));
  $$('#filters [data-f]').forEach(b => { $('.n', b).textContent = all.filter(h => h.color === b.dataset.f).length; });
  const el = $('#hlList');
  // P6: an empty panel shows only a quiet hint; search appears from 6 highlights on
  const panel = $('#panel'); panel.classList.toggle('is-empty', !all.length); panel.classList.toggle('few', all.length < 6);
  const links = R.links().filter(l => l.id !== '__pending' && (!q || (tidyCJK(l.src.quote) + ' ' + tidyCJK(l.dst.quote)).toLowerCase().includes(q)));
  const where2 = p => R.kind === 'pdf' ? `p. ${p.c.slice(1)}` : '';
  const linksHtml = links.length ? `<section class="lk-sec" aria-label="${t('linksHeading')}"><h5 class="lk-h">${t('linksHeading')} <span class="hint">${links.length}</span></h5><ul class="lk-list">${links.map(l => `<li class="lk-item" data-lid="${l.id}">
      <button type="button" class="lk-go" data-go="src" title="${t('goToLink')}">${esc(clip(l.src.quote))}${where2(l.src.parts[0]) ? ` <span class="hint">${where2(l.src.parts[0])}</span>` : ''}</button><span class="lk-arrow" aria-hidden="true">→</span>
      <button type="button" class="lk-go" data-go="dst" title="${t('goToTarget')}">${esc(clip(l.dst.quote))}${where2(l.dst.parts[0]) ? ` <span class="hint">${where2(l.dst.parts[0])}</span>` : ''}</button>
      <button type="button" class="lk-del" aria-label="${t('removeLinkAria', { quote: esc(clip(l.src.quote)) })}" title="${t('removeLink')}">✕</button></li>`).join('')}</ul></section>` : '';
  if (!all.length && links.length) { panel.classList.remove('is-empty'); el.innerHTML = linksHtml; wireLinks(el); return; }
  if (!all.length) { el.innerHTML = `<div class="empty-state">${ENSO}<p>${t('emptyHl')}</p>
    <p class="hint">${t('emptyHlHint')}</p></div>`; return; }
  const sec = R.kind === 'text' ? sectionMap(R) : {};
  // keep in-progress UI state (open items, focus) across re-renders
  const openIds = new Set($$('.hl-item.open', el).map(x => x.dataset.id));
  const focusId = document.activeElement?.closest?.('.hl-item')?.dataset.id;
  el.innerHTML = list.map(h => {
    const where = R.kind === 'pdf' ? `p. ${h.parts[0].c.slice(1)}` : sec[h.parts[0].c] || '';
    const short = tidyCJK(h.quote).slice(0, 30);
    return `<div class="hl-item${h.note ? ' has-note' : ''}${openIds.has(h.id) ? ' open' : ''}" data-id="${h.id}" style="--c:${COLORS[h.color]}">
      ${where ? `<div class="where hint">${esc(where)}</div>` : ''}
      <div class="q" role="link" tabindex="0" title="${t('jumpToPassage')}">${esc(tidyCJK(h.quote))}</div>
      <textarea placeholder="${esc(R.L.ph)}" aria-label="${t('noteFor', { quote: esc(short) })}" rows="1">${esc(h.note)}</textarea>
      <div class="foot"><button class="addnote" data-act="note">${t('addNote')}</button><span class="grow"></span>
        <button class="more" data-act="more" aria-expanded="${openIds.has(h.id)}" aria-label="${t('moreActions', { quote: esc(short) })}" title="${t('colourCardDelete')}">⋯</button></div>
      <div class="meta">${Object.keys(COLORS).map(c => `<button class="dot sw-${c}" data-color="${c}" title="${colorName(c)}" aria-label="${t('colorAria', { color: colorName(c) })}" aria-pressed="${c === h.color}">${c === h.color ? '●' : '○'}</button>`).join('')}
        <span class="grow"></span><button data-act="card">${t('plusCard')}</button><button data-act="del">${t('delete')}</button></div>
    </div>`; }).join('') || `<p class="empty">${q || R.onlyNotes ? t('noHlMatch') : t('noHlColor')}</p>`;
  if (linksHtml) { el.insertAdjacentHTML('afterbegin', linksHtml); wireLinks(el); }
  $$('.hl-item', el).forEach(item => {
    const h = R.hls().find(x => x.id === item.dataset.id);
    $$('.meta [data-color]', item).forEach(b => { b.onclick = () => { h.color = b.dataset.color; store.touch(h); store.save(); R.repaint(h.parts.map(p => p.c)); renderPanel(); }; });
    const qd = $('.q', item); qd.onclick = () => jumpTo(h); qd.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); jumpTo(h); } };
    const ta = $('textarea', item);
    if (h.note) requestAnimationFrame(() => grow(ta));
    const saveNote = debounce(() => { const had = !!h.note; h.note = ta.value; store.touch(h); store.save(); item.classList.toggle('has-note', !!h.note); if (had !== !!h.note) R.repaint(h.parts.map(p => p.c)); }, 300);
    ta.oninput = () => { grow(ta); saveNote(); };
    ta.onblur = () => { if (!ta.value.trim()) item.classList.remove('writing'); };
    $('[data-act=note]', item).onclick = () => openNote(h.id);
    const more = $('[data-act=more]', item);
    more.onclick = () => { const o = item.classList.toggle('open'); more.setAttribute('aria-expanded', String(o)); };
    $('[data-act=del]', item).onclick = () => removeHl(h.id);
    // N11: a card made from the panel is linked to its highlight too
    $('[data-act=card]', item).onclick = () => openCardDialog({ term: h.quote.length > 60 ? h.quote.slice(0, 60) : h.quote, context: h.context || h.quote, docId: R.id, origin: { R, hlId: h.id } });
  });
  if (focusId) { const f = $(`.hl-item[data-id="${focusId}"] .more`, el); if (f && el.contains(f)) f.focus({ preventScroll: true }); }
}

function wireLinks(el) {
  $$('.lk-item', el).forEach(li => {
    const lid = li.dataset.lid;
    $$('.lk-go', li).forEach(b => b.onclick = () => { const L = reader.links().find(l => l.id === lid); if (!L) return;
      const src = b.dataset.go === 'src'; if (innerWidth < 860) reader.closePanel();
      showParts(reader, src ? L.src.parts : L.dst.parts, src ? 'xl' : 'xt', lid); });
    $('.lk-del', li).onclick = () => removeLink(lid);
  });
}
async function jumpTo(h) {
  const R = reader; const p = h.parts[0];
  if (R.mode === 'dlg') { R.toReading(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }
  if (R.kind === 'book' && R.showAnchor) await R.showAnchor(p.c);
  if (R.kind === 'pdf') {
    const n = +p.c.slice(1); const pg = $(`.page[data-page="${n}"]`); pg?.scrollIntoView({ block: 'center' });
    await R.renderPage(n);
  }
  const m = $(`mark[data-id="${h.id}"]`);
  if (m) { m.scrollIntoView({ block: 'center', behavior: 'smooth' }); $$(`mark[data-id="${h.id}"]`).forEach(x => { x.classList.add('flash'); setTimeout(() => x.classList.remove('flash'), 1400); }); }
  if (innerWidth < 860) R.closePanel();
}

function removeHl(id) {
  const R = reader; const arr = R.hls(); const i = arr.findIndex(h => h.id === id); if (i < 0) return;
  const [h] = arr.splice(i, 1); store.tomb(h.id); store.save(); R.repaint(h.parts.map(p => p.c)); renderPanel();
  toast(h.note ? t('hlNoteRemoved') : t('hlRemoved'), { label: t('undo'), fn: () => {
    if (reader !== R) return; arr.splice(Math.min(i, arr.length), 0, h); store.touch(h); store.save(); R.repaint(h.parts.map(p => p.c)); renderPanel(); } });
}

// roving tabindex (N5a): highlights are one Tab stop; arrow keys move between them
function rove(R) {
  const marks = $$('mark.hl[role=button]', R.root); if (!marks.length) return;
  let cur = R.roveId && marks.find(m => m.dataset.id === R.roveId);
  if (!cur) { cur = marks[0]; R.roveId = cur.dataset.id; }
  for (const m of marks) m.tabIndex = m === cur ? 0 : -1;
}
function moveMark(from, dir) {
  const R = reader; const marks = $$('mark.hl[role=button]', R.root);
  const i = marks.indexOf(from); const to = marks[Math.max(0, Math.min(marks.length - 1, i + dir))];
  if (!to || to === from) return;
  from.tabIndex = -1; to.tabIndex = 0; R.roveId = to.dataset.id;
  to.focus({ preventScroll: true }); to.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function focusMark(id) {
  const R = reader; if (!R) return;
  const m = $(`mark.hl[role=button][data-id="${id}"]`, R.root); if (!m) return;
  R.roveId = id; rove(R); m.focus({ preventScroll: true });
}

// highlights that have a flashcard made from them get a thin ai underline (M2)
function decorateCards(container, R) {
  const ids = new Set(store.data.cards.filter(c => c.docId === R.id && c.hlId).map(c => c.hlId));
  $$('mark.hl', container).forEach(m => m.classList.toggle('has-card', ids.has(m.dataset.id)));
}

function addHighlight(color, sel) {
  const R = reader;
  const h = { id: uid(), color, parts: sel.parts, quote: sel.quote, context: sel.context, note: '', created: Date.now(), mt: Date.now() };
  R.hls().push(h); store.save(); askPersist(); R.repaint(h.parts.map(p => p.c)); renderPanel();
  getSelection().removeAllRanges();
  return h;
}

function exportMarkdown(R) {
  const m = R.info; const hl = R.hls().slice().sort((a, b) => { const x = orderKey(a), y = orderKey(b); return x[0] - y[0] || x[1] - y[1]; });
  const cards = store.data.cards.filter(c => c.docId === R.id);
  let md = `# ${m.title}\n\n_${m.subtitle}_\n\n`;
  if (m.url) md += t('mdSource', { source: m.source, url: m.url, license: m.license }) + '\n\n';
  md += t('mdExported', { when: new Date().toLocaleString(loc()) }) + '\n\n' + t('mdHlNotes', { n: hl.length }) + '\n\n';
  for (const h of hl) {
    md += `${emojiOf(h.color)}${R.kind === 'pdf' ? ` **p. ${h.parts[0].c.slice(1)}**` : ''}\n> ${tidyCJK(h.quote).replace(/\n/g, '\n> ')}\n\n`;
    if (h.note) md += `${t('mdNote')} ${h.note.replace(/\n/g, '  \n')}\n\n`;
  }
  const links = R.links();
  if (links.length) {
    md += t('mdLinks', { n: links.length }) + '\n\n';
    const pg = p => R.kind === 'pdf' ? ` (p. ${p.c.slice(1)})` : '';
    for (const l of links) md += `- 「${tidyCJK(l.src.quote)}」${pg(l.src.parts[0])} → 「${tidyCJK(l.dst.quote)}」${pg(l.dst.parts[0])}\n`;
    md += '\n';
  }
  if (cards.length) {
    md += t('mdCards', { n: cards.length }) + '\n\n' + t('mdCardHead') + '\n|---|---|---|\n';
    const cell = s => (s || '').replace(/\|/g, '\\|').replace(/\n/g, '<br>');
    for (const c of cards) md += `| **${cell(c.term)}** | ${cell(c.def)} | ${cell(c.context)} |\n`;
  }
  download(`${m.title.replace(/\s*[:：]\s*/g, ' - ').replace(/[\\/:*?"<>|]+/g, '_')} - notes.md`, md);
  toast(t('mdExportedToast'));
}

// ---------- selection toolbar ----------
const bar = $('#selbar');
let pending = null, activeHl = null;
let barReturn = null; // the mark to give focus back to when a keyboard user leaves the toolbar
function hideBar() { bar.hidden = true; pending = null; activeHl = null; }
function focusBar() { ($('.sw.cur', bar) || $('.sw', bar)).focus(); }
// keyboard opened the bar? (a Shift/arrow selection keeps focus in the text so the selection can still grow)
const keyOpened = () => lastInput === 'key' && lastKey && !lastKey.shiftKey && !/^Arrow|^Home$|^End$|^Page/.test(lastKey.key);
function placeBar(rect) {
  bar.hidden = false;
  $('.vcoach button')?.click();
  const touch = matchMedia('(pointer: coarse)').matches || innerWidth < 600;
  bar.classList.toggle('docked', touch);
  if (touch) { bar.style.left = ''; bar.style.top = ''; return; } // docked above the bottom edge (CSS), clear of the OS selection menu
  const bw = bar.offsetWidth, bh = bar.offsetHeight;
  let x = rect.left + rect.width / 2 - bw / 2; x = Math.max(8, Math.min(innerWidth - bw - 8, x));
  let y = touch ? rect.bottom + 12 : rect.top - bh - 10;
  if (y < 64) y = rect.bottom + 10;
  if (y + bh > innerHeight - 8) y = Math.max(64, rect.top - bh - 10);
  y = Math.max(64, Math.min(innerHeight - bh - 8, y));
  bar.style.left = x + 'px'; bar.style.top = y + 'px';
}
function readSelection() {
  if (!reader) return null;
  const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  if (!reader.root.contains(r.commonAncestorContainer)) return null;
  const parts = rangeToParts(r, reader.root); if (!parts.length) return null;
  const quote = partsText(parts, reader.root); if (!quote) return null;
  const c0 = reader.root.querySelector(`[data-anchor="${parts[0].c}"]`);
  const context = sentenceAround(containerText(c0), parts[0].s, parts[0].e);
  return { parts, quote, context, rect: r.getBoundingClientRect() };
}
const onSelChange = debounce(() => {
  const s = readSelection();
  if (reader?.linkSrc) { reader.linkDst = s; updateBanner(); if (s) bar.hidden = true; return; }
  if (!s) { if (!activeHl && !bar.matches(':hover')) { bar.hidden = true; pending = null; } return; }
  pending = s; activeHl = null; barReturn = null;
  $('[data-act=remove]', bar).hidden = true; $$('.sw', bar).forEach(b => b.classList.remove('cur'));
  placeBar(s.rect);
  if (keyOpened()) focusBar();
}, 180);
document.addEventListener('selectionchange', onSelChange);
addEventListener('scroll', () => { if (!bar.hidden) { if (pending) { const sel = getSelection(); if (sel.rangeCount && !sel.isCollapsed) placeBar(sel.getRangeAt(0).getBoundingClientRect()); } else hideBar(); } }, { passive: true });
bar.addEventListener('pointerdown', e => e.preventDefault()); // keep selection alive
bar.addEventListener('mousedown', e => e.preventDefault());
document.addEventListener('click', e => {
  if (bar.contains(e.target)) return;
  if (!$('#ctxMenu').hidden && !e.target.closest('#ctxMenu')) closeCtx();
  const lk = e.target.closest?.('.xl, .xt');
  if (lk && reader && getSelection().isCollapsed && !reader.linkSrc) { followLink(lk); return; }
  const m = e.target.closest?.('mark.hl');
  if (m && reader && getSelection().isCollapsed) { openMarkBar(m); return; }
  if (getSelection().isCollapsed) hideBar();
});
function openMarkBar(m) {
  const h = reader && reader.hls().find(x => x.id === m.dataset.id); if (!h) return;
  activeHl = h; pending = null;
  $('[data-act=remove]', bar).hidden = false;
  $$('.sw', bar).forEach(b => b.classList.toggle('cur', b.dataset.color === h.color));
  placeBar(m.getBoundingClientRect());
  barReturn = lastInput === 'key' ? h.id : null;
  if (barReturn) focusBar();
}
// ←/→ move between toolbar buttons, Esc leaves it (N5b)
bar.addEventListener('keydown', e => {
  const btns = $$('button:not([hidden])', bar); const i = btns.indexOf(document.activeElement);
  if (i < 0) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); btns[(i + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length].focus(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); btns[e.key === 'Home' ? 0 : btns.length - 1].focus(); }
});
bar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !reader) return;
  const R = reader;
  const back = lastInput === 'key';
  if (b.dataset.color) {
    let id = null;
    if (activeHl) { id = activeHl.id; activeHl.color = b.dataset.color; store.touch(activeHl); store.save(); R.repaint(activeHl.parts.map(p => p.c)); renderPanel(); announce(t('colourChanged')); }
    else if (pending) { id = addHighlight(b.dataset.color, pending).id; announce(t('highlighted')); }
    hideBar(); if (back && id) focusMark(id); return;
  }
  const act = b.dataset.act;
  if (act === 'remove' && activeHl) { removeHl(activeHl.id); hideBar(); if (back) { const m = $('mark.hl[role=button]', R.root); m ? focusMark(m.dataset.id) : $('#panelBtn').focus(); } }
  if (act === 'note') {
    const h = activeHl || (pending && addHighlight('yellow', pending)); hideBar(); if (!h) return;
    R.openPanel(); R.hidden.delete(h.color); renderPanel();
    setTimeout(() => openNote(h.id), 280);
  }
  if (act === 'link') {
    const src = activeHl ? { parts: activeHl.parts, quote: activeHl.quote } : pending ? { parts: pending.parts, quote: pending.quote } : null;
    getSelection().removeAllRanges(); hideBar(); if (src) startLink(src); return;
  }
  if (act === 'card') {
    if (activeHl) openCardDialog({ term: activeHl.quote, context: activeHl.context || activeHl.quote, docId: R.id, origin: { R, hlId: activeHl.id } });
    else if (pending) openCardDialog({ term: pending.quote, context: pending.context, docId: R.id, origin: { R, sel: pending } });
    getSelection().removeAllRanges(); hideBar();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (dlg.open) return;
    if (!$('#ctxMenu').hidden) { closeCtx(); return; }
    if (reader?.linkSrc) { cancelLink(); return; }
    if (!$('#backPill').hidden) { $('#backPill').hidden = true; return; }
    if (!bar.hidden) { const back = barReturn; hideBar(); if (back) focusMark(back); return; }
    if (reader && reader.sheetOpen && reader.sheetOpen()) { reader.closePanel(); return; }
    return;
  }
  if (!reader || dlg.open || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = document.activeElement?.tagName; if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  // links: Enter on a focused link follows it
  const lk = document.activeElement?.closest?.('.xl, .xt');
  if (lk && e.key === 'Enter' && !reader.linkSrc) { e.preventDefault(); followLink(lk); return; }
  // keyboard path to highlights (L6): Enter/Space on a focused mark opens the toolbar
  const m = document.activeElement?.closest?.('mark.hl');
  if (m && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openMarkBar(m); return; }
  if (m && /^Arrow/.test(e.key)) {
    const v = !!(reader.vdoc && reader.vdoc());
    const next = v ? (e.key === 'ArrowLeft' || e.key === 'ArrowDown') : (e.key === 'ArrowRight' || e.key === 'ArrowDown');
    e.preventDefault(); moveMark(m, next ? 1 : -1); return;
  }
  if (activeHl && !bar.hidden && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); $('[data-act=remove]', bar).click(); return; }
  // with a text selection (or an active highlight): 1–4 colours, N note, C card
  if (bar.hidden || !(pending || activeHl)) return;
  const k = e.key.toLowerCase(); const map = { 1: 'yellow', 2: 'green', 3: 'pink', 4: 'blue' };
  const btn = map[k] ? $(`.sw[data-color="${map[k]}"]`, bar) : k === 'n' ? $('[data-act=note]', bar) : k === 'c' ? $('[data-act=card]', bar) : k === 'l' ? $('[data-act=link]', bar) : null;
  if (btn) { e.preventDefault(); btn.click(); }
});

// ---------- cross-reference links (連結) ----------
const banner = $('#linkBanner'), ctx = $('#ctxMenu'), pill = $('#backPill');
const clip = s => { s = tidyCJK(s || '').replace(/\s+/g, ' ').trim(); return s.length > 24 ? s.slice(0, 24) + '…' : s; };
function startLink(src) {
  const R = reader; if (!R) return;
  R.linkSrc = src; R.linkDst = null; document.body.classList.add('link-mode');
  banner.hidden = false; updateBanner();
  R.tempSrc = { id: '__pending', doc: R.id, src, dst: { parts: [], quote: '' } };
  R.repaint(src.parts.map(p => p.c));   // preview the source while picking (in memory only, never saved)
  $('[data-lb=cancel]', banner).focus({ preventScroll: true });
}
function dropTemp(R) { const keys = R.tempSrc?.src.parts.map(p => p.c); R.tempSrc = null; if (keys) R.repaint(keys); }
function endLink() { const R = reader; if (R) { dropTemp(R); R.linkSrc = R.linkDst = null; } banner.hidden = true; document.body.classList.remove('link-mode'); }
function cancelLink() { endLink(); getSelection().removeAllRanges(); announce(t('linkingCancelled')); }
function updateBanner() {
  const R = reader; if (!R?.linkSrc) return;
  const d = R.linkDst;
  $('.lb-text', banner).innerHTML = d ? `「${esc(clip(R.linkSrc.quote))}」<span class="lb-arrow">→</span>「${esc(clip(d.quote))}」`
    : `<b>${t('selectTarget')}</b> <span class="hint">· ${t('fromQuote', { quote: esc(clip(R.linkSrc.quote)) })}</span>`;
  $('[data-lb=ok]', banner).hidden = !d;
}
banner.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); }); // keep the target selection alive
banner.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
banner.addEventListener('click', e => {
  const b = e.target.closest('[data-lb]'); if (!b || !reader) return;
  if (b.dataset.lb === 'cancel') cancelLink();
  else if (b.dataset.lb === 'toc') { reader.openPanel(); reader.showTab('toc'); }
  else if (b.dataset.lb === 'ok') {
    const R = reader, d = R.linkDst || readSelection(); if (!d) return;
    dropTemp(R);
    const L = store.touch({ id: 'lk' + uid(), doc: R.id, src: R.linkSrc, dst: { parts: d.parts, quote: d.quote }, created: Date.now() });
    store.data.links.push(L);
    if (!store.save()) { store.data.links.pop(); toast(t('linkNotSaved')); return; }
    R.linkSrc = R.linkDst = null; banner.hidden = true; document.body.classList.remove('link-mode');
    getSelection().removeAllRanges();
    R.repaint([...L.src.parts, ...L.dst.parts].map(p => p.c)); renderPanel();
    toast(t('linkedToast'));
  }
});
async function showParts(R, parts, cls, lid) {
  if (R.toReading && R.mode === 'dlg') { R.toReading(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }
  if (R.kind === 'book' && R.showAnchor) await R.showAnchor(parts[0].c);
  if (R.kind === 'pdf') { const n = +parts[0].c.slice(1); $(`.page[data-page="${n}"]`)?.scrollIntoView({ block: 'center' }); await R.renderPage(n); }
  const els = $$(`.${cls}[data-lid="${lid}"]`, R.root); if (!els.length) return null;
  // smooth only for short hops; long jumps go instantly so the flash is seen
  const b = els[0].getBoundingClientRect(), far = Math.abs(b.top - innerHeight / 2) > innerHeight * 1.5 || Math.abs(b.left - innerWidth / 2) > innerWidth * 1.5;
  els[0].scrollIntoView({ block: 'center', inline: 'center', behavior: far || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  els.forEach(x => { x.classList.remove('flash'); void x.offsetWidth; x.classList.add('flash'); setTimeout(() => x.classList.remove('flash'), 1600); });
  return els[0];
}
async function followLink(el) {
  const R = reader; if (!R) return;
  const L = R.links().find(l => l.id === el.dataset.lid); if (!L) return;
  const toTarget = el.classList.contains('xl');
  const dest = await showParts(R, toTarget ? L.dst.parts : L.src.parts, toTarget ? 'xt' : 'xl', L.id);
  if (innerWidth < 860 && R.sheetOpen()) R.closePanel();
  // Back returns to where the jump started
  pill.hidden = false; pill.textContent = toTarget ? '← ' + t('backToLink') : '← ' + t('back');
  pill.onclick = () => { pill.hidden = true; showParts(R, toTarget ? L.src.parts : L.dst.parts, toTarget ? 'xl' : 'xt', L.id).then(x => x?.focus({ preventScroll: true })); };
  dest?.focus({ preventScroll: true });
  announce(toTarget ? t('jumpedToLink') : t('jumpedBack'));
}
function removeLink(lid) {
  const R = reader; const i = store.data.links.findIndex(l => l.id === lid); if (i < 0) return;
  const [L] = store.data.links.splice(i, 1); store.tomb(lid); store.save();
  R?.repaint([...L.src.parts, ...L.dst.parts].map(p => p.c)); renderPanel(); toast(t('linkRemoved'));
}
// custom context menu, only when text is selected in the reader (otherwise the browser's own menu)
function closeCtx() { ctx.hidden = true; }
document.addEventListener('contextmenu', e => {
  if (!reader || reader.linkSrc || !reader.root.contains(e.target)) return;
  const s = readSelection(); if (!s) return;
  e.preventDefault(); pending = s; bar.hidden = true;
  ctx.hidden = false;
  const w = ctx.offsetWidth, h = ctx.offsetHeight;
  ctx.style.left = Math.max(8, Math.min(innerWidth - w - 8, e.clientX)) + 'px'; ctx.style.top = Math.max(8, Math.min(innerHeight - h - 8, e.clientY)) + 'px';
  $('button', ctx).focus({ preventScroll: true });
});
ctx.addEventListener('pointerdown', e => e.preventDefault()); ctx.addEventListener('mousedown', e => e.preventDefault());
ctx.addEventListener('keydown', e => { const b = $$('button', ctx), i = b.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length].focus(); }
  if (e.key === 'Tab') { e.preventDefault(); closeCtx(); } });
ctx.addEventListener('click', async e => {
  const b = e.target.closest('[data-ctx]'); if (!b) return; closeCtx();
  const s = pending || readSelection(); if (!s || !reader) return;
  if (b.dataset.ctx === 'link') { getSelection().removeAllRanges(); startLink({ parts: s.parts, quote: s.quote }); }
  else if (b.dataset.ctx === 'hl') { addHighlight('yellow', s); getSelection().removeAllRanges(); announce(t('highlighted')); }
  else if (b.dataset.ctx === 'copy') { try { await navigator.clipboard.writeText(tidyCJK(getSelection().toString() || s.quote)); toast(t('copied')); } catch { toast(t('copyFailed')); } }
});
addEventListener('scroll', () => { if (!ctx.hidden) closeCtx(); }, { passive: true });

// ---------- flashcard dialog ----------
const dlg = $('#cardDlg'), form = $('#cardForm');
let editing = null, cardOrigin = null, dupCard = null;
const isEnglish = t => /^[A-Za-z][A-Za-z'’\- ]{0,40}$/.test(t.trim()) && t.trim().split(/\s+/).length <= 3;
function openCardDialog({ term = '', context = '', docId = null, card = null, origin = null }) {
  editing = card; cardOrigin = card ? null : origin;
  term = tidyCJK(term.replace(/\s+/g, ' ').trim()).replace(/^[“"‘'(\[「『]+|[”"’'.,;:!?)\]」』，。、；：！？]+$/g, '');
  form.term.value = card ? card.term : term;
  form.def.value = card ? card.def || '' : '';
  form.context.value = card ? card.context || '' : context;
  const d = docInfo(card ? card.docId : docId);
  $('#cardSrc').textContent = t('source') + ': ' + (d ? d.short : t('addedManually'));
  form.dataset.doc = card ? card.docId || '' : docId || '';
  $('#cardDlgTitle').textContent = card ? t('editCard') : t('addCard');
  $('#cardDelete').hidden = !card;
  $('#lookupMsg').textContent = isEnglish(form.term.value) ? '' : t('zhLongDefHint');
  // duplicate check for new cards (M2)
  const termKey = form.term.value.trim().toLowerCase();
  dupCard = card ? null : store.data.cards.find(c => c.term.trim().toLowerCase() === termKey) || null;
  $('#openDup').hidden = !dupCard;
  $('#cardSave').textContent = dupCard ? t('saveAnyway') : t('save');
  dlg.returnValue = '';
  dlg.showModal();
  if (dupCard) $('#lookupMsg').textContent = t('alreadyInDeck', { n: dupCard.box || 1 });
  // auto lookup only for single English words; phrases keep the manual button (M10)
  if (!card && !dupCard && isEnglish(form.term.value) && form.term.value.trim().split(/\s+/).length === 1) lookup();
  else if (!card && !dupCard) form.def.focus();
}
$('#openDup').onclick = () => { const d = dupCard; if (!d) return; dlg.close('cancel'); setTimeout(() => openCardDialog({ card: d }), 0); };
$('#cardCancel').onclick = () => dlg.close('cancel');
form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (form.term.value.trim()) dlg.close('save'); } });
form.addEventListener('submit', e => { e.preventDefault(); if (form.term.value.trim()) dlg.close('save'); });
async function lookup() {
  const word = form.term.value.trim(); const msg = $('#lookupMsg');
  if (!isEnglish(word)) { msg.textContent = t('lookupEnglishOnly'); return; }
  if (!navigator.onLine) { msg.textContent = t('lookupOffline'); return; }
  msg.textContent = t('lookingUp');
  try {
    const r = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word.toLowerCase()));
    if (!r.ok) { msg.textContent = r.status === 404 ? t('noDictEntry') : t('lookupFailed', { msg: r.status }); return; }
    const data = await r.json(); const e = data[0];
    const lines = [];
    const ph = e.phonetic || e.phonetics?.find(p => p.text)?.text; if (ph) lines.push(ph);
    for (const m of e.meanings.slice(0, 3)) for (const d of m.definitions.slice(0, 2)) lines.push(`(${m.partOfSpeech}) ${d.definition}`);
    if (!form.def.value.trim() || form.def.dataset.auto === '1') { form.def.value = lines.join('\n'); form.def.dataset.auto = '1'; }
    msg.textContent = t('fromDict');
  } catch (err) { msg.textContent = t('lookupUnavailable'); }
}
form.def.addEventListener('input', () => form.def.dataset.auto = '0');
$('#lookupBtn').onclick = lookup;
$('#cardDelete').onclick = () => { if (editing && confirm(t('confirmDeleteCard'))) { store.data.cards = store.data.cards.filter(c => c !== editing); store.tomb(editing.id); store.save();
    if (reader && editing.hlId) { const h = reader.hls().find(x => x.id === editing.hlId); if (h) reader.repaint(h.parts.map(p => p.c)); } /* N13 */
    dlg.close('deleted'); toast(t('cardDeleted')); if (location.hash.startsWith('#/cards')) renderCards(); updateBadge(); } };
dlg.addEventListener('close', () => {
  form.def.dataset.auto = '0';
  if (dlg.returnValue !== 'save') { cardOrigin = null; return; }
  const term = form.term.value.trim(); if (!term) return;
  if (editing) store.touch(Object.assign(editing, { term, def: form.def.value.trim(), context: form.context.value.trim() }));
  else {
    const docId = form.dataset.doc || null; const d = docInfo(docId);
    const card = { id: uid(), term, def: form.def.value.trim(), context: form.context.value.trim(), docId, docTitle: d ? d.short : '', box: 1, due: Date.now(), created: Date.now(), mt: Date.now(), reviews: 0 };
    // leave a trace in the text: link the card to a highlight, making an ai (blue) one if the words aren't highlighted yet
    const o = cardOrigin; cardOrigin = null;
    if (o && reader === o.R) {
      if (o.hlId) card.hlId = o.hlId;
      else if (o.sel) {
        const overlap = o.R.hls().find(h => h.parts.some(p => o.sel.parts.some(q => q.c === p.c && q.s < p.e && p.s < q.e)));
        card.hlId = overlap ? overlap.id : addHighlight('blue', o.sel).id;
      }
    }
    store.data.cards.push(card); askPersist();
    if (card.hlId && reader) { const h = reader.hls().find(x => x.id === card.hlId); if (h) reader.repaint(h.parts.map(p => p.c)); }
  }
  store.save(); updateBadge();
  if (editing) toast(t('cardUpdated')); else toast(t('cardAdded'), { label: t('viewInDeck'), fn: () => { location.hash = '#/cards'; } });
  if (location.hash.startsWith('#/cards')) renderCards();
});

// ---------- flashcards list ----------
const SORTS = { newest: { label: () => t('newest'), cmp: (a, b) => b.created - a.created }, due: { label: () => t('nextDue'), cmp: (a, b) => (a.due || 0) - (b.due || 0) }, box: { label: () => t('box'), cmp: (a, b) => (a.box || 1) - (b.box || 1) || (a.due || 0) - (b.due || 0) }, az: { label: () => 'A–Z', cmp: (a, b) => a.term.localeCompare(b.term, loc()) } };
function renderCards() {
  const cards = store.data.cards;
  const filter = renderCards.filter || '';
  const sort = SORTS[store.data.settings.deckSort] ? store.data.settings.deckSort : 'newest';
  const inDoc = cards.filter(c => !filter || c.docId === filter);
  const due = inDoc.filter(c => isDue(c)).length;
  const docs = [...new Set(cards.map(c => c.docId).filter(Boolean))];
  const box = n => inDoc.filter(c => (c.box || 1) === n).length;
  view.innerHTML = `<div class="wrap">
    <div class="deck-head"><h1 data-heading>${t('cards')}</h1>
      <select class="field" id="deckFilter" style="width:auto" aria-label="${t('source')}"><option value="">${t('allSources', { n: cards.length })}</option>${docs.map(d => `<option value="${esc(d)}" ${d === filter ? 'selected' : ''}>${esc(docInfo(d)?.short || d)}</option>`).join('')}</select>
      <button class="btn" id="newCard">${t('newCard')}</button>
      ${due ? `<a class="btn primary" id="reviewBtn" href="#/review/${encodeURIComponent(filter)}">${t('reviewDue', { n: due })}</a>`
        : `<a class="btn ghost" id="reviewBtn" href="#/review/${encodeURIComponent(filter)}" aria-disabled="true" title="${t('nothingDue')}">${t('review')}</a>`}</div>
    ${inDoc.length ? `<div class="boxes">${[1, 2, 3, 4, 5].map(n => { const every = n === 1 ? t('everySession') : t('everyNDays', { n: BOX_DAYS[n], s: sOne(BOX_DAYS[n]) }); return `<div title="${t('boxNTitle', { n, every })}"><b>${box(n)}</b>${t('boxN', { n })}<span class="every"> · ${every}</span></div>`; }).join('')}</div>` : ''}
    ${inDoc.length ? `<div class="deck-tools"><input type="search" class="field" id="deckSearch" placeholder="${t('searchCards')}" aria-label="${t('searchCards')}" value="${esc(renderCards.q || '')}">
      <label class="hint">${t('sortBy')} <select class="field" id="deckSort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${v.label()}</option>`).join('')}</select></label></div>
    <table class="cards"><thead><tr><th>${t('term')}</th><th class="def">${t('definition')}</th><th>${t('source')}</th><th>${t('box')}</th><th>${t('next')}</th><th><span class="sr-only">${t('edit')}</span></th></tr></thead><tbody id="deckRows"></tbody></table>
    <p class="empty" id="deckNone" hidden>${t('noCardsMatch')}</p>` : `<p class="empty">${t('noCardsLong')}</p>`}
    ${dataRow(true)}
    <p class="hint" style="margin-top:18px">${t('leitnerHint')}</p>
  </div>`;
  $('#deckFilter').onchange = e => { renderCards.filter = e.target.value; renderCards(); };
  $('#newCard').onclick = () => openCardDialog({ docId: filter || null });
  wireDataRow(view);
  const rb = $('#reviewBtn'); if (rb.getAttribute('aria-disabled') === 'true') rb.onclick = e => { e.preventDefault(); const n = nextDue(inDoc); toast(n ? t('nothingDueNext', { when: dayLabel(n.t), n: n.n, s: sOne(n.n) }) : t('noCardsYet')); };
  const rows = $('#deckRows'); if (!rows) return;
  const fill = () => {
    if (!rows.isConnected) return; // P11: the page was left while the search was debouncing
    const q = (renderCards.q || '').trim().toLowerCase();
    const shown = inDoc.filter(c => !q || (c.term + ' ' + (c.def || '') + ' ' + (c.context || '')).toLowerCase().includes(q)).sort(SORTS[sort].cmp);
    rows.innerHTML = shown.map(c => `<tr data-id="${c.id}" tabindex="0" aria-label="${t('editCardAria', { term: esc(c.term) })}"><td class="term">${esc(c.term)}</td><td class="def">${esc((c.def || '—').slice(0, 140))}</td><td class="hint src">${esc(docInfo(c.docId)?.short || c.docTitle || '—')}</td><td class="box">${c.box || 1}</td><td class="hint next">${fmtDue(c)}</td><td class="edit">${t('editCardRow')}</td></tr>`).join('');
    const none = $('#deckNone'); if (none) none.hidden = !!shown.length;
    $$('tr[data-id]', rows).forEach(tr => {
      const open = () => openCardDialog({ card: store.data.cards.find(c => c.id === tr.dataset.id) });
      tr.onclick = open; tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    });
  };
  fill();
  $('#deckSearch').oninput = debounce(e => { renderCards.q = e.target.value; fill(); }, 120);
  $('#deckSort').onchange = e => { store.data.settings.deckSort = e.target.value; store.save(); renderCards(); };
}

// ---------- review ----------
// soonest due day among cards that aren't due yet, and how many share it
function nextDue(cards) {
  const later = cards.filter(c => !isDue(c)); if (!later.length) return null;
  const day = Math.min(...later.map(c => startOfDayPlus(c.due, 0)));
  return { t: day, n: later.filter(c => startOfDayPlus(c.due, 0) === day).length };
}
let reviewKey = null;
function renderReview(docId) {
  const pool = store.data.cards.filter(c => !docId || c.docId === docId);
  let queue = pool.filter(c => isDue(c)).sort(() => Math.random() - .5);
  const seen = new Set(), againSet = new Set();
  const allTitle = t('allCards');
  const title = docId ? (docInfo(docId)?.short || '') : allTitle;
  const show = () => {
    if (!queue.length) {
      // P6: centred finished / caught-up / empty states with the next review day
      const nx = nextDue(pool), next = nx ? t('nextCards', { when: dayLabel(nx.t), n: nx.n, s: sOne(nx.n) }) : '';
      const [head, line] = !pool.length ? [t('noCardsYet'), t('noCardsHint')]
        : seen.size ? [t('sessionComplete'), t('cardsReviewed', { n: seen.size, s: sOne(seen.size) }) + (againSet.size ? t('seeAgainTomorrow', { n: againSet.size }) : '')]
        : [t('allCaughtUp'), title === allTitle ? '' : esc(title)];
      view.innerHTML = `<div class="review"><div class="done">${ENSO}<h1 data-heading>${head}</h1><hr class="seal-rule">
        ${line ? `<p>${line}</p>` : ''}${next ? `<p class="hint next">${next}</p>` : ''}
        <div class="row center"><a class="btn primary" href="#/cards">${t('backToCards')}</a>${pool.length ? `<button class="btn ghost" id="all">${t('reviewAllAnyway', { n: pool.length })}</button>` : ''}</div></div></div>`;
      const a = $('#all'); if (a) a.onclick = () => { queue = pool.slice().sort(() => Math.random() - .5); show(); };
      reviewKey = null; updateBadge(); return;
    }
    const c = queue[0];
    const ctx = esc(c.context || '').replace(new RegExp(esc(c.term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<b>${m}</b>`);
    view.innerHTML = `<div class="review">
      <div class="row"><a class="btn small ghost" href="#/cards">← ${t('cardsShort')}</a><span class="grow"></span><span class="hint">${t('cardsLeftBox', { title: esc(title), n: queue.length, box: c.box || 1 })}</span></div>
      <div class="flip" id="flip" tabindex="0" role="button" aria-pressed="false" aria-label="${t('flashcardAria', { term: esc(c.term) })}">
        <div class="flip-inner">
          <div class="face front"><div class="term">${esc(c.term)}</div><div class="src">${esc(docInfo(c.docId)?.short || c.docTitle || '')}</div><div class="hint">${t('flipHint')}</div></div>
          <div class="face back"><div class="term" style="font-size:26px">${esc(c.term)}</div>
            <div class="def">${esc(c.def || t('noDefYet'))}</div>
            ${c.context ? `<div class="ctx">${ctx}</div>` : ''}<div class="src">${esc(docInfo(c.docId)?.short || '')}</div></div>
        </div></div>
      <div class="grade" id="grade" style="visibility:hidden"><button class="btn" id="again">${t('againBtn')} <span class="hint kbd">(1)</span></button><button class="btn primary" id="known">${t('knownBtn')} <span class="hint kbd">(2)</span></button></div>
      <div class="row" style="justify-content:center;margin-top:14px"><button class="btn small ghost" id="edit">${t('editCardBtn')}</button></div></div>`;
    const flip = $('#flip');
    const doFlip = () => {
      const on = flip.classList.toggle('flipped'); $('#grade').style.visibility = on ? 'visible' : 'hidden';
      flip.setAttribute('aria-pressed', String(on));
      if (on) announce(t('cardAnswerAria', { term: c.term, def: c.def || t('noDefShort') }));
    };
    flip.onclick = doFlip;
    if (matchMedia('(pointer:fine)').matches) flip.focus({ preventScroll: true });
    // N4: only the first answer in a session moves the card; repeats just keep drilling until Known
    const answer = known => {
      if (!seen.has(c.id)) { grade(c, known); if (!known) againSet.add(c.id); }
      else if (againSet.has(c.id) && known) { c.due = startOfNextDay(); store.touch(c); } // missed today → box 1, back tomorrow
      seen.add(c.id); queue.shift();
      if (!known) queue.push(c);
      store.save(); show();
    };
    $('#again').onclick = () => answer(false); $('#known').onclick = () => answer(true);
    $('#edit').onclick = () => openCardDialog({ card: c });
    reviewKey = e => {
      if (!location.hash.startsWith('#/review') || dlg.open) return;
      if (e.key === ' ') { e.preventDefault(); doFlip(); }
      else if (e.key === '1' && flip.classList.contains('flipped')) answer(false);
      else if (e.key === '2' && flip.classList.contains('flipped')) answer(true);
    };
  };
  show();
}
document.addEventListener('keydown', e => { if (location.hash.startsWith('#/review') && reviewKey) reviewKey(e); });

function refreshUiLang() {
  applyChrome();
  applyTop(/^#\/read\//.test(location.hash));
  syncFullscreenBtns();
  const h = location.hash || '#/library';
  const [, name, arg] = h.split('/');
  if (name === 'read' && arg) route();
  else if (name === 'cards') renderCards();
  else if (name === 'review') renderReview(arg ? decodeURIComponent(arg) : null);
  else renderLibrary();
  if (name !== 'read') document.title = name === 'cards' ? t('titleCards') : name === 'review' ? t('titleReview') : t('titleLibrary');
}

route();
