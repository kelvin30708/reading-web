// Reading Web v32: your own books as readable pages (extends the existing 上傳 / 你的 PDF upload).
// The original file stays in IndexedDB "readingweb-files" (store.js files), exactly where uploads
// always lived; the extracted pages live in "readingweb-books" (books-db.js). PDFs uploaded before
// v32 are parsed the first time they are opened, so nothing has to be uploaded again.
// Tapping an English word speaks it (tts.js) and shows a small word card.
import { parsed } from './books-db.js';
import { speakWord, openVoiceSettings } from './tts.js';
import { isZh } from './i18n.js';

export const BOOK_EXT = /\.(pdf|epub|txt|text|md|markdown|html?|xhtml|docx)$/i;
export const BOOK_ACCEPT = '.pdf,.epub,.txt,.text,.md,.html,.htm,.xhtml,.docx,application/pdf,application/epub+zip,text/plain,text/html,application/xhtml+xml,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const FMT_LABEL = { pdf: 'PDF', epub: 'EPUB', txt: 'TXT', html: 'HTML', docx: 'DOCX' };
export function detectFmt(file) {
  const n = (file.name || '').toLowerCase(), ty = (file.type || '').toLowerCase();
  if (/\.pdf$/.test(n) || /pdf$/.test(ty)) return 'pdf';
  if (/\.epub$/.test(n) || ty === 'application/epub+zip') return 'epub';
  if (/\.docx$/.test(n) || ty.includes('wordprocessingml')) return 'docx';
  if (/\.(html?|xhtml)$/.test(n) || /html/.test(ty)) return 'html';
  if (/\.(txt|text|md|markdown)$/.test(n) || ty.startsWith('text/')) return 'txt';
  if (/\.(mobi|azw3?|kfx|prc)$/.test(n)) return 'kindle';
  return null;
}
export const stripExt = n => String(n || '').replace(/\.(pdf|epub|txt|text|md|markdown|html?|xhtml|docx)$/i, '');
const L = (zh, en) => (isZh() ? zh : en);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// one parse per book at a time, even if the reader is reopened meanwhile
const inflight = new Map();
const listeners = new Map();
export function ensureParsed(id, blob, fmt, name, getPdfjs, onProgress) {
  if (onProgress) listeners.set(id, onProgress);
  if (!inflight.has(id)) {
    inflight.set(id, (async () => {
      const { parseBook } = await import('./books-parse.js');
      const m = await parseBook(blob, fmt, name, { getPdfjs, progress: e => listeners.get(id)?.(e) });
      m.id = id;
      await parsed.put(id, m);
      return m;
    })().finally(() => { inflight.delete(id); listeners.delete(id); }));
  }
  return inflight.get(id);
}
export const forgetBook = id => parsed.del(id).catch(() => {});

function progressHTML(title) {
  return '<div class="book-prep" role="status" aria-live="polite"><h2>' + esc(title) + '</h2>' +
    '<p class="bp-line">' + L('整理文字與圖片中…', 'Preparing text and pictures…') + '</p>' +
    '<div class="bp-bar" aria-hidden="true"><span></span></div>' +
    '<p class="hint bp-ocr" hidden></p>' +
    '<p class="hint">' + L('只在這個瀏覽器處理，不會上傳。第一次打開時整理一次，之後直接閱讀。', 'Processed in this browser only, never uploaded. This happens once; next time it opens straight away.') + '</p></div>';
}

