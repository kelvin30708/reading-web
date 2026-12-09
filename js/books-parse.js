// Reading Web v32: turn an uploaded book file into readable pages, entirely in this browser.
// Loaded lazily (import()) only when a book needs parsing; heavy libraries load only for their format:
//   EPUB / DOCX -> vendor/jszip (JSZip 3.10.2, MIT)
//   PDF         -> vendor/pdfjs (already shipped)
//   scanned PDF -> vendor/ocr (tesseract.js 5.1.1 in a Web Worker, eng + chi_tra traineddata, Apache-2.0)
// Model: { v, fmt, title, lang, chapters: [{ title, blocks }] }, blocks:
//   { t:'h', x } heading · { t:'p', x, ocr? } paragraph · { t:'img', b:Blob, alt } picture ·
//   { t:'pg', n } PDF page marker · { t:'scan', b:Blob, n } the scanned page image behind OCR text.
export const PARSE_V = 1;

const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;
const CJK_G = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g;
const BR = '\u2028';
export function clean(s) {
  s = String(s || '').replace(/[\s\u00a0]+/g, m => (m.includes(BR) ? BR : ' ')).trim();
  // tesseract and some PDFs put spaces between CJK characters
  s = s.replace(new RegExp('(' + CJK.source + ') (?=' + CJK.source + ')', 'g'), '$1');
  // OCR reads a full-width comma between Chinese characters as " , "
  s = s.replace(new RegExp('(' + CJK.source + ') ?, ?(?=' + CJK.source + ')', 'g'), '$1，');
  return s.split(BR).map(x => x.trim()).filter(Boolean).join('\n');
}
function guessLang(chapters) {
  let txt = '';
  for (const c of chapters) { for (const b of c.blocks) { if (b.x) txt += b.x; if (txt.length > 6000) break; } if (txt.length > 6000) break; }
  const cjk = (txt.match(CJK_G) || []).length, lat = (txt.match(/[A-Za-z]/g) || []).length;
  return cjk > lat * 0.5 ? 'zh-Hant' : 'en';
}
// long chapters become several pages so the reader stays light
function splitBig(chapters, maxChars = 14000, maxBlocks = 140) {
  const out = [];
  for (const c of chapters) {
    let cur = [], n = 0, part = 1;
    const push = () => { if (cur.length) out.push({ title: part > 1 ? c.title + ' (' + part + ')' : c.title, blocks: cur }); cur = []; n = 0; part++; };
    for (const b of c.blocks) { if (cur.length && (n > maxChars || cur.length >= maxBlocks) && b.t !== 'scan') push(); cur.push(b); n += (b.x || '').length + (b.b ? 400 : 0); }
    push();
  }
  return out.filter(c => c.blocks.length);
}
const finish = (fmt, title, chapters) => {
  chapters = splitBig(chapters.filter(c => c.blocks.length));
  if (!chapters.length) chapters = [{ title, blocks: [] }];
  return { v: PARSE_V, fmt, title, lang: guessLang(chapters), chapters, parsedAt: Date.now() };
};
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); });
}
const vendor = p => new URL('../vendor/' + p, import.meta.url).href;
async function getJSZip() { if (!window.JSZip) await loadScript(vendor('jszip/jszip.min.js')); return window.JSZip; }
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif' };
const mimeOf = p => MIME[(p.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
function dataUriBlob(u) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(u); if (!m) return null;
  if (!m[2]) return new Blob([decodeURIComponent(m[3])], { type: m[1] || 'text/plain' });
  const bin = atob(m[3].replace(/\s+/g, '')); const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type: m[1] || 'application/octet-stream' });
}

