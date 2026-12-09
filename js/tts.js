// Reading Web v32: pluggable word audio (TTS).
// Providers:
//   browser — speechSynthesis with the best en-US / en-GB voice on this device (free, default, offline).
//   openai  — natural voice from POST https://api.openai.com/v1/audio/speech with Kelvin's own key.
// The key lives ONLY in localStorage ("readingweb:tts-key"): never in store.data, backups or repo files.
// Generated audio is cached per word in IndexedDB (books-db "audio"), so each word is paid for once.
import { audio as audioDb } from './books-db.js';
import { isZh } from './i18n.js';

const SKEY = 'readingweb:tts';
const KKEY = 'readingweb:tts-key';
const DEF = { provider: 'browser', accent: 'en-US', voice: 'coral', model: 'gpt-4o-mini-tts', rate: 0.92 };
const L = (zh, en) => (isZh() ? zh : en);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function ttsSettings() { try { return { ...DEF, ...JSON.parse(localStorage.getItem(SKEY) || '{}') }; } catch { return { ...DEF }; } }
function saveSettings(s) { const { key, ...rest } = s; localStorage.setItem(SKEY, JSON.stringify(rest)); }
const getKey = () => { try { return localStorage.getItem(KKEY) || ''; } catch { return ''; } };
const setKey = k => { if (k) localStorage.setItem(KKEY, k); else localStorage.removeItem(KKEY); };

// ---------- browser voice ----------
let voices = [];
const loadVoices = () => { try { voices = speechSynthesis.getVoices() || []; } catch { voices = []; } return voices; };
if (typeof speechSynthesis !== 'undefined') { loadVoices(); speechSynthesis.addEventListener?.('voiceschanged', loadVoices); }
export function bestVoice(accent = 'en-US') {
  const vs = (voices.length ? voices : loadVoices()).filter(v => /^en[-_]/i.test(v.lang) || v.lang === 'en');
  const score = v => {
    let s = 0; const lang = v.lang.replace('_', '-');
    if (lang.toLowerCase() === accent.toLowerCase()) s += 20; else if (/^en-(US|GB)$/i.test(lang)) s += 10;
    if (/natural|neural|premium|enhanced|wavenet/i.test(v.name)) s += 8;
    if (/google|microsoft (aria|jenny|guy|sonia|ryan|libby)|siri|samantha|ava|allison|daniel|serena|karen|moira/i.test(v.name)) s += 4;
    if (/compact|espeak|novelty|whisper|zarvox|bad news|bells|boing|bubbles|cellos|trinoids|albert|jester|organ|superstar/i.test(v.name)) s -= 15;
    return s;
  };
  return vs.sort((a, b) => score(b) - score(a))[0] || null;
}
function speakBrowser(word, s) {
  if (typeof speechSynthesis === 'undefined') throw new Error('speechSynthesis unavailable');
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(word);
  const v = bestVoice(s.accent); if (v) u.voice = v;
  u.lang = v?.lang || s.accent; u.rate = s.rate || 0.92;
  speechSynthesis.speak(u);
  return { provider: 'browser', voice: v?.name || '' };
}