export async function renderBookDoc(R, ctx) {
  const { files, getPdfjs, toast } = ctx;
  const blob = await files.get(R.id);
  if (R.dead) return true;
  if (!blob) return false;
  const rec = R.info.file || (R.id === 'peak' ? ctx.store.data.peakFile : null) || {};
  const fmt = rec.fmt || R.info.fmt || 'pdf';
  let model = await parsed.get(R.id).catch(() => null);
  const { PARSE_V } = await import('./books-parse.js');
  if (R.dead) return true;
  if (!model || model.v !== PARSE_V || model.size !== blob.size) {
    R.root.innerHTML = progressHTML(R.info.title);
    const line = R.root.querySelector('.bp-line'), bar = R.root.querySelector('.bp-bar span'), ocr = R.root.querySelector('.bp-ocr');
    const onP = e => {
      if (R.dead || !line.isConnected) return;
      const frac = e.N ? ((e.n - 1) + (e.phase === 'ocr' ? (e.p || 0) : e.phase === 'parse' ? 0.5 : 0)) / e.N : 0;
      bar.style.width = Math.round(frac * 100) + '%';
      if (e.phase === 'parse') line.textContent = fmt === 'pdf' ? L('整理文字與圖片… 第 ' + e.n + '／' + e.N + ' 頁', 'Preparing text and pictures… page ' + e.n + ' of ' + e.N) : L('整理章節… ' + e.n + '／' + e.N, 'Reading chapters… ' + e.n + ' of ' + e.N);
      if (e.phase === 'ocr-load') { ocr.hidden = false; ocr.textContent = L('載入 OCR（英文＋繁中）… ', 'Loading OCR (English + Traditional Chinese)… ') + (e.p != null ? Math.round(e.p * 100) + '%' : ''); }
      if (e.phase === 'ocr') { ocr.hidden = false; line.textContent = L('掃描頁，辨識文字中… 第 ' + e.n + '／' + e.N + ' 頁', 'Scanned page, recognising text… page ' + e.n + ' of ' + e.N); ocr.textContent = 'OCR ' + Math.round((e.p || 0) * 100) + '%'; }
      R.root.dataset.ocrProgress = e.phase === 'ocr' ? String(Math.round((e.p || 0) * 100)) : '';
    };
    try { model = await ensureParsed(R.id, blob, fmt, rec.name || R.info.title, getPdfjs, onP); }
    catch (e) { console.error(e); if (!R.dead) R.root.innerHTML = '<div class="pdf-empty"><h2>' + esc(R.info.title) + '</h2><p>' + L('這本書無法讀取：', 'Could not read this book: ') + esc(e.message) + '</p></div>'; return true; }
    if (R.dead) return true;
    if (model.ocrPages) toast(L('已用 OCR 辨識 ' + model.ocrPages + ' 頁掃描頁', 'OCR read ' + model.ocrPages + ' scanned page' + (model.ocrPages > 1 ? 's' : '')));
  }
  R.book = model;
  showBook(R, ctx, model);
  return true;
}