// ---------- HTML / XHTML walker (HTML files, EPUB chapters) ----------
const SKIP = /^(script|style|head|noscript|template|iframe|object|embed|button|input|select|textarea|audio|video|canvas|map|title|meta|link)$/i;
const BLOCK = /^(p|div|section|article|li|ul|ol|blockquote|pre|dd|dt|dl|figure|figcaption|table|thead|tbody|tr|td|th|header|footer|aside|main|body|hr|address|center|nav|caption)$/i;
async function walkDom(root, resolveImg) {
  const out = []; let buf = '';
  const flush = (t = 'p') => { const x = clean(buf); buf = ''; if (x) out.push({ t, x }); };
  async function rec(n) {
    for (const c of n.childNodes) {
      if (c.nodeType === 3 || c.nodeType === 4) { buf += c.nodeValue; continue; }
      if (c.nodeType !== 1) continue;
      const tag = c.localName || '';
      if (SKIP.test(tag)) continue;
      if (tag === 'br') { buf += BR; continue; }
      if (tag === 'img' || tag === 'image') {
        const src = c.getAttribute('src') || c.getAttribute('xlink:href') || c.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href') || c.getAttribute('href');
        const b = src ? await resolveImg(src).catch(() => null) : null;
        if (b) { flush(); out.push({ t: 'img', b, alt: clean(c.getAttribute('alt') || c.getAttribute('title') || '') }); }
        continue;
      }
      if (/^h[1-6]$/.test(tag)) { flush(); await rec(c); flush('h'); continue; }
      if (BLOCK.test(tag)) { flush(); await rec(c); flush(); continue; }
      await rec(c);
    }
  }
  await rec(root); flush();
  return out;
}

// ---------- TXT ----------
async function decodeText(blob) {
  const buf = await blob.arrayBuffer();
  for (const enc of ['utf-8', 'big5', 'gb18030']) { try { return new TextDecoder(enc, { fatal: true }).decode(buf).replace(/^\uFEFF/, ''); } catch {} }
  return new TextDecoder('utf-8').decode(buf);
}
const CHAPTER_RE = /^(chapter|book|part|volume|prologue|epilogue|preface|introduction)\b[\s\S]{0,60}$|^第[一二三四五六七八九十百千零〇0-9０-９]+[章回節卷部篇][\s\S]{0,30}$/i;
function parseTxt(text, name) {
  text = text.replace(/\r\n?/g, '\n');
  const cjk = (text.slice(0, 5000).match(CJK_G) || []).length > 200;
  const paras = /\n[ \t]*\n/.test(text) ? text.split(/\n[ \t]*\n+/) : text.split('\n');
  const chapters = []; let cur = { title: name, blocks: [] };
  for (let raw of paras) {
    const lines = raw.split('\n').map(l => l.trim()).filter(Boolean); if (!lines.length) continue;
    const x = cjk ? lines.join('') : lines.join(' ').replace(/(\w)- (\w)/g, '$1$2');
    if (x.length <= 80 && CHAPTER_RE.test(x)) { if (cur.blocks.length) chapters.push(cur); cur = { title: clean(x), blocks: [{ t: 'h', x: clean(x) }] }; continue; }
    cur.blocks.push({ t: 'p', x: clean(x) });
  }
  chapters.push(cur);
  return chapters;
}

// ---------- HTML ----------
async function parseHtml(blob, name) {
  const doc = new DOMParser().parseFromString(await decodeText(blob), 'text/html');
  const title = clean(doc.title) || name;
  // remote pictures are not fetched (private + offline); embedded data: pictures are kept
  const blocks = await walkDom(doc.body || doc.documentElement, async src => src.startsWith('data:') ? dataUriBlob(src) : null);
  return { title, chapters: byHeadings(blocks, title) };
}
function byHeadings(blocks, title) {
  const chapters = []; let cur = { title, blocks: [] };
  const big = blocks.filter(b => b.t === 'h').length;
  for (const b of blocks) {
    if (b.t === 'h' && big > 1 && cur.blocks.some(x => x.t !== 'h')) { chapters.push(cur); cur = { title: b.x, blocks: [] }; }
    else if (b.t === 'h' && !cur.blocks.length && cur.title === title && big > 1) cur.title = b.x;
    cur.blocks.push(b);
  }
  chapters.push(cur);
  return chapters;
}