// ---------- paid adapters ----------
// Each adapter: id, label, endpoint, request(word, settings, key) -> Promise<Blob audio>.
export const ADAPTERS = {
  openai: {
    id: 'openai', label: 'OpenAI', voices: ['coral', 'alloy', 'ash', 'ballad', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'],
    models: ['gpt-4o-mini-tts'], // tts-1 / tts-1-hd are deprecated by OpenAI
    async request(word, s, key) {
      const body = { model: s.model || 'gpt-4o-mini-tts', voice: s.voice || 'coral', input: word, response_format: 'mp3' };
      if (body.model === 'gpt-4o-mini-tts') body.instructions = 'Say this single English word clearly, at a natural pace, ' + (s.accent === 'en-GB' ? 'with a British accent.' : 'with an American accent.');
      const res = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
      if (!res.ok) { let msg = res.status + ''; try { msg += ' ' + ((await res.json()).error?.message || ''); } catch {} throw new Error(msg); }
      return await res.blob();
    }
  }
};
export const cacheKey = (word, s) => [s.provider, s.model, s.voice, s.accent, word.toLowerCase()].join('|');

let current = null; // the <audio> playing now
function playBlob(blob) {
  try { current?.pause(); } catch {}
  const url = URL.createObjectURL(blob); const a = new Audio(url); current = a;
  a.onended = a.onerror = () => URL.revokeObjectURL(url);
  return a.play().catch(e => { console.warn('audio play', e); });
}

// Speak one word. Returns { provider, cached?, voice?, fallback? } (also kept on window.__rwTts.last for tests).
export async function speakWord(word, { onError } = {}) {
  word = String(word || '').trim(); if (!word) return null;
  const s = ttsSettings(), key = getKey(), ad = ADAPTERS[s.provider];
  let out;
  if (ad && key) {
    const k = cacheKey(word, s);
    try {
      let blob = await audioDb.get(k).catch(() => null), cached = !!blob;
      if (!blob) { blob = await ad.request(word, s, key); await audioDb.put(k, blob).catch(() => {}); }
      playBlob(blob); out = { provider: s.provider, cached, word };
    } catch (e) {
      onError?.(L('自然語音失敗，改用瀏覽器語音：', 'Natural voice failed, using the browser voice: ') + e.message);
      out = { ...speakBrowser(word, s), word, fallback: e.message };
    }
  } else out = { ...speakBrowser(word, s), word };
  (window.__rwTts ||= {}).last = out; (window.__rwTts.log ||= []).push(out);
  return out;
}

// ---------- settings dialog ----------
export function openVoiceSettings({ toast } = {}) {
  let d = document.getElementById('ttsDlg');
  if (!d) { d = document.createElement('dialog'); d.id = 'ttsDlg'; d.className = 'dlg tts-dlg'; document.body.appendChild(d); }
  const s = ttsSettings(), key = getKey(), ad = ADAPTERS.openai;
  const bv = bestVoice(s.accent);
  d.innerHTML = '<form method="dialog" class="tts-form">' +
    '<h3>' + L('單字語音', 'Word voice') + '</h3>' +
    '<label><span>' + L('語音來源', 'Voice source') + '</span><select name="provider" class="field">' +
      '<option value="browser"' + (s.provider === 'browser' ? ' selected' : '') + '>' + L('瀏覽器內建（免費）', 'Browser voice (free)') + '</option>' +
      '<option value="openai"' + (s.provider === 'openai' ? ' selected' : '') + '>' + L('OpenAI 自然語音（自備金鑰）', 'OpenAI natural voice (your key)') + '</option></select></label>' +
    '<label><span>' + L('口音', 'Accent') + '</span><select name="accent" class="field"><option value="en-US"' + (s.accent === 'en-US' ? ' selected' : '') + '>' + L('美式', 'American') + ' en-US</option><option value="en-GB"' + (s.accent === 'en-GB' ? ' selected' : '') + '>' + L('英式', 'British') + ' en-GB</option></select></label>' +
    '<p class="hint tts-bv">' + L('這台裝置的瀏覽器語音：', 'Browser voice on this device: ') + esc(bv ? bv.name + ' (' + bv.lang + ')' : L('找不到英文語音', 'no English voice found')) + '</p>' +
    '<fieldset class="tts-paid"' + (s.provider === 'openai' ? '' : ' hidden') + '>' +
      '<label><span>OpenAI API key</span><input name="key" type="password" class="field" autocomplete="off" spellcheck="false" placeholder="sk-..." value="' + esc(key) + '"></label>' +
      '<p class="hint">' + L('金鑰只存在這個瀏覽器（localStorage），不會進備份、不會上傳到網站。產生過的單字語音會存起來，同一個字只付一次。', 'The key stays in this browser only (localStorage); it is not in backups or on the site. Each word’s audio is saved, so a word is paid for once.') + '</p>' +
      '<div class="row"><label class="grow"><span>' + L('聲音', 'Voice') + '</span><select name="voice" class="field">' + ad.voices.map(v => '<option' + (v === s.voice ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>' +
      '<label class="grow"><span>' + L('模型', 'Model') + '</span><select name="model" class="field">' + ad.models.map(v => '<option' + (v === s.model ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label></div>' +
    '</fieldset>' +
    '<div class="row end"><button type="button" class="btn ghost small" data-tts="clear">' + L('清除語音快取', 'Clear audio cache') + '</button><span class="grow"></span>' +
      '<button type="button" class="btn ghost" data-tts="test">' + L('試聽', 'Test') + '</button>' +
      '<button type="submit" value="save" class="btn primary">' + L('儲存', 'Save') + '</button></div>' +
  '</form>';
  const f = d.querySelector('form');
  const read = () => ({ ...ttsSettings(), provider: f.provider.value, accent: f.accent.value, voice: f.voice.value, model: f.model.value });
  f.provider.onchange = () => { d.querySelector('.tts-paid').hidden = f.provider.value !== 'openai'; };
  const commit = () => { saveSettings(read()); setKey(f.key.value.trim()); };
  d.querySelector('[data-tts=test]').onclick = () => { commit(); speakWord('serendipity', { onError: m => toast?.(m) }); };
  d.querySelector('[data-tts=clear]').onclick = async () => { await audioDb.clear().catch(() => {}); toast?.(L('已清除語音快取', 'Audio cache cleared')); };
  d.onclose = () => { if (d.returnValue === 'save') { commit(); toast?.(L('語音設定已儲存', 'Voice settings saved')); } };
  d.returnValue = ''; d.showModal();
  return d;
}