function showBook(R, ctx, model) {
  const { store, debounce, toast } = ctx;
  const urls = [];
  R.cleanup.push(() => urls.forEach(u => URL.revokeObjectURL(u)), () => hidePop());
  const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  const N = model.chapters.length;
  const posAll = (store.data.settings.bookPos ||= {});
  const fmtL = FMT_LABEL[model.fmt] || String(model.fmt).toUpperCase();
  R.toc = model.chapters.map((c, i) => ({ label: c.title, level: 0, anchor: 'ch' + i, ci: i }));
  R.tocMsg = '';
  R.loadToc = () => R.renderToc();
  R.curToc = () => R.ch || 0;
  R.gotoToc = e => { show(e.ci, 0); if (innerWidth < 860) R.closePanel(); };
  // highlights / links in another chapter: open that chapter first
  R.showAnchor = async c => { const m = /^k(\d+)-/.exec(c || ''); if (m && +m[1] !== R.ch) show(+m[1], 0); await new Promise(r => requestAnimationFrame(r)); };

  function blockHTML(b, ci, i) {
    const a = 'k' + ci + '-' + i;
    if (b.t === 'h') return '<h3 data-anchor="' + a + '">' + esc(b.x) + '</h3>';
    if (b.t === 'p') return '<p data-anchor="' + a + '"' + (b.ocr ? ' class="ocr"' : '') + '>' + esc(b.x) + '</p>';
    if (b.t === 'img' && b.b) return '<figure class="bk-fig"><img src="' + url(b.b) + '" alt="' + esc(b.alt || '') + '" loading="lazy" decoding="async"></figure>';
    if (b.t === 'pg') return '<div class="bk-pg" aria-hidden="true"><span>p. ' + b.n + '</span></div>';
    if (b.t === 'scan' && b.b) return '<details class="bk-scan"><summary>' + L('原頁掃描', 'Scanned page') + ' · p. ' + b.n + '</summary><img src="' + url(b.b) + '" alt="' + L('第 ' + b.n + ' 頁掃描', 'Scan of page ' + b.n) + '" loading="lazy" decoding="async"></details>';
    return '';
  }
  function nav(ci, where) {
    const prev = ci > 0, next = ci < N - 1;
    return '<nav class="bk-nav bk-' + where + '" aria-label="' + L('章節', 'Chapters') + '">' +
      '<button type="button" class="btn small ghost" data-go="-1"' + (prev ? '' : ' disabled') + '>‹ ' + L('上一章', 'Previous') + '</button>' +
      '<span class="bk-count">' + (ci + 1) + ' / ' + N + '</span>' +
      '<button type="button" class="btn small ghost" data-go="1"' + (next ? '' : ' disabled') + '>' + L('下一章', 'Next') + ' ›</button></nav>';
  }
  function show(ci, frac) {
    ci = Math.max(0, Math.min(N - 1, ci | 0)); R.ch = ci; R.secMap = null;
    urls.splice(0).forEach(u => URL.revokeObjectURL(u));
    hidePop();
    const c = model.chapters[ci];
    const ocr = c.blocks.some(b => b.ocr);
    R.root.innerHTML = '<article class="doc bookdoc" lang="' + esc(model.lang) + '" data-fmt="' + esc(model.fmt) + '">' +
      '<h1>' + esc(model.title) + '</h1>' +
      '<div class="sub"><span lang="en">' + fmtL + '</span> · ' + L(N + ' 章', N + ' chapter' + (N > 1 ? 's' : '')) + (model.ocrPages ? ' · <span class="bk-ocrtag">OCR ' + model.ocrPages + '</span>' : '') +
        ' · <button type="button" class="linkish" data-voice>' + L('單字語音', 'Word voice') + '</button>' +
        '<span class="bk-tip">' + L('點英文單字可聽發音', 'Tap an English word to hear it') + '</span></div>' +
      (N > 1 ? nav(ci, 'top') : '') +
      ((N > 1 || c.title !== model.title) && !(c.blocks[0]?.t === 'h' && c.blocks[0].x === c.title) ? '<h2 class="bk-ch">' + esc(c.title) + (ocr ? ' <span class="bk-ocrtag">OCR</span>' : '') + '</h2>' : '') +
      c.blocks.map((b, i) => blockHTML(b, ci, i)).join('') +
      (c.blocks.length ? '' : '<p class="hint">' + L('這一章沒有可讀的文字。', 'No readable text in this chapter.') + '</p>') +
      (N > 1 ? nav(ci, 'bottom') : '') +
    '</article>';
    const art = R.root.querySelector('.bookdoc');
    art.querySelectorAll('[data-go]').forEach(btn => btn.onclick = () => { show(R.ch + +btn.dataset.go, 0); scrollTo(0, 0); });
    art.querySelector('[data-voice]').onclick = () => openVoiceSettings({ toast });
    art.addEventListener('click', onTap);
    R.repaint();
    R.markToc?.();
    requestAnimationFrame(() => { if (R.dead) return; const max = document.documentElement.scrollHeight - innerHeight; scrollTo(0, frac > 0 ? frac * max : 0); save(); });
  }
  const save = () => {
    if (R.dead || R.ch == null) return;
    const max = document.documentElement.scrollHeight - innerHeight; const f = max > 0 ? Math.min(1, scrollY / max) : 0;
    posAll[R.id] = { c: R.ch, y: +f.toFixed(4) };
    store.data.pos[R.id] = +((R.ch + f) / N).toFixed(4);
    const pr = document.getElementById('prog'); if (pr) pr.style.width = (store.data.pos[R.id] * 100).toFixed(1) + '%';
    store.save();
  };
  const onScroll = debounce(save, 300);
  addEventListener('scroll', onScroll, { passive: true }); R.cleanup.push(() => removeEventListener('scroll', onScroll));
  R.showChapter = show;
  const start = posAll[R.id];
  show(start ? start.c : 0, start ? start.y : 0);

  // ---- tap a word: speak it + small word card ----
  function wordAt(x, y) {
    let node, off;
    if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { node = p.offsetNode; off = p.offset; } }
    else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
    if (!node || node.nodeType !== 3) return null;
    const s = node.nodeValue; const isW = ch => /[A-Za-z'’\-]/.test(ch || '');
    let a = off, e = off;
    if (!isW(s[a]) && isW(s[a - 1])) a = e = off - 1;
    if (!isW(s[a])) return null;
    while (a > 0 && isW(s[a - 1])) a--;
    while (e < s.length && isW(s[e])) e++;
    let w = s.slice(a, e);
    const lead = w.match(/^['’\-]+/)?.[0].length || 0, trail = w.match(/['’\-]+$/)?.[0].length || 0;
    w = w.slice(lead, w.length - trail); a += lead; e -= trail;
    if (!/[A-Za-z]/.test(w) || w.length > 40) return null;
    const range = document.createRange(); range.setStart(node, a); range.setEnd(node, e);
    // make sure the tap really was on the word box (not empty space after a line)
    const rects = [...range.getClientRects()]; if (!rects.some(r => x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4)) return null;
    return { word: w, range, node };
  }
  function onTap(e) {
    if (e.button || e.defaultPrevented) return;
    const sel = getSelection(); if (sel && !sel.isCollapsed) return;
    if (e.target.closest('a,button,summary,mark.hl,.xl,.xt,input,select,textarea,figure,details,.bk-nav')) return;
    const block = e.target.closest('[data-anchor]'); if (!block) return;
    const hit = wordAt(e.clientX, e.clientY); if (!hit) { hidePop(); return; }
    const sentence = sentenceOf(block.textContent, hit.word);
    showPop(hit, sentence);
    speakWord(hit.word, { onError: m => toast(m) });
  }
  function sentenceOf(text, w) {
    const i = text.indexOf(w); if (i < 0) return '';
    const a = Math.max(text.lastIndexOf('.', i), text.lastIndexOf('!', i), text.lastIndexOf('?', i));
    let e = text.slice(i).search(/[.!?]/); e = e < 0 ? text.length : i + e + 1;
    return text.slice(a + 1, e).trim().slice(0, 300);
  }
}