// ---------- EPUB ----------
const resolvePath = (base, rel) => { try { return decodeURIComponent(new URL(rel, 'http://book/' + base).pathname.slice(1)); } catch { return rel; } };
async function parseEpub(blob, name, progress) {
  const JSZip = await getJSZip();
  const zip = await JSZip.loadAsync(blob);
  const xml = async p => { const f = zip.file(p); if (!f) return null; return new DOMParser().parseFromString(await f.async('string'), 'application/xml'); };
  const cont = await xml('META-INF/container.xml');
  const opfPath = cont?.querySelector('rootfile')?.getAttribute('full-path'); if (!opfPath) throw new Error('EPUB: no container.xml rootfile');
  const opf = await xml(opfPath); if (!opf) throw new Error('EPUB: missing ' + opfPath);
  const title = clean(opf.getElementsByTagNameNS('*', 'title')[0]?.textContent) || name;
  const man = {}; for (const it of opf.getElementsByTagNameNS('*', 'item')) man[it.getAttribute('id')] = { href: resolvePath(opfPath, it.getAttribute('href')), type: it.getAttribute('media-type'), props: it.getAttribute('properties') || '' };
  const spine = [...opf.getElementsByTagNameNS('*', 'itemref')].map(r => man[r.getAttribute('idref')]).filter(Boolean);
  // chapter names from the EPUB3 nav or the EPUB2 NCX
  const names = {};
  const nav = Object.values(man).find(m => /\bnav\b/.test(m.props));
  if (nav) { const d = await xml(nav.href); for (const a of d ? d.getElementsByTagNameNS('*', 'a') : []) { const h = a.getAttribute('href'); if (h) { const k = resolvePath(nav.href, h.split('#')[0]); names[k] ||= clean(a.textContent); } } }
  const ncxId = opf.getElementsByTagNameNS('*', 'spine')[0]?.getAttribute('toc');
  if (ncxId && man[ncxId]) { const d = await xml(man[ncxId].href); for (const np of d ? d.getElementsByTagNameNS('*', 'navPoint') : []) { const src = np.getElementsByTagNameNS('*', 'content')[0]?.getAttribute('src'); const lab = np.getElementsByTagNameNS('*', 'text')[0]?.textContent; if (src) { const k = resolvePath(man[ncxId].href, src.split('#')[0]); names[k] ||= clean(lab); } } }
  const chapters = [];
  for (let i = 0; i < spine.length; i++) {
    const it = spine[i]; if (!/x?html|xml/.test(it.type || 'html')) continue;
    progress?.({ phase: 'parse', n: i + 1, N: spine.length });
    const f = zip.file(it.href); if (!f) continue;
    const src = await f.async('string');
    let d = new DOMParser().parseFromString(src, 'application/xhtml+xml');
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(src, 'text/html');
    const body = d.getElementsByTagNameNS('*', 'body')[0] || d.documentElement;
    const blocks = await walkDom(body, async s => { if (s.startsWith('data:')) return dataUriBlob(s); const p = resolvePath(it.href, s.split('#')[0]); const z = zip.file(p); if (!z) return null; return new Blob([await z.async('uint8array')], { type: mimeOf(p) }); });
    if (!blocks.length) continue;
    chapters.push({ title: names[it.href] || blocks.find(b => b.t === 'h')?.x || (title + ' · ' + (chapters.length + 1)), blocks });
  }
  return { title, chapters };
}

// ---------- DOCX (WordprocessingML, read directly with JSZip; no extra library) ----------
async function parseDocx(blob, name) {
  const JSZip = await getJSZip();
  const zip = await JSZip.loadAsync(blob);
  const P = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const docF = zip.file('word/document.xml'); if (!docF) throw new Error('DOCX: no word/document.xml');
  const doc = P(await docF.async('string'));
  const rels = {}; const rf = zip.file('word/_rels/document.xml.rels');
  if (rf) for (const r of P(await rf.async('string')).getElementsByTagNameNS('*', 'Relationship')) rels[r.getAttribute('Id')] = resolvePath('word/document.xml', r.getAttribute('Target'));
  let title = name; const core = zip.file('docProps/core.xml');
  if (core) { const tt = clean(P(await core.async('string')).getElementsByTagNameNS('*', 'title')[0]?.textContent); if (tt) title = tt; }
  const blocks = [];
  async function para(p) {
    const st = p.getElementsByTagNameNS('*', 'pStyle')[0]; const sv = st ? (st.getAttribute('w:val') || st.getAttributeNS(st.namespaceURI, 'val') || '') : '';
    const ol = p.getElementsByTagNameNS('*', 'outlineLvl')[0];
    const head = /^(heading|title|subtitle|標題|标题)/i.test(sv) || !!ol;
    let buf = ''; const imgs = [];
    (function rec(n) {
      for (const c of n.childNodes) {
        if (c.nodeType !== 1) continue;
        const ln = c.localName;
        if (ln === 't') buf += c.textContent;
        else if (ln === 'tab') buf += ' ';
        else if (ln === 'br' || ln === 'cr') buf += BR;
        else if (ln === 'blip') { const id = c.getAttribute('r:embed') || [...c.attributes].find(a => a.localName === 'embed')?.value; if (id && rels[id]) imgs.push(rels[id]); }
        else if (ln === 'imagedata') { const id = c.getAttribute('r:id') || [...c.attributes].find(a => a.localName === 'id')?.value; if (id && rels[id]) imgs.push(rels[id]); }
        else if (ln !== 'pPr' && ln !== 'rPr' && ln !== 'instrText' && ln !== 'delText') rec(c);
      }
    })(p);
    const x = clean(buf); if (x) blocks.push({ t: head ? 'h' : 'p', x });
    for (const path of imgs) { const z = zip.file(path); if (z) blocks.push({ t: 'img', b: new Blob([await z.async('uint8array')], { type: mimeOf(path) }), alt: '' }); }
  }
  async function walk(n) {
    for (const c of n.childNodes) {
      if (c.nodeType !== 1) continue;
      if (c.localName === 'p') await para(c);
      else if (c.localName === 'tbl') { for (const p of c.getElementsByTagNameNS('*', 'p')) await para(p); }
      else if (c.localName === 'sdt' || c.localName === 'sdtContent' || c.localName === 'body' || c.localName === 'customXml') await walk(c);
    }
  }
  await walk(doc.getElementsByTagNameNS('*', 'body')[0] || doc.documentElement);
  return { title, chapters: byHeadings(blocks, title) };
}