let pop = null;
function hidePop() {
  if (pop) { pop.remove(); pop = null; }
  try { CSS.highlights?.delete('rw-word'); } catch {}
  document.removeEventListener('pointerdown', outside, true);
}
function outside(e) { if (pop && !pop.contains(e.target)) hidePop(); }
function showPop(hit, sentence) {
  hidePop();
  try { if (window.Highlight && CSS.highlights) CSS.highlights.set('rw-word', new Highlight(hit.range)); } catch {}
  pop = document.createElement('div'); pop.className = 'wordpop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', hit.word); pop.lang = 'en';
  pop.innerHTML = '<b class="wp-word">' + esc(hit.word) + '</b>' +
    '<button type="button" class="icon-btn wp-play" aria-label="' + L('再聽一次', 'Play again') + '" title="' + L('再聽一次', 'Play again') + '"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 7h3l4-3v10l-4-3H3z" fill="currentColor"/><path d="M12.5 6.2a4 4 0 0 1 0 5.6M14.4 4.4a6.6 6.6 0 0 1 0 9.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>' +
    '<button type="button" class="btn small ghost wp-card">＋ ' + L('單字卡', 'Card') + '</button>' +
    '<button type="button" class="icon-btn wp-set" aria-label="' + L('單字語音設定', 'Word voice settings') + '" title="' + L('單字語音設定', 'Word voice settings') + '">⚙</button>';
  document.body.appendChild(pop);
  const r = hit.range.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
  const left = Math.max(8, Math.min(innerWidth - pw - 8, r.left + r.width / 2 - pw / 2));
  let top = r.top - ph - 10; if (top < 70) top = r.bottom + 10;
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
  const ctx = showPop.ctx;
  pop.querySelector('.wp-play').onclick = () => speakWord(hit.word, { onError: m => ctx?.toast(m) });
  pop.querySelector('.wp-card').onclick = () => { const w = hit.word; hidePop(); ctx?.openCardDialog({ term: w, context: sentence, docId: ctx.docId() }); };
  pop.querySelector('.wp-set').onclick = () => { hidePop(); openVoiceSettings({ toast: ctx?.toast }); };
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  window.__rwWordPop = hit.word;
}
export function bindBookCtx(ctx) { showPop.ctx = ctx; }