// ---------- PDF (text + pictures, OCR for scanned pages) ----------
const T = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
function canvasBlob(cv, type = 'image/jpeg', q = 0.86) {
  return new Promise(res => cv.toBlob(b => res(b), type, q));
}
function imgToCanvas(img) {
  const w = img.width, h = img.height; if (!w || !h) return null;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  if (img.bitmap) { ctx.drawImage(img.bitmap, 0, 0); return cv; }
  if (!img.data) return null;
  const id = ctx.createImageData(w, h), o = id.data, d = img.data;
  if (img.kind === 3 || d.length === w * h * 4) o.set(d.subarray(0, o.length));
  else if (img.kind === 2 || d.length === w * h * 3) { for (let i = 0, j = 0; j < o.length; i += 3, j += 4) { o[j] = d[i]; o[j + 1] = d[i + 1]; o[j + 2] = d[i + 2]; o[j + 3] = 255; } }
  else if (img.kind === 1) { const rb = (w + 7) >> 3; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (d[y * rb + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0; const j = (y * w + x) * 4; o[j] = o[j + 1] = o[j + 2] = v; o[j + 3] = 255; } }
  else return null;
  ctx.putImageData(id, 0, 0); return cv;
}
function shrink(cv, max = 1600) {
  const s = Math.min(1, max / Math.max(cv.width, cv.height)); if (s >= 1) return cv;
  const c2 = document.createElement('canvas'); c2.width = Math.round(cv.width * s); c2.height = Math.round(cv.height * s);
  c2.getContext('2d').drawImage(cv, 0, 0, c2.width, c2.height); return c2;
}
const objGet = (objs, name) => new Promise(res => { let done = false; const to = setTimeout(() => { if (!done) res(null); }, 4000); try { objs.get(name, v => { done = true; clearTimeout(to); res(v); }); } catch { try { const v = objs.get(name); done = true; clearTimeout(to); res(v); } catch { } } });
async function pageImages(page, OPS, vp) {
  const ops = await page.getOperatorList();
  const fn = ops.fnArray, args = ops.argsArray, out = [];
  let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
  const area = vp.width * vp.height;
  for (let i = 0; i < fn.length && out.length < 24; i++) {
    const f = fn[i], a = args[i];
    if (f === OPS.save) stack.push(ctm);
    else if (f === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (f === OPS.transform) ctm = T(ctm, a);
    else if (f === OPS.paintFormXObjectBegin) { stack.push(ctm); if (a?.[0]) ctm = T(ctm, a[0]); }
    else if (f === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject || f === OPS.paintImageXObjectRepeat) {
      const dw = Math.hypot(ctm[0], ctm[1]), dh = Math.hypot(ctm[2], ctm[3]);
      if (dw * dh < area * 0.015 || dw < 36 || dh < 36) continue;
      const img = f === OPS.paintInlineImageXObject ? a[0] : await objGet(String(a[0]).startsWith('g_') ? page.commonObjs : page.objs, a[0]);
      if (!img || img.width < 40 || img.height < 40) continue;
      const cv = imgToCanvas(img); if (!cv) continue;
      const b = await canvasBlob(shrink(cv)); if (b) out.push({ top: Math.max(ctm[5], ctm[5] + ctm[3]), b, cover: dw * dh / area });
    }
  }
  return out;
}
function textLines(items) {
  const lines = []; let L = null;
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    const tr = it.transform || [1, 0, 0, 1, 0, 0]; const h = Math.hypot(tr[2], tr[3]) || it.height || 10;
    const x = tr[4], y = tr[5];
    if (it.str.trim()) {
      if (L && Math.abs(L.y - y) < h * 0.6) {
        const gap = x - L.x2; const needSpace = gap > h * 0.2 && !/\s$/.test(L.text) && !(CJK.test(L.text.slice(-1)) && CJK.test(it.str[0]));
        L.text += (needSpace ? ' ' : '') + it.str; L.x2 = x + (it.width || 0); L.h = Math.max(L.h, h);
      } else { L = { y, x, x2: x + (it.width || 0), h, text: it.str }; lines.push(L); }
    }
    if (it.hasEOL) L = null;
  }
  return lines.filter(l => !/^\s*\d{1,4}\s*$/.test(l.text)); // drop bare page numbers
}
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
function joinLine(acc, next) {
  if (!acc) return next.trim();
  if (/[A-Za-z]-$/.test(acc) && /^[a-z]/.test(next.trim())) return acc.slice(0, -1) + next.trim();
  if (CJK.test(acc.slice(-1)) && CJK.test(next.trim()[0] || '')) return acc + next.trim();
  return acc + ' ' + next.trim();
}
function linesToBlocks(lines) {
  if (!lines.length) return [];
  const body = median(lines.map(l => l.h)) || 10;
  const gaps = []; for (let i = 1; i < lines.length; i++) { const g = lines[i - 1].y - lines[i].y; if (g > 0 && g < body * 4) gaps.push(g); }
  const lead = median(gaps) || body * 1.3;
  const right = Math.max(...lines.map(l => l.x2)), left = Math.min(...lines.map(l => l.x));
  const out = []; let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], prev = lines[i - 1];
    const head = l.h > body * 1.3 && l.text.length < 140;
    const kind = head ? 'h' : 'p';
    let brk = !cur || cur.t !== kind;
    if (!brk && prev) {
      const g = prev.y - l.y;
      if (g > lead * 1.45 || g < -body) brk = true;
      else if (kind === 'p' && prev.x2 < right - (right - left) * 0.18 && /[.!?:。！？：」”"']$/.test(prev.text.trim())) brk = true;
      else if (kind === 'p' && l.x > left + body * 1.2 && prev.x <= left + body * 0.5) brk = true; // indented first line
    }
    if (brk) { cur = { t: kind, x: '', top: l.y + l.h }; out.push(cur); }
    cur.x = joinLine(cur.x, l.text);
  }
  return out.map(b => ({ ...b, x: clean(b.x) })).filter(b => b.x);
}
let ocrWorker = null;
async function getOcr(onLog) {
  if (ocrWorker) { ocrWorker.onLog = onLog; return ocrWorker; }
  if (!window.Tesseract) await loadScript(vendor('ocr/tesseract.min.js'));
  const hold = { onLog };
  const w = await window.Tesseract.createWorker(['eng', 'chi_tra'], 1, {
    workerPath: vendor('ocr/worker.min.js'), corePath: vendor('ocr/core'), langPath: vendor('ocr/lang'),
    workerBlobURL: false, gzip: true, cacheMethod: 'none',
    logger: m => hold.onLog?.(m)
  });
  Object.defineProperty(w, 'onLog', { get: () => hold.onLog, set: f => { hold.onLog = f; }, configurable: true });
  ocrWorker = w; return w;
}
export async function endOcr() { if (ocrWorker) { const w = ocrWorker; ocrWorker = null; try { await w.terminate(); } catch {} } }
export async function ocrCanvas(cv, onLog) {
  const w = await getOcr(onLog);
  const { data } = await w.recognize(cv);
  const paras = String(data.text || '').split(/\n\s*\n/).map(p => clean(p.split('\n').map(s => s.trim()).filter(Boolean).reduce(joinLine, ''))).filter(Boolean);
  return { paras, conf: data.confidence };
}
async function parsePdf(blob, name, progress, getPdfjs) {
  const lib = await getPdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: vendor('pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: vendor('pdfjs/standard_fonts/') }).promise;
  let title = name; try { const m = await pdf.getMetadata(); const tt = clean(m?.info?.Title); if (tt && !/^untitled|^microsoft word/i.test(tt)) title = tt; } catch {}
  const N = pdf.numPages, pages = []; let ocrPages = 0;
  try {
    for (let n = 1; n <= N; n++) {
      progress?.({ phase: 'parse', n, N });
      const page = await pdf.getPage(n); const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const chars = tc.items.reduce((s, it) => s + (it.str || '').replace(/\s/g, '').length, 0);
      const blocks = [{ t: 'pg', n }];
      if (chars < 16) {
        // scanned page: render it, OCR it in the tesseract worker, keep the scan beside the text
        ocrPages++;
        const s = Math.min(3, 2200 / Math.max(vp.width, vp.height));
        const v2 = page.getViewport({ scale: s });
        const cv = document.createElement('canvas'); cv.width = Math.round(v2.width); cv.height = Math.round(v2.height);
        const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport: v2 }).promise;
        progress?.({ phase: 'ocr', n, N, p: 0 });
        const r = await ocrCanvas(cv, m => { if (m.status === 'recognizing text') progress?.({ phase: 'ocr', n, N, p: m.progress }); else progress?.({ phase: 'ocr-load', n, N, status: m.status, p: m.progress }); });
        for (const x of r.paras) blocks.push({ t: 'p', x, ocr: true });
        const sb = await canvasBlob(shrink(cv, 1400), 'image/jpeg', 0.78); if (sb) blocks.push({ t: 'scan', b: sb, n });
      } else {
        const text = linesToBlocks(textLines(tc.items));
        let imgs = []; try { imgs = await pageImages(page, lib.OPS, vp); } catch (e) { console.warn('pdf images', n, e); }
        // place pictures among the paragraphs by their height on the page (PDF y grows upward)
        const all = [...text.map(b => ({ ...b, k: b.top })), ...imgs.map(im => ({ t: 'img', b: im.b, alt: '', k: im.top }))].sort((a, b) => b.k - a.k);
        for (const b of all) { delete b.k; delete b.top; blocks.push(b); }
      }
      pages.push(blocks); page.cleanup?.();
    }
  } finally { pdf.destroy(); await endOcr(); }
  // chapters of up to 10 pages, named by their page range (and first heading)
  const chapters = [];
  for (let i = 0; i < pages.length; i += 10) {
    const blocks = pages.slice(i, i + 10).flat(); const a = i + 1, b = Math.min(i + 10, pages.length);
    const h = blocks.find(x => x.t === 'h')?.x;
    chapters.push({ title: (a === b ? 'p. ' + a : 'p. ' + a + '–' + b) + (h ? ' · ' + (h.length > 40 ? h.slice(0, 40) + '…' : h) : ''), blocks });
  }
  return { title, chapters, ocrPages, pages: N };
}

export async function parseBook(blob, fmt, name, { progress, getPdfjs } = {}) {
  const base = String(name || 'Book').replace(/\.[a-z0-9]{2,5}$/i, '');
  let r;
  if (fmt === 'pdf') r = await parsePdf(blob, base, progress, getPdfjs);
  else if (fmt === 'epub') r = await parseEpub(blob, base, progress);
  else if (fmt === 'docx') r = await parseDocx(blob, base);
  else if (fmt === 'html') r = await parseHtml(blob, base);
  else r = { title: base, chapters: parseTxt(await decodeText(blob), base) };
  const m = finish(fmt, r.title || base, r.chapters);
  if (r.ocrPages != null) { m.ocrPages = r.ocrPages; m.pages = r.pages; }
  m.size = blob.size;
  return m;
}
