// 對話 Dialogue mode — "ink in the dark": one passage (one speaker turn, or a screen-sized part of a long one)
// writes itself character by character in brush script on a near-black screen, holds, then dissolves like ink.
// Speakers are told apart by ink colour only — there is no vermilion name-seal, so the screen stays quiet.
// The sutra's own speaker leads (佛告須菩提、須菩提白佛言、佛告具壽善現曰, 善現答言, and so on) are their own narration-colour pages, styled like 如是我聞, and sit immediately before the speech page. Punctuation is still not drawn. Classic four-phrase 偈 stay one page, one line per phrase, without the lead.
// A vocative (須菩提！ / 善現！ in a 世尊 speech, 世尊！ in 須菩提's, and every name in dlgConfig(id).vocatives) is its own page, in the speaker's colour, before the rest of the speech (rw-v26: all speakers, a ≤2 glyph lead-in such as 復次 rides on that page). Passage boundaries in RW_DIALOGUE that are not phrase ends (a PDF page cut such as 如是之｜經, or a cut after 、) are rejoined by joinCuts() first. Short replies (不也世尊, 如是世尊, 甚多世尊, and similar) are their own page. The formula questions 於意云何 / 於汝意云何 and 何以故 / 所以者何 are each their own page, in the speaker's colour, then the rest of the speech follows. Long passages stay at the largest size step and split across pages at phrase breaks; the type shrinks only when a single phrase cannot fit.
// Passages come from window.RW_DIALOGUE[id] = [speaker, text, reading-block index].
// t = title card; n = narration; b = 世尊; s = Subhūti / 善現;
// m = 曼殊室利; a = 阿難; j = 救脫; y = 十二藥叉大將; i = intro.
// The reading view (.doc) stays in the DOM untouched, so highlights, notes, cards and links keep their anchors;
// the dark stage is a read-only presentation (no [data-anchor]) — mark text in 閱讀 Reading.
import { t, isZh, inkLabelHTML } from './i18n.js';
import { SPEAKER_PATHS } from './speaker-paths.js';
import { FEN_ICONS, FEN_ICON_SPEC, FEN_OPEN_NO_ICON } from './fen-icons.js';

const SPK_BY = {
  'diamond-xz': { b: { name: '世尊', en: 'The Buddha' }, s: { name: '善現', en: 'Subhūti' } },
  'diamond-zh': { b: { name: '世尊', en: 'The Buddha' }, s: { name: '須菩提', en: 'Subhūti' } },
  'medicine-zh': {
    b: { name: '世尊', en: 'The Buddha' },
    m: { name: '曼殊室利', en: 'Mañjuśrī' },
    a: { name: '阿難', en: 'Ānanda' },
    j: { name: '救脫', en: 'Salvation Bodhisattva' },
    y: { name: '藥叉', en: 'The twelve yakṣa generals' }
  }
};
const INTRO = {
  'diamond-xz': ['能斷金剛分', '玄奘譯'],
  'diamond-zh': ['金剛般若波羅蜜經', '鳩摩羅什譯'],
  'medicine-zh': ['藥師琉璃光如來本願功德經', '玄奘譯'],
  'qixin-zh': ['大乘起信論', '馬鳴菩薩造 · 真諦譯']
};
const SPEEDS = [{ k: 0.7, step: 150, t: '慢', en: 'slow' }, { k: 1, step: 110, t: '中', en: 'normal' }, { k: 1.7, step: 75, t: '快', en: 'fast' }];
const MINOR = /[，；：,;:]/, ENUM = /[、､]/, MAJOR = /[。！？!?．\s\u3000]/, DROP = /[「」『』《》〈〉（）()\[\]【】"'“”‘’·・—–…～~﹁﹂﹃﹄]/;
const OPEN = /[「『（《〈【“‘﹁﹃(\[]/;
// Narrator frames spoken by Ānanda (佛告須菩提, 須菩提白佛言, 佛言, 曼殊室利言, 阿難白言, 而說偈言, …).
const LEAD_RE = /^((?:說是語已[，、]?|作是語已[，、]?)?(?:爾時[，、]?)?(?:(?:佛復告|佛告|世尊[，、]?復告|世尊告|世尊讚諸?)[^「」：:。！？，、；\n]{0,16}(?:曰|言)?|佛言|世尊而說(?:偈言|頌曰)|(?:同時舉聲)?[^「」：:。！？，、；\n]{0,16}(?:復|即)?(?:白佛言|白言|答言|問[^「」：:。！？，、；\n]{0,12}言|言曰|言[「：:]))[「：:]?)/;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Round 1 speaker motion (fixed clock, decoupled from the title's calligraphy):
// 佛 draws 0.35s→2.95s, the disciple 0.85s→2.85s, one eased pass (not linear); then a 0.9s pause.
const FIG_DRAW = { buddha: { delay: 350, dur: 2600 }, disciple: { delay: 850, dur: 2000 } };
const FIG_DRAW_END = 2950, FIG_PAUSE = 900;
const FIG_DIM_MS = 680, FIG_FADE_MS = 900, FIG_EMPTY_MS = 250, TITLE_OUT_MS = 900;
// Global ease for a whole figure: cubic-bezier(0.22,0.12,0.16,1). A stroke covering the
// share [a,b] of the ink length is scheduled at inv(a)..inv(b) so the figure as a whole eases.
const figEaseInv = (() => {
  const x1 = 0.22, y1 = 0.12, x2 = 0.16, y2 = 1;
  const B = (s, a, b) => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  return f => {
    if (f <= 0) return 0; if (f >= 1) return 1;
    let lo = 0, hi = 1;
    for (let k = 0; k < 28; k++) { const m = (lo + hi) / 2; if (B(m, y1, y2) < f) lo = m; else hi = m; }
    return B((lo + hi) / 2, x1, x2);
  };
})();
// Per-分 stage config (round 2): 佛 is redrawn (faded out, empty stage, drawn again) only at these 分 openings —
// 分一 (walking, alms) and 分二 (seated). From 分三 on 佛 stays on stage across every boundary; a 分 only
// crossfades its disciple when the person / pose changes. Change this one list to adjust the rhythm.
const FIG_REDRAW_BUDDHA_FENS = [1, 2];
// ---- final design (storyboard v4.1, round 3) ----
// 分 whose disciple pose is set by the opening and held for the whole 分: narration pages light nobody.
const FEN_LOCKED = { 1: 'ananda', 2: 'subhuti', 14: 'subhuti', 32: 'subhuti' };
// 分 whose opening redraws only the disciple (佛 stays). New poses (涕泣, 右膝著地 + 大眾) are not drawn yet: the existing
// 須菩提 is redrawn as the scene change until that art exists.
const FEN_REDRAW_DISCIPLE = [14, 32];
// 分五: 佛 becomes line-only (wash fades 1.2s from 0.35s; returns over 900ms at 分六).
const FEN_LINE_ONLY = [5];
const ICON_EASE = 'cubic-bezier(0.22,0.12,0.16,1)';
// rw-v31 prototype (分六 only, UI/UX spec 2026-12-03): the 分's icon floats in thin relief above 佛's own left hand (screen right)
// and, inside the 900ms dissolve that enters the key sentence, unfolds upward into a card holding that sentence.
// Anchor in img/speakers/buddha.png (834×1101): thumb tip (707,659), palm (720,688): icon centred at x 720, bottom 10px above y 659.
const PALM_FENS = { 6: '法尚應捨何況非法' };
const PALM_ANCHOR = { x: 720 / 834, thumbY: 659 / 1101, gapPx: 10 };
// Kelvin asked for "slowly rotating": a sway, never a full turn. Widen yawDeg / change periodMs here to offer a larger range.
// yawMode: 'sway' (default: ±yawDeg back and forth, periodMs) or 'full' (a slow 360° turn, fullPeriodMs). Kelvin has not chosen yet.
const PALM_SWAY = { yawMode: 'sway', yawDeg: 20, pitchDeg: 6, periodMs: 9000, fullPeriodMs: 12000 };
const palmYawMode = () => (window.RW_PALM_YAW_MODE === 'full' || window.RW_PALM_YAW_MODE === 'sway') ? window.RW_PALM_YAW_MODE : PALM_SWAY.yawMode; // window override: demo videos only
// Thin relief: 3 back copies (#f0e7d5 at .12/.18/.24) + the front copy at .50, translateZ step by icon size, perspective 600px.
const PALM_RELIEF = { back: [0.12, 0.18, 0.24], front: 0.5, perspective: 600, dz: s => s <= 63 ? 0.6 : s >= 96 ? 1.0 : 0.8 };
const PALM_CARD = { settleMs: 400, unfoldMs: 700, iconFadeMs: 600, reducedFadeMs: 1200, w: 80 / 72, h: 112 / 72, font: 22 / 72 };
// 分 whose icon→card unfold already played this session (revisits / scrubs / TOC jumps show the card static).
const PALM_PLAYED = new Set();
// 寧靜 passages (storyboard §4.2): a page is quiet when it holds (part of) one of these sentences, in that 分 only.
const QUIET_KEYS = {
  1: ['飯食訖收衣鉢洗足已敷座而坐'], 4: ['菩薩應如是布施不住於相'], 5: ['凡所有相皆是虛妄若見諸相非相則見如來'],
  6: ['法尚應捨何況非法'], 10: ['應無所住而生其心'], 14: ['若心有住則為非住', '離一切諸相則名諸佛'],
  17: ['如來者即諸法如義'], 18: ['過去心不可得現在心不可得未來心不可得'], 21: ['說法者無法可說是名說法'],
  23: ['是法平等無有高下'], 26: ['若以色見我以音聲求我是人行邪道不能見如來'], 29: ['如來者無所從來亦無所去故名如來'],
  30: ['如來說一合相則非一合相是名一合相'], 32: ['不取於相如如不動', '一切有為法如夢幻泡影如露亦如電應作如是觀']
};
const QUIET_HOLD = ms => Math.min(6000, ms * 1.35 + 1000);
const QUIET_STEP_MS = 150, QUIET_IN_MS = 900, QUIET_LIT_DELAY = 320;
const hanOnly = s => s.replace(/[^\p{Script=Han}]/gu, '');
const overlapLen = (a, b) => { let best = 0; for (let n = Math.min(a.length, b.length); n >= 1; n--) { if (a.endsWith(b.slice(0, n)) || b.endsWith(a.slice(0, n))) { best = n; break; } } return best; };
// Which 分 openings already drew this session (revisits show finished, unlit figures).
const FIG_PLAYED = new Set();
// Short Subhūti (or similar) replies: 不也，世尊！ / 如是！世尊！如是！善逝！ / 甚多，世尊！ …
const REPLY_HEAD = /^(?:(?:不也|不爾|否也|不然|如是|甚多|唯然|希有)[，、！!]?\s*)+(?:世尊|善逝)[！!。]?(?:(?:不也|不爾|否也|不然|如是|甚多|唯然|希有)[，、！!]?\s*(?:世尊|善逝)[！!。]?)*/;
// ---------- per-text pagination config (data-driven; a new sutra adds an entry here or ships window.RW_DLG_CONFIG[id]) ----------
// vocativePages: an address (須菩提！ / 世尊！ …) opening a sentence gets its own page. Kelvin 2026-11-30: 金剛經 only for now.
// vocatives: the names that count as an address. Default: every speaker name in SPK_BY[id] + 世尊.
// formulas: fixed questions that get their own page (於意云何 …). replies: the short-reply head (不也世尊 …) for non-世尊 speakers.
// joinCuts: rejoin a passage that the source cut mid-phrase (PDF page break, or after 、). Default on.
// terms: extra protected terms for this text (names, fixed terms) — a line/column/page is never broken inside one.
const DLG_CONFIG = {
  'diamond-zh': { vocativePages: true, speakerFigures: true, quietTapRipple: true /* pending Kelvin: false = no tap ripple on 寧靜 pages */, terms: ['長老須菩提', '慧命須菩提', '祇樹給孤獨園', '舍衛大城', '舍衛國', '然燈佛', '歌利王', '須陀洹', '斯陀含', '阿那含', '阿蘭那行', '無諍三昧', '金剛般若波羅蜜', '千二百五十人',
    // rw-v29: fixed expressions a long phrase must not be wrapped inside (UI/UX scan 2026-12-02: 菩薩於法應無｜所住 …)
    '應無所住', '悉知悉見', '是諸眾生', '無量千萬佛所', '佛智慧', '恒河沙等世界', '菩薩心'] },
  'diamond-xz': { vocativePages: true, speakerFigures: true, terms: ['具壽善現', '室羅筏', '誓多林', '給孤獨園', '預流', '一來', '不還', '無諍住', '然燈如來', '羯利王', '能斷金剛', '鄔波尼殺曇', '俱胝那庾多', '那庾多', '摩納婆', '補特伽羅'] },
  'medicine-zh': { terms: ['藥師琉璃光如來', '琉璃光', '曼殊室利', '救脫菩薩', '日光遍照', '月光遍照', '琰魔法王', '琰魔王', '剎帝利', '灌頂王', '十二藥叉大將', '藥叉大將', '苾芻尼', '苾芻', '鄔波索迦', '鄔波斯迦', '揭路荼', '緊捺洛', '莫呼洛伽', '阿素洛', '健達縛', '三摩地'] },
  'qixin-zh': { terms: ['阿梨耶識', '如來藏', '真如', '摩訶衍', '修多羅', '奢摩他', '毘鉢舍那', '阿羅漢', '辟支佛', '娑婆世界', '兜率天', '一行三昧', '真如三昧'] }
};
// Common Buddhist names and fixed terms, for every text (per-text lists above extend it).
const BASE_TERMS = ['應無所住', '阿耨多羅三藐三菩提', '三藐三菩提', '無上正等菩提', '正等菩提', '三千大千世界', '大千世界', '恒河沙數', '恒河沙', '恒河',
  '須菩提', '善現', '舍利弗', '曼殊室利', '阿難', '迦葉', '釋迦牟尼', '世尊', '善逝', '如來', '正等覺', '佛陀', '菩薩摩訶薩', '摩訶薩', '菩薩', '菩提',
  '補特伽羅', '阿羅漢', '須彌山王', '須彌山', '須陀洹', '斯陀含', '阿那含', '般若波羅蜜多', '般若波羅蜜', '波羅蜜多', '波羅蜜', '般若',
  '善男子', '善女人', '比丘尼', '比丘', '優婆塞', '優婆夷', '眾生', '有情', '壽者', '命者', '士夫', '意生', '作者', '受者',
  '我相', '人相', '眾生相', '壽者相', '我見', '人見', '眾生見', '壽者見', '法相', '非法相', '實相', '福德', '功德', '布施', '七寶', '四句偈', '三十二相', '八十種好',
  '佛土', '莊嚴', '涅槃', '無餘涅槃', '阿僧祇劫', '阿僧祇', '那由他', '百千萬億', '俱胝', '天人', '阿修羅', '乾闥婆', '緊那羅', '摩睺羅伽', '夜叉', '藥叉',
  '聲聞', '獨覺', '緣覺', '大乘', '小乘', '一切智', '三昧', '陀羅尼', '解脫', '忍辱', '精進', '禪定', '智慧', '法身', '報身', '化身', '微塵', '世界', '法門', '經典',
  '受持', '讀誦', '書寫', '供養', '恭敬', '禮拜', '圍遶', '塔廟', '讚歎', '婆羅門', '琉璃', '如是', '一切法', '一切', '所以', '何以故', '於意云何', '是故', '云何',
  '三藏', '法師', '鳩摩羅什', '玄奘', '真諦', '馬鳴', '天竺', '姚秦', '奉詔', '菩薩造'];
const NUM_RUN = /[一二三四五六七八九十百千萬億兩]{2,}[世劫歲年人]?/g; // 千二百五十人, 三十二, 四十九, 五百世, 百千萬億劫 … stay whole (rw-v29: with the counted word)
const FN_BEFORE = '於在而則即以若及與或亦皆當應乃復又尚況猶如所', FN_AFTER = '者故已時等中言曰也矣乎耶哉';
const esc_re = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function dlgConfig(id) {
  const user = (typeof window !== 'undefined' && window.RW_DLG_CONFIG?.[id]) || {};
  const own = DLG_CONFIG[id] || {};
  const names = Object.values(SPK_BY[id] || {}).map(x => x.name);
  const vocativePages = (user.vocativePages ?? own.vocativePages) === true;
  const vocatives = user.vocatives || own.vocatives || [...new Set([...names, '世尊'])];
  const formulas = user.formulas || own.formulas || DEFAULT_FORMULAS;
  const terms = [...new Set([...BASE_TERMS, ...names, ...(own.terms || []), ...(user.terms || [])])].sort((a, b) => b.length - a.length);
  return {
    vocativePages, vocatives, formulas, terms,
    speakerFigures: (user.speakerFigures ?? own.speakerFigures) === true,
    joinCuts: (user.joinCuts ?? own.joinCuts) !== false,
    VOC: vocativePages ? new RegExp(`(?:${[...vocatives].sort((a, b) => b.length - a.length).map(esc_re).join('|')})[！!]`, 'g') : null,
    FORMULA_TOKEN: new RegExp(`(?:${[...formulas].sort((a, b) => b.length - a.length).map(esc_re).join('|')})[？?]?`, 'g')
  };
}

// ---------- speaker figures (金剛經 對話 only: diamond-zh / diamond-xz) ----------
// 誰說話就誰亮: narration frames such as 如是我聞 / 爾時 / 白佛言 are 阿難;
// 佛言 / 佛告須菩提 and the speech that follows are 佛; 須菩提's questions and 不也世尊 are 須菩提.
// Rule-based detector + an exact-text override map. Source text is never edited.
const FIG_NONE = '';
const FIG_BUDDHA = 'buddha', FIG_SUBHUTI = 'subhuti', FIG_ANANDA = 'ananda';
// Announces that the Buddha will speak (or is speaking a verse). Does not match 佛說是經已 / 薄伽梵說是經已.
const BUDDHA_ANNOUNCE = /^(?:說是語已[，、]?|作是語已[，、]?)?(?:爾時[，、]?)?(?:佛(?:復)?告|佛言|世尊[，、]?(?:復)?告|世尊而說(?:偈言|頌曰))/;
const INHERIT_LEAD = /^(?:若)?作是言[：:「」]*$/;
const FIG_COLOPHON = /^(?:姚秦|三藏法師|真言(?:\n|$)|金剛般若波羅蜜經$|能斷金剛分$)/;
// Exact-trim overrides. Keep these rare; list every use in the audit as ambiguous.
const SPEAKER_OVERRIDE = {
  'diamond-xz': { '若作是言：': FIG_BUDDHA }
};
const FIG_AMBIGUOUS = {
  'diamond-zh': [
    { text: '爾時，世尊而說偈言：', reason: '阿難宣告「世尊而說偈言」，但這頁依規則亮佛（偈的引子）' },
    { text: '佛說是經已，長老須菩提及諸比丘、比丘尼、優婆塞、優婆夷，一切世間天、人、阿修羅，聞佛所說，皆大歡喜，信受奉行。', reason: '流通分同時寫到佛與須菩提，依旁白規則亮阿難' },
    { text: '爾時，須菩提聞說是經，深解義趣，涕淚悲泣', reason: '旁白寫須菩提的神情，依規則亮阿難，不是須菩提在說話' },
    { text: '姚秦天竺三藏鳩摩羅什譯', reason: '譯者題記，沒有講者，三人皆暗' },
    { text: '金剛般若波羅蜜經', reason: '經題收束，沒有講者，三人皆暗' },
    { text: '真言\n那謨婆伽跋帝 鉢喇壤 波羅弭多曳   唵伊利底   伊室利   輸盧馱 毘舍耶 毘舍耶 莎婆訶', reason: '真言，沒有講者，三人皆暗' }
  ],
  'diamond-xz': [
    { text: '若作是言：', reason: '世尊話中的「若作是言」，原文標成旁白頁；覆寫為佛（承接上一句）' },
    { text: '爾時，世尊而說頌曰：', reason: '阿難宣告「世尊而說頌曰」，依規則亮佛（頌的引子）' },
    { text: '時，薄伽梵說是經已，尊者善現及諸苾芻、苾芻尼、鄔波索迦、鄔波斯迦，并諸世間天、人、阿素洛、健達縛等，聞薄伽梵所說經已，皆大歡喜、信受奉行。', reason: '流通分同時寫到佛與善現，依旁白規則亮阿難' },
    { text: '爾時，具壽善現聞法威力悲泣墮淚，俛仰捫淚', reason: '旁白寫善現的神情，依規則亮阿難' },
    { text: '三藏法師玄奘奉　詔譯', reason: '譯者題記，沒有講者，三人皆暗' }
  ]
};
export function detectSpeaker(id, k, text, prev = FIG_NONE) {
  const raw = String(text || '').trim();
  const ov = SPEAKER_OVERRIDE[id] && Object.prototype.hasOwnProperty.call(SPEAKER_OVERRIDE[id], raw);
  if (ov) return SPEAKER_OVERRIDE[id][raw];
  if (k === 't' || k === 'i') return FIG_NONE;
  if (k === 'b') return FIG_BUDDHA;
  if (k === 's') return FIG_SUBHUTI;
  if (k !== 'n') return prev || FIG_NONE;
  if (FIG_COLOPHON.test(raw)) return FIG_NONE;
  if (INHERIT_LEAD.test(raw)) return prev || FIG_BUDDHA;
  if (BUDDHA_ANNOUNCE.test(raw)) return FIG_BUDDHA;
  return FIG_ANANDA;
}
export function figuresForTurns(id, turns) {
  let prev = FIG_NONE;
  return (turns || []).map(t => {
    const fig = detectSpeaker(id, t[0], t[1], prev);
    if (fig) prev = fig;
    return fig;
  });
}
export function speakerAmbiguous(id) { return (FIG_AMBIGUOUS[id] || []).slice(); }

const FIG_SVG = {
  buddha: `<svg viewBox="0 0 240 320" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <!-- Seated Buddha, three-quarter facing left (toward 須菩提). Halo, ushnisha, lotus. -->
  <g opacity=".8">
    <circle cx="138" cy="96" r="70" stroke-width="1.05"/>
    <circle cx="138" cy="96" r="61" stroke-width="1.6"/>
  </g>
  <!-- 肉髻 -->
  <path d="M128 48c2-16 8-26 14-26s12 10 13 26" stroke-width="1.7"/>
  <path d="M132 36c3-5 6.5-7.5 10-7.5s7 2.5 10 7.5" stroke-width="1.25"/>
  <!-- head looking left: crown, back, jaw, chin, lips, nose, brow -->
  <path d="M154 58
    c14 6 24 24 24 46
    c0 16-6 30-16 38
    c-8 6-16 8-24 6
    c-6-1-18-6-26-16
    c-4-6-8-10-9-18
    c-1-4 1-8 5-10
    c3-2 6-6 7-10
    c2-8 6-18 16-24
    c7-5 16-8 23-8z" stroke-width="1.7"/>
  <!-- ear (near, right side of the head) -->
  <path d="M166 92c8 2 12 14 8 26-2 6-6 10-11 11" stroke-width="1.55"/>
  <!-- brow + eye looking left, far-eye hint, urna, nose already in silhouette, mouth -->
  <path d="M116 92c8-5 20-6 30-2" stroke-width="1.2"/>
  <path d="M118 104c8-4 18-4 24 1" stroke-width="1.4"/>
  <path d="M122 104c2 2.2 5.2 2.6 7.4.2" stroke-width="1.1"/>
  <path d="M148 100c3 0 6 1 7 3" stroke-width=".95"/>
  <circle cx="132" cy="90" r="1.3" fill="currentColor" stroke="none"/>
  <path d="M118 122c5 3.5 14 4 22 0" stroke-width="1.2"/>
  <!-- neck -->
  <path d="M132 140c2 8 8 12 16 12 8 0 12-4 14-12"/>
  <!-- torso, 3/4 to the left; left shoulder nearer 須菩提 -->
  <path d="M78 168c12-22 32-32 58-33 28-1 52 10 66 28" stroke-width="1.7"/>
  <path d="M78 168c-8 26-6 56 8 80 12 20 32 34 54 36" stroke-width="1.7"/>
  <path d="M202 163c8 28 6 58-8 82-12 20-32 36-56 38" stroke-width="1.7"/>
  <!-- robe folds -->
  <path d="M138 152c-10 12-20 20-22 38-3 22 4 42 16 58" stroke-width="1.25"/>
  <path d="M154 152c10 14 16 30 12 52-3 18-10 34-20 46" stroke-width="1.2"/>
  <path d="M124 186c12 8 28 10 42 2" stroke-width="1.15"/>
  <path d="M118 210c10 6 24 8 36 2" stroke-width="1.1"/>
  <!-- both hands in the lap, a quiet dhyāna mudra -->
  <path d="M118 222c10 12 26 16 42 8" stroke-width="1.55"/>
  <path d="M124 226c10 7 24 8 34 2" stroke-width="1.25"/>
  <path d="M128 222h32" stroke-width="1.2"/>
  <!-- lotus -->
  <path d="M58 252c18 8 42 16 72 16 32 0 60-8 80-18" stroke-width="1.65"/>
  <path d="M62 252c-8 16 20 32 70 32 52 0 80-16 76-32" stroke-width="1.65"/>
  <path d="M86 274c12 10 32 16 46 16 16 0 36-6 50-16" stroke-width="1.2"/>
  <path d="M100 228c-6 10-4 20 6 28" stroke-width="1.15"/>
  <path d="M176 226c6 10 4 20-6 28" stroke-width="1.15"/>
</svg>`,
  subhuti: `<svg viewBox="0 0 220 320" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <!-- Elder 須菩提 kneeling, three-quarter facing right toward the Buddha; 合掌, 偏袒右肩. -->
  <!-- shaved head in 3/4, looking up and right -->
  <path d="M86 48
    c-16 8-26 26-26 46
    c0 16 6 30 18 38
    c8 6 18 8 26 6
    c8-2 18-8 24-18
    c3-5 6-9 6-14
    c0-4-2-7-5-9
    c-3-2-5-6-5-10
    c-2-10-8-20-18-26
    c-8-5-18-6-26-8z" stroke-width="1.7"/>
  <!-- ear (near, left side of the head) -->
  <path d="M74 88c-8 2-11 14-7 26 2 6 6 10 11 11" stroke-width="1.5"/>
  <!-- brow, eye looking right, mouth -->
  <path d="M96 86c10-4 22-4 32 2" stroke-width="1.2"/>
  <path d="M104 98c10-3.5 20-2.5 26 2" stroke-width="1.4"/>
  <path d="M110 97.5c2 2.2 5.4 2.6 7.4.2" stroke-width="1.1"/>
  <path d="M118 120c8 3 18 2.5 26-2" stroke-width="1.2"/>
  <!-- neck -->
  <path d="M108 128c2 8 8 12 16 12 7 0 12-4 13-11"/>
  <!-- left (near) shoulder, robed; the robe crosses the chest and leaves the right shoulder bare -->
  <path d="M58 160c10-22 28-34 50-36 12-1 24 2 32 8" stroke-width="1.65"/>
  <path d="M58 160c-6 26 0 54 14 76 10 16 26 30 46 34" stroke-width="1.65"/>
  <path d="M72 158c16 18 26 40 28 64" stroke-width="1.25"/>
  <path d="M80 186c10 12 16 26 16 42" stroke-width="1.15"/>
  <!-- bare right shoulder + upper arm, toward the Buddha -->
  <path d="M148 140c16 6 28 20 30 36" stroke-width="1.65"/>
  <path d="M178 176c4 20-2 42-14 60" stroke-width="1.55"/>
  <path d="M152 144c8 16 8 34 1 50" stroke-width="1.2"/>
  <!-- 合掌 at the chest, clearly below the chin, fingers up and toward the Buddha -->
  <path d="M132 172c-1 14 1 26 6 36" stroke-width="1.65"/>
  <path d="M150 170c3 14 4 26 0 36" stroke-width="1.65"/>
  <path d="M138 208c5 5 12 6 18 4" stroke-width="1.4"/>
  <path d="M134 172l7-26" stroke-width="1.5"/>
  <path d="M148 170l-4-26" stroke-width="1.5"/>
  <path d="M138 172l5-20" stroke-width="1.25"/>
  <path d="M146 171l-3-20" stroke-width="1.25"/>
  <path d="M141 172l2-16" stroke-width="1.1"/>
  <!-- kneeling in 3/4: thighs down, shins along the ground, 右膝著地 -->
  <path d="M72 236c-2 16 10 32 36 40" stroke-width="1.6"/>
  <path d="M156 240c6 14-4 30-28 38" stroke-width="1.6"/>
  <path d="M72 236c12 12 32 20 50 20 20 0 40-8 52-20" stroke-width="1.5"/>
  <path d="M54 270c20 16 48 24 74 24 28 0 58-8 78-24" stroke-width="1.6"/>
  <path d="M68 278h18M184 278h-18" stroke-width="1.25"/>
  <path d="M92 248c8 10 22 16 34 16" stroke-width="1.15"/>
</svg>`,
  ananda: `<svg viewBox="0 0 220 320" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <!-- Young 阿難, facing the reader, recounting the scene. No halo, no ushnisha. -->
  <ellipse cx="110" cy="78" rx="34" ry="38" stroke-width="1.7"/>
  <path d="M82 58c8-10 18-15 28-15 12 0 24 5 32 15" stroke-width="1.25"/>
  <!-- youthful ears (not long lobes) -->
  <path d="M76 76c-8 3-10 16-5 26 2 5 6 8 10 9" stroke-width="1.5"/>
  <path d="M144 76c8 3 10 16 5 26-2 5-6 8-10 9" stroke-width="1.5"/>
  <!-- brows, eyes to the reader, nose, a speaking mouth -->
  <path d="M90 70c8-4 16-4 20 0" stroke-width="1.15"/>
  <path d="M114 70c8-4 16-4 20 0" stroke-width="1.15"/>
  <path d="M92 84c6-3.2 14-3.4 18 0" stroke-width="1.4"/>
  <path d="M114 84c6-3.2 14-3.4 18 0" stroke-width="1.4"/>
  <path d="M97 84c1.6 2 4.4 2.4 6.4.2" stroke-width="1.05"/>
  <path d="M119 84c1.6 2 4.4 2.4 6.4.2" stroke-width="1.05"/>
  <path d="M110 88c0 10-2 16-7 20" stroke-width="1.2"/>
  <path d="M100 116c7 4 16 4 20 0" stroke-width="1.25"/>
  <path d="M106 118c2.4 3.2 8 3.2 10.2 0" stroke-width="1.1"/>
  <!-- neck + collar -->
  <path d="M96 116v16c5 9 23 9 28 0v-16"/>
  <path d="M96 132c7 9 21 9 28 0" stroke-width="1.2"/>
  <!-- full robe, both shoulders -->
  <path d="M48 158c14-24 36-34 62-34s48 10 62 34" stroke-width="1.7"/>
  <path d="M48 158c-8 32-2 64 16 88 12 16 32 28 46 28" stroke-width="1.7"/>
  <path d="M172 158c8 32 2 64-16 88-12 16-32 28-46 28" stroke-width="1.7"/>
  <!-- chest folds -->
  <path d="M92 144c-8 26-8 52-2 76" stroke-width="1.2"/>
  <path d="M128 144c8 26 8 52 2 76" stroke-width="1.2"/>
  <path d="M100 156c8 5 20 5 28 0" stroke-width="1.15"/>
  <!-- left hand, lower, open, as if holding the tale -->
  <path d="M70 200c-12 6-18 18-12 30 5 10 16 14 26 12" stroke-width="1.55"/>
  <path d="M62 218c-7 0-11 4-11 9" stroke-width="1.2"/>
  <path d="M68 224c-6 2-8 6-7 10" stroke-width="1.15"/>
  <!-- right arm raised; an open palm toward the reader, recounting -->
  <path d="M160 150c10-8 24-10 32 0 6 8 4 18-2 24" stroke-width="1.6"/>
  <path d="M190 152
    c2-10 10-16 18-14
    c8 2 12 12 8 20
    c-2 6-6 10-12 12
    c-6 1-12-1-16-6
    c-2-3-1-8 2-12z" stroke-width="1.5"/>
  <path d="M198 140c1-7 4-11 8-12" stroke-width="1.2"/>
  <path d="M204 142c2-6 6-9 10-9" stroke-width="1.15"/>
  <path d="M208 148c3-4 7-6 11-5" stroke-width="1.1"/>
  <path d="M208 156c4-2 8-2 11 1" stroke-width="1.05"/>
  <!-- sleeve folds -->
  <path d="M54 176c-10 12-10 28 0 42" stroke-width="1.25"/>
  <path d="M166 164c10 6 14 20 8 36" stroke-width="1.25"/>
  <!-- seat -->
  <path d="M44 250c16 12 38 20 66 20 28 0 52-8 68-20" stroke-width="1.65"/>
  <path d="M48 250c-6 16 20 32 62 32 44 0 70-16 66-32" stroke-width="1.65"/>
  <path d="M76 270c10 10 22 14 34 14 14 0 28-4 38-14" stroke-width="1.15"/>
</svg>`
};
const FIG_LABEL = { buddha: '佛', subhuti: '須菩提', ananda: '阿難' };
const figSvg = name => {
  const p = SPEAKER_PATHS[name];
  if (!p) return `<img src="img/speakers/${name}.png" alt="">`;
  const meet = name === 'buddha' ? 'xMinYMin meet' : 'xMidYMax meet';
  return `<svg class="fig-svg" viewBox="${p.viewBox}" preserveAspectRatio="${meet}" aria-hidden="true" focusable="false">
    <defs>
      <mask id="fig-mask-${name}" maskUnits="userSpaceOnUse">
        <rect x="0" y="0" width="${p.width}" height="${p.height}" fill="black"/>
        ${String(p.d).split(/(?=[Mm])/).filter(Boolean).map(seg =>
          `<path class="fig-draw" d="${seg}" fill="none" stroke="white" stroke-width="${p.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`
        ).join('')}
      </mask>
    </defs>
    <image class="fig-line-draw" href="img/speakers/${name}-line.png" width="${p.width}" height="${p.height}" mask="url(#fig-mask-${name})"/>
    <image class="fig-line-full" href="img/speakers/${name}-line.png" width="${p.width}" height="${p.height}"/>
    <image class="fig-wash" href="img/speakers/${name}-wash.png" width="${p.width}" height="${p.height}"/>
  </svg>`;
};
const speakersMarkup = () => `<div class="ink-speakers" id="inkSpeakers" aria-hidden="true">
    <div class="ink-fig" data-fig="buddha">${figSvg('buddha')}</div>
    <div class="ink-fig" data-fig="subhuti">${figSvg('subhuti')}</div>
    <div class="ink-fig" data-fig="ananda">${figSvg('ananda')}</div>
  </div>`;
if (typeof window !== 'undefined') {
  window.RW_detectSpeaker = detectSpeaker;
  window.RW_figuresForTurns = figuresForTurns;
  window.RW_speakerAmbiguous = speakerAmbiguous;
}

const DEFAULT_FORMULAS = ['於汝意云何', '於意云何', '所以者何', '何以故'];
// ---------- smart breaking (Kelvin 2026-11-30: keep the large size; break a phrase that cannot fit at a sensible point) ----------
// inside[p] is true when a cut before glyph p would fall inside a protected term (or a run of numerals).
export function termInside(glyphs, terms) {
  const s = glyphs.join(''), n = glyphs.length, inside = new Array(n + 1).fill(false);
  const mark = (a, len) => { for (let p = a + 1; p < a + len; p++) inside[p] = true; };
  for (const t of terms) { if (t.length < 2) continue; let at = s.indexOf(t); while (at >= 0) { mark(at, t.length); at = s.indexOf(t, at + 1); } }
  NUM_RUN.lastIndex = 0; let m; while ((m = NUM_RUN.exec(s))) mark(m.index, m[0].length);
  return inside;
}
// cost of a cut before glyph p (lower is better; Infinity = never). phrase[p-1]: a phrase boundary after glyph p-1, item[p-1]: a 、 item boundary.
export function cutCosts(glyphs, { phrase = [], item = [], terms = [], bigram = null } = {}) {
  const n = glyphs.length, inside = termInside(glyphs, terms), cost = new Array(n + 1).fill(0);
  const starts = new Set(), ends = new Set(), s = glyphs.join('');
  for (const t of terms) { if (t.length < 2) continue; let at = s.indexOf(t); while (at >= 0) { starts.add(at); ends.add(at + t.length); at = s.indexOf(t, at + 1); } }
  const inList = item.some(Boolean);
  for (let p = 1; p < n; p++) {
    if (inside[p] && !phrase[p - 1] && !item[p - 1]) { cost[p] = Infinity; continue; }
    let c = 3;
    if (inList && !phrase[p - 1] && !item[p - 1]) c += 3; // inside a 、-list, cut between items, not inside one
    if (phrase[p - 1]) c -= 10;
    else if (item[p - 1]) c -= 7;
    if (FN_BEFORE.includes(glyphs[p])) c -= 2;
    if (FN_AFTER.includes(glyphs[p - 1])) c -= 2;
    // never leave a preposition hanging at a piece end (須菩提在｜大眾中), or start a piece with a particle (…｜者)
    // (not when that glyph closes a protected term: 無量千萬佛所｜種諸善根 — 所 is a noun there)
    if (!phrase[p - 1] && !item[p - 1] && FN_BEFORE.includes(glyphs[p - 1]) && !ends.has(p)) c += '於以'.includes(glyphs[p - 1]) ? 6 : 3; // rw-v29: 於／以 take an object — 至於｜琰魔法王 is worse than 復｜…
    if (!phrase[p - 1] && !item[p - 1] && FN_AFTER.includes(glyphs[p])) c += 3;
    const edge = starts.has(p) || ends.has(p);
    if (edge) c -= 1.5;
    // corpus cohesion of the two glyphs either side (a frequent pair is likely one word) — not at a known term edge
    // normalised: count(ab) / min(count(a·), count(·b)), so a glyph that follows everything (須菩提｜在) is not glued to its neighbour
    if (bigram && !edge) {
      const a = glyphs[p - 1], b = glyphs[p], n2 = bigram.get(a + b) || 0;
      if (bigram.L && n2 >= 2) c += Math.min(4, 6 * n2 / Math.max(1, Math.min(bigram.L.get(a) || 1, bigram.R.get(b) || 1)));
      else if (!bigram.L) c += Math.min(4, Math.log2(1 + n2) * 0.7);
    }
    cost[p] = c;
  }
  return cost;
}
// split n glyphs into pieces of ≥3 glyphs that each fit (fits(a, b)), fewest pieces, then lowest cut cost + balance.
export function smartPieces(n, cost, fits, minLen = 3) {
  if (n < 2 * minLen) return null;
  const maxParts = Math.floor(n / minLen);
  let found = null, mFirst = 0;
  for (let m = 2; m <= maxParts; m++) {
    if (mFirst && m > mFirst + 1) break; // one extra piece is allowed when it buys clearly better cut points

    const target = n / m, best = Array.from({ length: m + 1 }, () => new Map());
    best[0].set(0, { c: 0, prev: -1 });
    for (let q = 1; q <= m; q++) {
      for (const [a, from] of best[q - 1]) {
        for (let b = a + minLen; b <= n; b++) {
          if (b < n && cost[b] === Infinity) continue;
          if (q === m && b !== n) continue;
          if (n - b > 0 && n - b < minLen) continue;
          if (!fits(a, b)) break;
          const cc = from.c + (b < n ? cost[b] : 0) + 0.6 * Math.abs((b - a) - target);
          const cur = best[q].get(b);
          if (!cur || cc < cur.c) best[q].set(b, { c: cc, prev: a });
        }
      }
    }
    const end = best[m].get(n);
    if (end) {
      const cuts = []; let b = n, q = m;
      while (q > 0) { const e = best[q].get(b); cuts.unshift([e.prev, b]); b = e.prev; q--; }
      const total = end.c + 4 * m;
      if (!found || total < found.total) found = { cuts, total };
      if (!mFirst) mFirst = m;
    }
  }
  return found ? found.cuts : null;
}
const displayGlyphs = s => {
  let n = 0;
  for (const c of s) if (!DROP.test(c) && !ENUM.test(c) && !MINOR.test(c) && !MAJOR.test(c) && c !== '\n') n++;
  return n;
};
// Split text before/after each token that is not mid-word: at the start, or right after punctuation / a quote (`before`).
// A short lead-in (≤2 glyphs — 復次，須菩提！ / 唯然。世尊！) rides on the token's page, so it never becomes a 1–2 glyph stub page.
const TOKEN_BEFORE = /[。！？!?．\n、，,､』」「『]/;
const splitAt = (text, re, before) => {
  const segs = [];
  let last = 0;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    const at = m.index, prev = at > 0 ? text[at - 1] : '';
    if (at > 0 && !before.test(prev)) continue;
    const lead = displayGlyphs(text.slice(last, at));
    const s0 = lead <= 2 ? last : at;
    if (s0 === at && lead) segs.push(text.slice(last, at));
    segs.push(text.slice(s0, m.index + m[0].length));
    last = m.index + m[0].length;
  }
  if (last < text.length && displayGlyphs(text.slice(last))) segs.push(text.slice(last));
  return segs.length ? segs : [text];
};
const splitVocatives = (text, cfg) => cfg.VOC ? splitAt(text, cfg.VOC, TOKEN_BEFORE) : [text];
const splitFormulas = (text, cfg) => splitAt(text, cfg.FORMULA_TOKEN, TOKEN_BEFORE);
const EXCL_PIECE = /^[^。？?！!，,；;：:、\n「」『』]{1,7}[！!]\s*/;
// leading run of short exclamations that names the addressee: 此地微塵甚多！世尊！甚多！善逝！ (a trailing lone vocative starts the next page)
const exclHead = (text, cfg) => {
  const pieces = []; let rest = text, m;
  while ((m = rest.match(EXCL_PIECE))) { pieces.push(m[0]); rest = rest.slice(m[0].length); }
  const isVoc = p => cfg.vocatives.includes(p.replace(/[！!\s]/g, ''));
  while (pieces.length && rest && isVoc(pieces[pieces.length - 1])) { rest = pieces.pop() + rest; }
  if (pieces.length < 3 || !pieces.some(isVoc) || isVoc(pieces[0])) return '';
  const h = pieces.join('');
  return displayGlyphs(h) <= 16 ? h : '';
};
const SPEECH = k => k !== 't' && k !== 'n' && k !== 'i';
const ENUM_END = /[、､]\s*$/;
const PHRASE_END = /[，；：,;:、､。！？!?．\n「」『』“”‘’（）()]\s*$/;
const splitContent = (k, text, cfg) => {
  if (!SPEECH(k)) return [text];
  // parts: [text, fixed] — a short reply head (不也世尊 / 甚多善逝 …) is one page and is not split further
  let parts = [[text, false]];
  if (k !== 'b') {
    const m = text.match(REPLY_HEAD);
    if (m) parts = displayGlyphs(text.slice(m[0].length)) ? [[m[0], true], [text.slice(m[0].length), false]] : [[text, true]];
    // an all-exclamation reply that names the addressee (此地微塵甚多！世尊！甚多！善逝！) is one short page, not split around the name
    else if (cfg.vocativePages) {
      const h = exclHead(text, cfg);
      if (h) parts = displayGlyphs(text.slice(h.length)) ? [[h, true], [text.slice(h.length), false]] : [[text, true]];
    }
  }
  parts = parts.flatMap(([p, f]) => f ? [[p, f]] : splitVocatives(p, cfg).map(x => [x, false]));
  parts = parts.flatMap(([p, f]) => f ? [[p, f]] : splitFormulas(p, cfg).map(x => [x, false]));
  return parts.map(x => x[0]);
};
// A RW_DIALOGUE passage boundary used to be a hard page break. Two kinds of boundary are not phrase ends and are rejoined
// (display only; the source is unchanged), then pagesForTurn() re-splits at real phrase breaks:
//  (a) a passage that ends on 、 (the middle of a list such as 受持、｜讀誦此經);
//  (b) the reading text (RW_TEXTS) is split into blocks at the source PDF's page breaks and RW_DIALOGUE inherits them,
//      e.g. 「…未曾得聞如是之」 + 「經。世尊！…」: a block that ends with no punctuation at all, inside one speaker's speech.
export function joinCuts(src, id) {
  const blocks = (typeof window !== 'undefined' && window.RW_TEXTS?.[id]) || [];
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const t = src[i], prev = out[out.length - 1];
    const lastB = prev && (prev[3] ? prev[3][prev[3].length - 1][1] : prev[2]);
    const blk = prev && blocks[lastB];
    const blkText = blk ? String(blk[1] ?? '').trimEnd() : '';
    const same = prev && prev[0] === t[0] && t[0] !== 't' && t[0] !== 'i';
    // (a) the passage was cut after an enumeration mark 、 — a list is one phrase, so it continues
    const listCut = same && ENUM_END.test(prev[1]);
    // (b) a speech passage ends where the reading block (a PDF page) ends with no punctuation at all
    const pageCut = same && SPEECH(t[0]) && lastB !== t[2] && blk && blk[0] === 'p'
      && !PHRASE_END.test(blkText) && !PHRASE_END.test(prev[1]) && blkText.endsWith(prev[1].trimEnd().slice(-6));
    const cut = listCut || pageCut;
    if (cut) { prev[3] = (prev[3] || []).concat([[prev[1].length, t[2]]]); prev[1] += t[1]; }
    else out.push(t.slice(0, 3));
  }
  return out;
}
export function expandDialogue(src, id) {
  const cfg = dlgConfig(id);
  const out = [];
  for (const t of (id && cfg.joinCuts ? joinCuts(src, id) : src)) {
    const [k, text, block] = t, cuts = t[3] || [];
    let at = 0;
    for (const part of splitContent(k, text, cfg)) {
      const p0 = text.indexOf(part, at); if (p0 >= 0) at = p0;
      let b = block;
      for (const [off, b2] of cuts) if (at >= off) b = b2;
      out.push([k, part, b]);
      at += part.length;
    }
  }
  return out;
};
const phraseUnits = text => {
  const units = [];
  let cur = '';
  for (const c of text) {
    cur += c;
    if (ENUM.test(c)) continue; // enumeration list stays one phrase (no gap, no page-split)
    if (MINOR.test(c) || MAJOR.test(c)) { units.push(cur); cur = ''; }
  }
  if (cur) units.push(cur);
  const glued = [];
  for (const u of units) {
    if (glued.length && displayGlyphs(u) <= 2) glued[glued.length - 1] += u;
    else glued.push(u);
  }
  if (glued.length > 1 && displayGlyphs(glued[0]) <= 2) { glued[1] = glued[0] + glued[1]; glued.shift(); }
  return glued.length ? glued : [text];
};

const ico = {
  prev: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  play: '<svg class="i-play" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3 L13 8 L5 13 Z" fill="currentColor"/></svg><svg class="i-pause" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 3.5v9M10.8 3.5v9" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>',
  restart: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5M3 2.6v2.5h2.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 9 L7 5 L11 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

export function setupDialogue(R, { store, $, $$, esc, announce, debounce, hideBar, fs }) {
  const srcDlg = window.RW_DIALOGUE?.[R.id];
  if (!srcDlg || !srcDlg.length) return;
  const rawTurns = expandDialogue(srcDlg, R.id);
  let turns = rawTurns, N = turns.length;
  const SPK = SPK_BY[R.id] || {};
  const introLines = INTRO[R.id] || ['', ''];
  const st = store.data.settings;
  const posMap = (st.dlgPos ||= {});
  const modeMap = (st.modeByDoc ||= {});
  const rd = $('.reader');
  const root = document.documentElement;
  R.mode = 'read';

  // ---------- the stage ----------
  const stage = document.createElement('section');
  stage.className = 'ink'; stage.id = 'dlgStage'; stage.setAttribute('lang', 'zh-Hant'); stage.setAttribute('aria-label', t('dialogueStage')); stage.tabIndex = -1;
  stage.dataset.vert = st.dlgVert === false ? '0' : '1';
  stage.innerHTML = `<div class="ink-bg" aria-hidden="true"><i class="ink-cloud ink-cloud-a"></i><i class="ink-cloud ink-cloud-b"></i></div>
    <div class="ink-field" id="inkField"></div>
    <button type="button" class="ink-lotus" id="inkLotus" hidden aria-label="${t('lotusAria', { n: 0 })}" title="${t('lotusProgress')}"></button>
    <p class="ink-lotus-tip" id="inkLotusTip" hidden role="status">${t('lotusDone', { n: 0 })}</p>
    <div class="ink-lotus-finale" id="inkLotusFinale" hidden></div>
    <p class="ink-hint" id="inkHint" aria-hidden="true"><span class="ink-hint-phone">${t('hintPhone')}</span><span class="ink-hint-desk">${t('hintDesk')}</span></p>
    <div class="ink-edges" aria-hidden="true"><span class="ink-edge ink-edge-next">‹</span><span class="ink-edge ink-edge-prev">›</span></div>
    <div class="ink-scrub" id="inkScrub">
      <p class="ink-scrub-lab" id="inkScrubLab" hidden></p>
      <div class="ink-scrub-hit" id="inkScrubHit">
        <div class="ink-scrub-track">
          <span class="ink-scrub-ticks" id="inkScrubTicks" aria-hidden="true"></span>
          <i class="ink-scrub-fill" id="inkProg"></i>
          <i class="ink-scrub-thumb" id="inkScrubThumb"></i>
        </div>
      </div>
    </div>
    <div class="ink-playbar" id="inkPlaybar">
      <button type="button" class="ink-playbtn" data-a="play" aria-pressed="false" aria-label="${t('autoplay')}" title="${t('autoplay')}">${ico.play}</button>
      <button type="button" class="ink-speedbtn" data-a="speed" aria-label="${t('speedOf', { sp: t('speedNormal') })}" title="${t('speed')}">${t('speedNormal')}</button>
    </div>
    <div class="ink-tools" id="inkTools">
      <button type="button" class="ink-dot" id="inkDot" aria-expanded="false" aria-label="${t('showDlgTools')}" title="${t('showDlgTools')}"></button>
      <div class="ink-row" id="inkRow" role="toolbar" aria-label="${t('dlgTools')}">
        <button type="button" class="ik ik-read" data-a="read" aria-label="${t('switchToReading')}" title="${t('reading')}">${t('reading')}</button>
        <button type="button" class="ik" data-a="prev" aria-label="${t('previousPass')} (←)" title="${t('previousPass')} (←)">${ico.prev}</button>
        <button type="button" class="ik ik-play" data-a="play" aria-pressed="false" aria-label="${t('autoplay')}" title="${t('autoplay')} (P)">${ico.play}</button>
        <button type="button" class="ik ik-speed" data-a="speed" aria-label="${t('speed')}" title="${t('speed')}"></button>
        <button type="button" class="ik ik-vert" data-a="vert" aria-pressed="true" aria-label="${t('vertical')} / ${t('horizontal')}" title="${t('vertical')} / ${t('horizontal')}"></button>
        <button type="button" class="ik ik-toc" data-a="toc" aria-label="${t('contents')}" title="${t('contents')}">${t('contents')}</button>
        <button type="button" class="ik" data-a="restart" aria-label="${t('restart')}" title="${t('restart')}">${ico.restart}</button>
        <button type="button" class="ik fs-btn" data-a="fs" hidden aria-label="${t('fullscreen')}"></button>
        <button type="button" class="ik ik-lotus" data-a="lotus-reset" hidden aria-label="${t('resetLotus')}" title="${t('resetLotus')}">蓮</button>
        <button type="button" class="ik" data-a="close" aria-label="${t('hideTools')}" title="${t('hideTools')}">${ico.close}</button>
      </div>
    </div>
    <div class="ink-toc" id="inkToc" hidden role="dialog" aria-label="${t('contents')}"><button type="button" class="ik ink-toc-x" id="inkTocX" aria-label="${t('closeContents')}">✕</button><ol id="inkTocList"></ol></div>
    <p class="sr-only" id="dlgLive" aria-live="polite"></p>`;
  R.root.appendChild(stage);
  if (dlgConfig(R.id).speakerFigures) {
    stage.classList.add('has-speakers');
    stage.dataset.quietRipple = dlgConfig(R.id).quietTapRipple === false ? '0' : '1';
    const bg = stage.querySelector('.ink-bg');
    bg.insertAdjacentHTML('afterend', speakersMarkup());
  }
  const spkEl = $('#inkSpeakers', stage);
  let figureMap = [];
  const field = $('#inkField', stage), hint = $('#inkHint', stage), prog = $('#inkProg', stage), live = $('#dlgLive', stage);
  const tools = $('#inkTools', stage), tocEl = $('#inkToc', stage);
  const lotusBtn = $('#inkLotus', stage), lotusTip = $('#inkLotusTip', stage), lotusFinaleEl = $('#inkLotusFinale', stage);
  const btn = a => $(`[data-a="${a}"]`, stage);

  // ---------- state ----------
  let idx = -1, phase = 'idle', playing = false, tWrite = 0, tHold = 0, tOut = 0, tPeek = 0, tHint = 0, tFinale = 0, tLotusTip = 0, tLotusLong = 0, tScrub = 0, tFig = 0, tBound = [], figDrawing = false, figHoldAt = 0, pendingNext = null, started = false, tLit = 0, litHold = false, iconEl = null, iconFen = 0, tIcon = [], palmEl = null, palmFen = 0, tPalm = [];
  let speedI = SPEEDS.findIndex(s => s.k === st.dlgSpeed); if (speedI < 0) speedI = 1;
  const cur = () => field.firstElementChild;
  const lenOf = i => (i < 0 ? introLines.join('').length : turns[i][1].replace(/\n/g, '').length);
  const savePos = debounce(() => { if (!R.dead) { posMap[R.id] = idx + 1; store.save(); } }, 300);

  // ---------- 32-petal lotus (Diamond Sutra 品 progress) ----------
  // A 品 is complete when the reader reaches that 品's last page (the page before the next title, or N-1 for 品 32).
  // Order-independent; persisted per text id. Finale auto-plays once on a user-facing mount (write/fade), not on instant show().
  const hasLotus = rawTurns.filter(t => t[0] === 't').length === 32;
  let lotusRanges = null;
  const refreshLotusRanges = () => {
    if (!hasLotus) { lotusRanges = null; return; }
    const titleIdx = [];
    for (let i = 0; i < N; i++) if (turns[i][0] === 't') titleIdx.push(i);
    lotusRanges = titleIdx.length === 32
      ? titleIdx.map((start, k) => ({ pin: k + 1, start, end: k + 1 < titleIdx.length ? titleIdx[k + 1] - 1 : N - 1 }))
      : null;
  };
  refreshLotusRanges();
  // 分 ranges for speaker figures: draw-on plays only at the opening title of each 分.
  let fenRanges = [];
  const refreshFenRanges = () => {
    const titleIdx = [];
    for (let i = 0; i < N; i++) if (turns[i][0] === 't') titleIdx.push(i);
    if (!titleIdx.length) {
      const open = figureMap.findIndex(f => f);
      fenRanges = N > 0 ? [{ start: 0, end: N - 1, open: open >= 0 ? open : 0, no: 1, redrawBuddha: true }] : [];
      return;
    }
    fenRanges = titleIdx.map((start, k) => ({
      start,
      end: k + 1 < titleIdx.length ? titleIdx[k + 1] - 1 : N - 1,
      open: start,
      no: k + 1,
      redrawBuddha: FIG_REDRAW_BUDDHA_FENS.includes(k + 1)
    }));
  };
  refreshFenRanges();
  const fenOf = i => (i >= 0 && fenRanges.length) ? (fenRanges.find(f => i >= f.start && i <= f.end) || null) : null;
  const isFenOpen = i => { const f = fenOf(i); return !!(f && f.open === i); };
  const fenNo = i => { const f = fenOf(i); return f ? f.no : 0; };
  const isQuietPage = i => {
    if (!spkEl || i < 0 || !turns[i]) return false;
    const keys = QUIET_KEYS[fenNo(i)]; if (!keys) return false;
    const p = hanOnly(turns[i][1]); if (p.length < 2) return false;
    return keys.some(k => p.includes(k) || (p.length >= 4 && k.includes(p)) || overlapLen(p, k) >= 6);
  };
  const lockedOf = i => FEN_LOCKED[fenNo(i)] || '';
  const openMsOf = no => (FEN_ICONS[no] && FEN_ICONS[no].open) || FEN_OPEN_NO_ICON[no] || 2500;
  const fenCompanion = i => {
    const f = fenOf(i);
    if (!f) return FIG_SUBHUTI;
    if (FEN_LOCKED[f.no]) return FEN_LOCKED[f.no];
    for (let j = f.start; j <= f.end; j++) {
      const fig = figureMap[j];
      if (fig === FIG_ANANDA) return FIG_ANANDA;
      if (fig === FIG_SUBHUTI || fig === FIG_BUDDHA) return FIG_SUBHUTI;
    }
    return FIG_SUBHUTI;
  };
  const pinOfLastPage = i => {
    if (!lotusRanges || i < 0) return 0;
    const r = lotusRanges.find(x => x.end === i);
    return r ? r.pin : 0;
  };
  const loadLotus = () => {
    const raw = ((st.dlgLotus ||= {})[R.id]) || { done: [], finale: false };
    const done = new Set((raw.done || []).filter(n => n >= 1 && n <= 32));
    return { done, finale: !!raw.finale };
  };
  const lotusState = loadLotus();
  let finalePlaying = false, lotusLongFired = false;
  const persistLotus = () => {
    (st.dlgLotus ||= {})[R.id] = { done: [...lotusState.done].sort((a, b) => a - b), finale: !!lotusState.finale };
    store.save();
  };
  const petalD = (r0, r1, w) => {
    const y0 = 50 - r0, y1 = 50 - r1, ym = (y0 + y1) / 2;
    return `M50,${y0.toFixed(2)} C${(50 + w).toFixed(2)},${ym.toFixed(2)} ${(50 + w * 0.42).toFixed(2)},${(y1 + 3).toFixed(2)} 50,${y1.toFixed(2)} C${(50 - w * 0.42).toFixed(2)},${(y1 + 3).toFixed(2)} ${(50 - w).toFixed(2)},${ym.toFixed(2)} 50,${y0.toFixed(2)} Z`;
  };
  const buildLotusSvg = () => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = `<defs>
      <linearGradient id="lotusInk" x1="26" y1="18" x2="80" y2="88" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#f4e2c6"/><stop offset="45%" stop-color="#e8c4b0"/><stop offset="100%" stop-color="#d9a8a0"/>
      </linearGradient>
    </defs>`;
    const rings = [
      { n: 8, r0: 10, r1: 32, w: 7.6, rot: 0 },
      { n: 8, r0: 22, r1: 42.5, w: 8.0, rot: 22.5 },
      { n: 16, r0: 36, r1: 48.6, w: 6.15, rot: 11.25 },
    ];
    // Draw outer ring first so the heart sits on top; pin numbers still run inner → outer (1–8, 9–16, 17–32).
    const groups = rings.map(() => document.createElementNS(NS, 'g'));
    let pin = 1;
    rings.forEach((ring, ri) => {
      const g = groups[ri];
      g.setAttribute('class', 'lotus-ring lotus-ring-' + ri);
      for (let i = 0; i < ring.n; i++) {
        const ang = ring.rot + i * (360 / ring.n);
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', petalD(ring.r0, ring.r1, ring.w));
        p.setAttribute('class', 'pt pt-r' + ri);
        p.dataset.pin = String(pin++);
        p.style.setProperty('--ang', ang + 'deg');
        g.appendChild(p);
      }
    });
    for (let i = groups.length - 1; i >= 0; i--) svg.appendChild(groups[i]);
    const seed = document.createElementNS(NS, 'circle');
    seed.setAttribute('class', 'lotus-seed'); seed.setAttribute('cx', '50'); seed.setAttribute('cy', '50'); seed.setAttribute('r', '7');
    const heart = document.createElementNS(NS, 'circle');
    heart.setAttribute('class', 'lotus-heart'); heart.setAttribute('cx', '50'); heart.setAttribute('cy', '50'); heart.setAttribute('r', '3.1');
    svg.appendChild(seed); svg.appendChild(heart);
    return svg;
  };
  const paintLotus = ({ bloomPin } = {}) => {
    if (!hasLotus) return;
    lotusBtn.querySelectorAll('.pt').forEach(p => {
      const pin = +p.dataset.pin;
      const earned = lotusState.done.has(pin);
      p.classList.toggle('earned', earned);
      if (bloomPin && pin === bloomPin && earned) {
        p.classList.remove('bloom');
        void p.getBoundingClientRect();
        p.classList.add('bloom');
        p.addEventListener('animationend', () => p.classList.remove('bloom'), { once: true });
      }
    });
    const n = lotusState.done.size;
    const label = t('lotusAria', { n });
    lotusBtn.setAttribute('aria-label', label);
    lotusBtn.setAttribute('title', label);
    lotusTip.textContent = t('lotusDone', { n });
    stage.classList.toggle('lotus-full', n === 32);
  };
  const endFinale = () => {
    clearTimeout(tFinale);
    finalePlaying = false;
    stage.classList.remove('lotus-finale');
    lotusFinaleEl.hidden = true;
    // Drop the finale motion immediately so the 箋匣 fab (below the lotus)
    // is not left under a mid-return scaled lotus that intercepts taps.
    lotusBtn.style.transition = 'none';
    lotusBtn.style.transform = '';
    lotusBtn.style.opacity = '';
    void lotusBtn.offsetWidth;
    lotusBtn.style.transition = '';
    if (playing) held();
  };
  const playFinale = ({ replay = false } = {}) => {
    if (!hasLotus || finalePlaying) return;
    if (!replay && lotusState.finale) return;
    if (!replay) { lotusState.finale = true; persistLotus(); }
    finalePlaying = true;
    try { peek(false); } catch (_) {}
    hideLotusTip();
    lotusFinaleEl.hidden = false;
    stage.classList.add('lotus-finale');
    const place = () => {
      const r = stage.getBoundingClientRect();
      const b = lotusBtn.getBoundingClientRect();
      const dx = (r.left + r.width / 2) - (b.left + b.width / 2);
      const dy = (r.top + r.height / 2) - (b.top + b.height / 2);
      const scale = Math.min(r.width, r.height) * 0.72 / Math.max(b.width, 56);
      lotusBtn.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
    };
    if (reduced()) {
      lotusBtn.style.transition = 'opacity .5s ease';
      lotusBtn.style.opacity = '0';
      place();
      requestAnimationFrame(() => { lotusBtn.style.opacity = '1'; });
      tFinale = setTimeout(() => {
        lotusBtn.style.opacity = '0';
        tFinale = setTimeout(() => endFinale(), 500);
      }, 2500);
    } else {
      lotusBtn.style.transition = 'transform 1.8s cubic-bezier(.22,.7,.25,1)';
      requestAnimationFrame(() => requestAnimationFrame(() => { if (finalePlaying) place(); }));
      tFinale = setTimeout(() => {
        lotusBtn.style.transform = 'none';
        tFinale = setTimeout(() => endFinale(), 1600);
      }, 4600);
    }
  };
  const hideLotusTip = () => { clearTimeout(tLotusTip); lotusTip.hidden = true; };
  const showLotusTip = () => {
    lotusTip.hidden = false;
    clearTimeout(tLotusTip);
    tLotusTip = setTimeout(() => { lotusTip.hidden = true; }, 2400);
  };
  const resetLotus = ({ confirm: ask = true } = {}) => {
    if (ask && !window.confirm(t('resetLotusConfirm'))) return false; // 重設蓮花進度？
    lotusState.done.clear();
    lotusState.finale = false;
    persistLotus();
    endFinale();
    hideLotusTip();
    paintLotus();
    try { document.dispatchEvent(new CustomEvent('rw:lotus-reset', { detail: { id: R.id } })); } catch (_) {}
    announce(t('lotusResetToast'));
    return true;
  };
  const notePin = (i, how) => {
    if (!hasLotus || i < 0) return;
    const pin = pinOfLastPage(i);
    if (!pin) return;
    const already = lotusState.done.has(pin);
    if (!already) {
      lotusState.done.add(pin);
      persistLotus();
      paintLotus({ bloomPin: pin });
      try {
        document.dispatchEvent(new CustomEvent('rw:lotus-pin', { detail: { id: R.id, pin, how, i, already: false } }));
      } catch (_) {}
    }
    if (lotusState.done.size === 32 && !lotusState.finale && how !== 'instant') playFinale({ replay: false });
  };
  if (hasLotus) {
    stage.classList.add('has-lotus');
    lotusBtn.hidden = false;
    lotusBtn.appendChild(buildLotusSvg());
    const resetBtn = btn('lotus-reset');
    if (resetBtn) resetBtn.hidden = false;
    paintLotus();
    lotusBtn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      if (lotusLongFired) { lotusLongFired = false; return; }
      if (finalePlaying) { endFinale(); return; }
      if (lotusState.done.size === 32) { playFinale({ replay: true }); return; }
      if (lotusTip.hidden) showLotusTip(); else hideLotusTip();
    });
    lotusBtn.addEventListener('pointerdown', e => {
      e.stopPropagation();
      lotusLongFired = false;
      clearTimeout(tLotusLong);
      tLotusLong = setTimeout(() => { lotusLongFired = true; resetLotus(); }, 700);
    });
    const clearLong = () => clearTimeout(tLotusLong);
    lotusBtn.addEventListener('pointerup', clearLong);
    lotusBtn.addEventListener('pointercancel', clearLong);
    lotusBtn.addEventListener('pointerleave', clearLong);
    lotusFinaleEl.addEventListener('click', e => { e.stopPropagation(); if (finalePlaying) endFinale(); });
  }

  // ---------- building a passage ----------
  function build(i) {
    const intro = i < 0, t = intro ? null : turns[i], k = intro ? 'i' : t[0];
    const el = document.createElement('div');
    el.className = `ink-pass k-${k}`; el.dataset.i = String(i); el.dataset.k = k;
    let n = 0, gapW = 0;
    // Calligraphy has no punctuation marks: 「」『』 and other marks are dropped; ，；： leave a small gap and 。！？ or a space a larger one; enumeration 、 is dropped with no gap and keeps the list as one phrase,
    // as spacing on the preceding character (padding-inline-end works in vertical and horizontal writing). Display only: RW_DIALOGUE and the reading text keep their punctuation.
    const raw = intro ? introLines.join('\n') : t[1];
    const leadEnd = (!intro && k !== 't' && k !== 'n') ? ((raw.match(LEAD_RE) || ['',''])[1].length) : 0;
    const chars = (s, base = 0) => {
      const toks = [];
      let i = base;
      for (const c of s) {
        if (ENUM.test(c)) { if (toks.length) toks[toks.length - 1].item = true; }
        else if (MINOR.test(c)) { if (toks.length) toks[toks.length - 1].g = Math.max(toks[toks.length - 1].g, 1); }
        else if (MAJOR.test(c)) { if (toks.length) toks[toks.length - 1].g = 2; }
        else if (DROP.test(c)) { if (OPEN.test(c) && toks.length) toks[toks.length - 1].g = Math.max(toks[toks.length - 1].g, 1); i += c.length; continue; }
        else toks.push({ c, g: 0, lead: i < leadEnd });
        i += c.length;
      }
      if (toks.length) toks[toks.length - 1].g = 0;
      return toks.map(t => { gapW += t.g === 2 ? 0.7 : t.g === 1 ? 0.3 : 0; return `<span class="ch${t.lead ? ' lead' : ''}${t.g ? ' g' + t.g : ''}${t.item ? ' item' : ''}"${t.item ? ' data-item="1"' : ''} style="--i:${n++}">${esc(t.c)}</span>`; }).join('');
    };
    let body, off = 0;
    const linesOf = s => s.split('\n').map(line => { const html = chars(line, off); off += line.length + 1; return html; });
    if (intro) body = `<span class="ln t1">${chars(introLines[0])}</span><br><span class="ln t2">${chars(introLines[1], introLines[0].length + 1)}</span>`;
    else if (k === 't') {
      const [a, b] = t[1].split('\n');
      body = `<span class="ln t1">${chars(a)}</span>` + (b ? `<br><span class="ln t2">${chars(b, a.length + 1)}</span>` : '');
    } else body = linesOf(t[1]).map(html => `<span class="ln">${html}</span>`).join('<br>');
    el.dataset.n = String(n); el.dataset.w = String(n + gapW);
    el.innerHTML = `<p class="ink-text" aria-hidden="true">${body}</p>`;
    if (k !== 'i' && k !== 't' && (raw.includes('\n'))) el.querySelector('.ink-text').classList.add('is-verse');
    return el;
  }
  // typography (rw-v20/v21): 3 size steps, phrase-aware balanced columns, no 1–2 glyph stubs at a column start or end,
  // equal-length parallel phrases kept whole (ideally one column each), title cards shrink to one column or split at a natural break,
  // optical weight for heavy glyphs. Safari measure/centre and per-glyph font-size from v19 are kept.
  const GAP = 0.6, MIN_PHRASE = 2, LADDER = [1, 0.86, 0.73], INK_MEAN = 0.135;
  const hasSpeakers = rawTurns.some(x => 'bsmajy'.includes(x[0]));
  // smart breaking: protected terms for this text + glyph bigram counts (a cheap word-cohesion signal from the text itself)
  const CFG = dlgConfig(R.id);
  const BIGRAM = (() => {
    const m = new Map(), L = new Map(), Rt = new Map();
    m.L = L; m.R = Rt;
    for (const [, text] of rawTurns) {
      let prev = '';
      for (const c of text) {
        const g = !(DROP.test(c) || ENUM.test(c) || MINOR.test(c) || MAJOR.test(c) || c === '\n');
        if (!g) { prev = ''; continue; }
        if (prev) { m.set(prev + c, (m.get(prev + c) || 0) + 1); L.set(prev, (L.get(prev) || 0) + 1); Rt.set(c, (Rt.get(c) || 0) + 1); }
        prev = c;
      }
    }
    return m;
  })();
  const inkScale = (() => {
    const memo = new Map(); let cx = null;
    return ch => {
      if (memo.has(ch)) return memo.get(ch);
      if (!document.fonts.check('64px "RW Brush"', ch)) {
        if (!inkScale.asked) { inkScale.asked = 1; document.fonts.load('64px "RW Brush"', ch).then(() => R.fitInk()); }
        return [1, 1];
      }
      if (!cx) {
        const cv = document.createElement('canvas'); cv.width = cv.height = 96;
        cx = cv.getContext('2d', { willReadFrequently: true });
        cx.font = '64px "RW Brush"'; cx.textBaseline = 'ideographic';
      }
      cx.clearRect(0, 0, 96, 96); cx.fillText(ch, 16, 80);
      const d = cx.getImageData(0, 0, 96, 96).data; let a = 0;
      for (let i = 3; i < d.length; i += 4) a += d[i];
      const r = a / 255 / 4096 / INK_MEAN;
      const f = 1.2 / r, w = r > 1.2 ? Math.max(0.86, Math.pow(f, 0.35)) : 1;
      const o = w < 1 ? Math.min(1, Math.max(0.8, f / (w * w))) : 1;
      memo.set(ch, [w, o]); return [w, o];
    };
  })();
  const scaleOf = tag => tag === 't1' ? 1.3 : tag === 't2' ? 0.46 : 1;
  function captureLines(t) {
    const lines = [[]], tags = [''];
    const tagOf = ln => ln.classList.contains('t1') ? 't1' : ln.classList.contains('t2') ? 't2' : '';
    const add = (nd, tag) => {
      nd.dataset.g0 = nd.classList.contains('g2') ? 2 : nd.classList.contains('g1') ? 1 : 0;
      if (tag) nd.dataset.tag = tag;
      lines.at(-1).push(nd);
      if (tag) tags[tags.length - 1] = tag;
    };
    const walk = (node, tag) => {
      for (const nd of [...node.childNodes]) {
        if (nd.nodeName === 'BR') { if (lines.at(-1).length) { lines.push([]); tags.push(''); } }
        else if (nd.classList && nd.classList.contains('ln')) walk(nd, tagOf(nd) || tag);
        else if (nd.classList && nd.classList.contains('ch')) add(nd, tag);
      }
    };
    walk(t, '');
    while (lines.length && !lines.at(-1).length) { lines.pop(); tags.pop(); }
    return { lines, tags };
  }
  function layoutInk(el, vert, t, k, AW, AH, maxS, probeOnly) {
    if (!el._inkLines) {
      const cap = captureLines(t);
      el._inkLines = cap.lines;
      el._inkTags = cap.tags;
    }
    const ls = k === 'n' && hasSpeakers ? 0.16 : k === 'n' ? 0.12 : 0.1, P = 1 + ls;
    const rawLines0 = el._inkLines.map(L => {
      let run = 0;
      return L.map((n, i) => {
        run++;
        let g = +n.dataset.g0;
        if (i === L.length - 1 || (g === 1 && run < MIN_PHRASE)) g = 0;
        if (g) run = 0;
        return { n, g, item: n.dataset.item === '1' };
      });
    });
    const tags0 = el._inkTags.slice();
    // a 1–2 glyph source line (e.g. the 真言 label) is folded into the next line so it is not a stub column
    const rawLines = [], tags = [];
    for (let i = 0; i < rawLines0.length; i++) {
      const L = rawLines0[i];
      if (L.length <= 2 && i < rawLines0.length - 1 && tags0[i] === tags0[i + 1] && (rawLines0[i + 1].length + L.length) > 2) {
        const last = L[L.length - 1];
        if (!last.g) last.g = 1;
        rawLines0[i + 1] = L.concat(rawLines0[i + 1]);
        continue;
      }
      rawLines.push(L); tags.push(tags0[i]);
    }
    const isTitle = k === 'i' || k === 't';
    // RW Brush's ink box is taller/wider than 1em (~1.25em); letter-spacing sits between those boxes.
    const ADV = 1.25;
    const emLen = n => n <= 0 ? 0 : n * ADV + Math.max(0, n - 1) * ls;
    const lenRange = (L, a, b) => {
      const n = b - a;
      if (n <= 0) return 0;
      let g = 0;
      for (let i = a; i < b - 1; i++) if (L[i].g) g++;
      return n * ADV + Math.max(0, n - 1) * ls + g * GAP;
    };
    const lenCol = col => lenRange(col, 0, col.length);
    const stageW = field.clientWidth;
    const base = vert ? Math.min(56, 4 * Math.round(stageW * 0.031)) : Math.min(44, 4 * Math.round(stageW * 0.024));
    const nk = k === 'n' && hasSpeakers ? 0.75 : 1;
    let steps = LADDER.map(f => 2 * Math.round(base * f * nk / 2));
    // Kelvin 2026-11-30: body text keeps the largest step; a phrase that cannot fit a column/row is broken at a sensible point
    // (smartSplit) instead of shrinking. Only a protected term that cannot fit by itself may shrink. Titles keep the ladder.
    const smart = !isTitle, top = steps[0];
    let termOverflow = false;
    el.dataset.s0 = String(top);
    const typoFloor = vert ? 22 : 18;
    const floor = maxS != null ? Math.min(typoFloor, maxS) : typoFloor;
    if (maxS != null) {
      steps = steps.map(s => Math.min(s, maxS)).filter((s, i, a) => s >= floor && a.indexOf(s) === i);
      if (!steps.length || steps[steps.length - 1] > maxS) steps.push(Math.max(floor, maxS));
      steps = [...new Set(steps.filter(s => s <= maxS && s >= floor))].sort((a, b) => b - a);
      if (!steps.length) steps = [Math.max(floor, maxS)];
    }
    let physCap = Infinity;
    const capOf = (S, tag) => {
      const sc = scaleOf(tag);
      return vert ? AH / (S * sc) : Math.min(AW / (S * sc), 16);
    };
    const pitchOf = S => S * (isTitle ? 2.1 : (vert ? 1.75 : 1.85));
    const maxColsOf = S => Math.max(1, Math.floor(((vert ? AW : AH) + 0.5) / pitchOf(S)));
    const unitsOf = L => {
      const u = []; let cur = [];
      for (let i = 0; i < L.length; i++) {
        cur.push(L[i]);
        if (L[i].g && i < L.length - 1) { u.push(cur); cur = []; }
      }
      if (cur.length) u.push(cur);
      const glued = [];
      for (const ph of u) {
        if (ph.length <= 2 && glued.length) glued[glued.length - 1] = glued[glued.length - 1].concat(ph);
        else glued.push(ph.slice());
      }
      if (glued.length > 1 && glued[0].length <= 2) {
        glued[1] = glued[0].concat(glued[1]);
        glued.shift();
      }
      return glued;
    };
    const unitLen = (units, a, b) => {
      let glyphs = 0, gaps = 0;
      for (let i = a; i < b; i++) {
        glyphs += units[i].length;
        if (i < b - 1) gaps++;
      }
      if (!glyphs) return 0;
      return glyphs * ADV + Math.max(0, glyphs - 1) * ls + gaps * GAP;
    };
    const naturalCuts = L => {
      const text = L.map(o => o.n.textContent).join('');
      const cuts = [];
      for (let i = 3; i <= text.length - 3; i++) {
        if (text[i - 1] === '分' && text[i] === '第') cuts.push(i);
        else if (text[i] === '第' && /[一二三四五六七八九十百千]/.test(text[i + 1] || '')) cuts.push(i);
      }
      return [...new Set(cuts)];
    };
    const evenSplit = (L, cap) => {
      const n = L.length;
      if (!n) return [L];
      if (lenRange(L, 0, n) <= cap + 1e-6) return [L];
      const prefer = naturalCuts(L);
      const out = [];
      let a = 0;
      while (a < n) {
        let best = -1, bc = 1e9;
        for (let b = a + 1; b <= n; b++) {
          if (lenRange(L, a, b) > cap + 1e-6) break;
          const left = n - b;
          if (b - a <= 2 && n > 2) continue; // don't start a 1–2 glyph stub column
          if (left && left < 3 && n > 2) continue; // don't leave a 1–2 glyph stub
          const d = Math.abs((b - a) - (n - a) / Math.max(1, Math.ceil(lenRange(L, a, n) / cap)));
          const nat = prefer.includes(b) ? -8 : (L[b - 1] && L[b - 1].item ? -6 : 0);
          if (d + nat <= bc) { bc = d + nat; best = b; }
        }
        if (best < 0) { // at least one glyph, even if slightly over (emergency)
          best = Math.min(n, a + Math.max(1, n - a >= 6 ? n - a - 3 : n - a));
          while (best > a + 1 && lenRange(L, a, best) > cap + 1e-6) best--;
          if (best === a) best = a + 1;
        }
        out.push(L.slice(a, best));
        a = best;
      }
      return out;
    };
    const packUnits = (units, cap, minC0, maxC0) => {
      const n = units.length;
      if (!n) return [[]];
      if (n === 1) return unitLen(units, 0, 1) <= cap + 1e-6 ? [units[0]] : null;
      const total = unitLen(units, 0, n);
      const minC = Math.max(minC0 || 1, Math.ceil(total / cap - 1e-9));
      const maxC = Math.max(minC, Math.min(n, maxC0 != null ? maxC0 : n));
      for (let c = minC; c <= maxC; c++) {
        const dp = Array.from({ length: n + 1 }, () => Array(c + 1).fill(null));
        dp[0][0] = { cost: 0, prev: 0 };
        for (let p = 1; p <= c; p++) {
          for (let j = p; j <= n; j++) {
            for (let i = p - 1; i < j; i++) {
              if (!dp[i][p - 1]) continue;
              const l = unitLen(units, i, j);
              if (l > cap + 1e-6) continue;
              let glyphs = 0; for (let u = i; u < j; u++) glyphs += units[u].length;
              if (glyphs <= 2 && !(i === 0 && j === n && n === 1)) continue; // never a 1–2 glyph stub column
              const cost = dp[i][p - 1].cost + Math.abs(l - total / c);
              if (!dp[j][p] || cost < dp[j][p].cost) dp[j][p] = { cost, prev: i };
            }
          }
        }
        if (!dp[n][c]) continue;
        const bounds = [];
        for (let p = c, j = n; p > 0; p--) { bounds.push([dp[j][p].prev, j]); j = dp[j][p].prev; }
        bounds.reverse();
        return bounds.map(([a, b]) => units.slice(a, b).flat());
      }
      return null;
    };
    const parallelMin = units => {
      let best = 0, run = 1;
      for (let i = 1; i <= units.length; i++) {
        if (i < units.length && units[i].length === units[i - 1].length && units[i].length >= 5) run++;
        else { if (run >= 3) best = Math.max(best, run); run = 1; }
      }
      return best;
    };
    const itemCutsOf = u => {
      const cuts = [];
      for (let i = 0; i < u.length - 1; i++) if (u[i].item) cuts.push(i + 1);
      return cuts;
    };
    const packItemCuts = (u, cap) => {
      const cuts = itemCutsOf(u);
      if (!cuts.length) return null;
      const em = n => n * ADV + Math.max(0, n - 1) * ls;
      const points = [0, ...cuts, u.length];
      const items = [];
      for (let i = 0; i < points.length - 1; i++) {
        const it = u.slice(points[i], points[i + 1]);
        if (em(it.length) > cap + 1e-6) return null; // a single item is itself longer than the column
        items.push(it);
      }
      const parts = [];
      let cur = [];
      const glen = arr => arr.reduce((n, it) => n + it.length, 0);
      const flush = () => { if (cur.length) { parts.push(cur); cur = []; } };
      for (const it of items) {
        if (!cur.length || em(glen(cur) + it.length) <= cap + 1e-6) cur.push(it);
        else { flush(); cur.push(it); }
      }
      flush();
      // no 1–2 glyph leftover: steal whole items from the previous part so both sides stay >= 3 when possible
      const steal = (from, to) => {
        while (from.length > 1 && glen(to) <= 2) {
          const give = from.pop();
          if (em(glen(from) + 0) > cap + 1e-6) { from.push(give); break; }
          if (glen(from) < 3 && glen(to) + give.length <= 2) { from.push(give); break; }
          to.unshift(give);
          if (glen(from) < 3 && from.length) {
            // put it back if we broke the donor into a stub and still have a stub
            if (glen(to) <= 2) { from.push(to.shift()); break; }
          }
        }
      };
      for (let i = parts.length - 1; i >= 0; i--) {
        if (glen(parts[i]) > 2) continue;
        if (i > 0) steal(parts[i - 1], parts[i]);
        if (glen(parts[i]) <= 2 && i + 1 < parts.length) {
          // merge forward (next part starts the combined run)
          const next = parts[i + 1];
          if (em(glen(parts[i]) + glen(next)) <= cap + 1e-6 || glen(parts[i]) <= 2) {
            parts[i + 1] = parts[i].concat(next);
            parts.splice(i, 1);
          }
        } else if (glen(parts[i]) <= 2 && i > 0) {
          parts[i - 1] = parts[i - 1].concat(parts[i]);
          parts.splice(i, 1);
        }
      }
      // never leave a 1–2 glyph part: attach it to a neighbour even if the combined run is slightly over cap
      for (let i = 0; i < parts.length; ) {
        if (glen(parts[i]) > 2 || parts.length === 1) { i++; continue; }
        if (i + 1 < parts.length) { parts[i] = parts[i].concat(parts[i + 1]); parts.splice(i + 1, 1); }
        else if (i > 0) { parts[i - 1] = parts[i - 1].concat(parts[i]); parts.splice(i, 1); }
        else i++;
      }
      // flatten item groups to glyph arrays; drop empty
      const flat = parts.filter(p => p.length).map(p => p.reduce((a, it) => a.concat(it), []));
      return flat.length ? flat : null;
    };
    const cutAtPhrases = (u, cap) => {
      const n = u.length, cuts = [];
      for (let i = 0; i < n - 1; i++) if (u[i].g) cuts.push(i + 1);
      if (!cuts.length) return null;
      const ends = [...cuts, n], target = n / Math.max(1, Math.ceil(lenRange(u, 0, n) / cap));
      const best = new Map([[0, { parts: 0, cost: 0, prev: -1 }]]);
      for (const a of [0, ...cuts]) {
        const from = best.get(a); if (!from) continue;
        for (const b of ends) {
          if (b <= a) continue;
          if (b - a < 3) continue; // never a 1–2 glyph piece
          if (lenRange(u, a, b) > cap + 1e-6) break;
          const cand = { parts: from.parts + 1, cost: from.cost + Math.abs((b - a) - target), prev: a };
          const cur = best.get(b);
          if (!cur || cand.parts < cur.parts || (cand.parts === cur.parts && cand.cost < cur.cost)) best.set(b, cand);
        }
      }
      if (!best.has(n)) return null;
      const out = [];
      for (let b = n; b > 0; ) { const a = best.get(b).prev; out.unshift(u.slice(a, b)); b = a; }
      return out;
    };
    const smartSplit = (u, cap, relax) => {
      const glyphs = u.map(o => o.n.textContent);
      const cost = cutCosts(glyphs, { phrase: u.map(o => !!o.g), item: u.map(o => !!o.item), terms: CFG.terms, bigram: BIGRAM });
      // emergency only (already at the smallest size and a protected term still cannot fit): allow a cut inside it, as late as possible
      // (prefer the edge of a shorter term inside it: 阿耨多羅｜三藐三菩提)
      if (relax) {
        const s = glyphs.join(''), edge = new Set();
        for (const t of CFG.terms) { let at = s.indexOf(t); while (at >= 0) { edge.add(at); edge.add(at + t.length); at = s.indexOf(t, at + 1); } }
        for (let p = 0; p < cost.length; p++) if (cost[p] === Infinity) cost[p] = edge.has(p) ? 15 : 30;
      }
      const pieces = smartPieces(u.length, cost, (a, b) => lenRange(u, a, b) <= cap + 1e-6);
      return pieces ? pieces.map(([a, b]) => u.slice(a, b)) : null;
    };
    const splitLongUnits = (units, cap, relax) => {
      const out = [];
      for (const u of units) {
        if ( (u.length * ADV + Math.max(0, u.length - 1) * ls) <= cap + 1e-6) { out.push(u); continue; }
        if (smart) {
          const sp = smartSplit(u, cap) || (relax && vert ? smartSplit(u, cap, true) : null);
          if (sp) { out.push(...sp); continue; }
          // horizontal: the 16em row cap is typographic; a phrase that cannot be cut (protected term) may run past it if the screen is wide enough
          if (!vert && emLen(u.length) <= physCap + 1e-6) { out.push(u); continue; }
          termOverflow = true; // a protected term (or a piece that cannot be ≥3 glyphs) does not fit: only now may the size shrink
          return null;
        }
        // rw-v26: a unit that is too long only because ≤2-glyph phrases were glued onto it (實無有法名為菩薩｜是故｜佛說)
        // is first cut at its own phrase boundaries, every piece ≥3 glyphs and fitting — never inside a phrase that fits
        const byPhrase = cutAtPhrases(u, cap);
        if (byPhrase) { out.push(...byPhrase); continue; }
        const byItem = packItemCuts(u, cap);
        if (byItem) { out.push(...byItem); continue; }
        const n = u.length, need = Math.max(2, Math.ceil(emLen(n) / cap - 1e-9));
        const prefer = naturalCuts(u);
        let a = 0, ok = true, parts = [];
        for (let j = 1; j < need && ok; j++) {
          const target = a + Math.round((n - a) / (need - j + 1));
          let best = -1, bc = 1e9;
          const lo = a + 3, hi = n - 3 * (need - j);
          for (let b = lo; b <= hi; b++) {
            if ((b - a) * ADV + Math.max(0, b - a - 1) * ls > cap + 1e-6) break;
            const d = Math.abs(b - target) + (prefer.includes(b) ? -8 : 0);
            if (d < bc) { bc = d; best = b; }
          }
          if (best < 0) ok = false;
          else { parts.push(u.slice(a, best)); a = best; }
        }
        if (ok && (n - a) >= 3 && ((n - a) * ADV + Math.max(0, n - a - 1) * ls) <= cap + 1e-6) { parts.push(u.slice(a)); out.push(...parts); }
        else {
          // equal glyph counts of at least 3 that each fit the cap
          a = 0;
          for (let j = need; j > 1; j--) {
            let take = Math.max(3, Math.round((n - a) / j));
            while (take > 3 && (take * ADV + Math.max(0, take - 1) * ls) > cap + 1e-6) take--;
            if ((take * ADV + Math.max(0, take - 1) * ls) > cap + 1e-6) return null;
            out.push(u.slice(a, a + take)); a += take;
          }
          if (n - a < 1 || ((n - a) * ADV + Math.max(0, n - a - 1) * ls) > cap + 1e-6) return null;
          out.push(u.slice(a));
        }
      }
      return out;
    };
    const breakLine = (L, cap, atFloor, tag, maxC) => {
      if (!L.length) return [L];
      const whole = lenRange(L, 0, L.length);
      const titleLike = isTitle || tag === 't1' || tag === 't2';
      if (whole <= cap + 1e-6) return [L];
      if (titleLike && !atFloor) return null;
      let units = unitsOf(L);
      if (smart && units.some(u => emLen(u.length) > cap + 1e-6)) {
        units = splitLongUnits(units, cap, atFloor);
        if (!units) return null;
        if (!vert) cap = Math.max(cap, ...units.map(u => emLen(u.length))); // an uncuttable phrase kept whole past the 16em cap
      } else if (units.some(u => emLen(u.length) > cap + 1e-6)) {
        // 16em is a hard horizontal row cap (shrinking the font does not raise it). A cap that comes from the
        // stage size grows when the type shrinks, so keep the phrase whole and try a smaller step first.
        const hardCap = vert ? 1e9 : 16;
        const canGrow = units.every(u => emLen(u.length) <= hardCap + 1e-6);
        if (canGrow && !atFloor) return null;
        units = splitLongUnits(units, cap);
      }
      if (!units) return atFloor ? evenSplit(L, cap) : null;
      const budget = maxC != null ? maxC : units.length;
      const want = parallelMin(units);
      // if every phrase (including a 3+ run of equal-length ones) fits a column of its own and the stage can hold them, prefer that
      if (want >= 3 && units.length <= budget && units.every(u =>  (u.length * ADV + Math.max(0, u.length - 1) * ls) <= cap + 1e-6)) {
        const isol = packUnits(units, cap, units.length, units.length);
        if (isol && isol.every(col => lenCol(col) <= cap + 1e-6)) return isol;
      }
      const packed = packUnits(units, cap, 1, budget);
      if (packed) return packed;
      return atFloor ? evenSplit(L, cap) : null;
    };
    const layout = (S, atFloor) => {
      const budget = maxColsOf(S);
      const out = [];
      let used = 0;
      for (let li = 0; li < rawLines.length; li++) {
        const remain = Math.max(1, budget - used - (rawLines.length - li - 1));
        physCap = vert ? capOf(S, tags[li]) : AW / (S * scaleOf(tags[li]));
        const cols = breakLine(rawLines[li], capOf(S, tags[li]), atFloor, tags[li], remain);
        if (!cols) return null;
        out.push(cols);
        used += cols.length;
        if (used > budget) return null;
      }
      return out;
    };
    const stageFits = (all, S) => {
      if (!all) return false;
      const nCols = all.reduce((m, x) => m + x.length, 0);
      return nCols * pitchOf(S) <= (vert ? AW : AH) + 0.5;
    };
    const isolateScore = all => {
      if (!all) return -1;
      let score = 0;
      for (const cols of all) {
        const lens = cols.map(c => c.length);
        for (let i = 0; i < lens.length; i++) if (lens[i] >= 5 && lens.filter(x => x === lens[i]).length >= 3) score++;
      }
      return score;
    };
    const stubby = all => {
      if (!all) return true;
      for (let li = 0; li < all.length; li++) {
        const whole = rawLines[li].length;
        for (const col of all[li]) if (col.length <= 2 && whole > 2) return true;
      }
      return false;
    };
    const okAt = (S, atFloor) => {
      const all = layout(S, atFloor);
      return all && !stubby(all) && stageFits(all, S);
    };
    if (probeOnly) {
      const S = steps[0];
      return okAt(S, false) ? S : 0;
    }
    // verse (偈) keeps one stanza per page with one line per phrase, so it may still shrink (rule 5); a protected term too long may shrink
    if (smart && maxS == null && !okAt(top, false)) el.dataset.shrink = rawLines.length > 1 ? 'verse' : termOverflow ? 'term' : 'fit';
    else if (maxS == null) delete el.dataset.shrink;
    const candidates = [];
    if (smart && maxS == null && okAt(top, false)) candidates.push(top);
    else for (const s of steps) if (okAt(s, false)) candidates.push(s);
    // also try sizes between the last ladder step and the typographic floor, still keeping phrases whole
    if (!candidates.length) {
      let s = steps[steps.length - 1] - 2;
      const lo = vert ? 18 : 16; // shrink below the typographic floor before mid-phrase splits
      while (s >= lo) {
        if (okAt(s, false)) candidates.push(s);
        s -= 2;
      }
    }
    let S, all;
    if (candidates.length) {
      candidates.sort((a, b) => isolateScore(layout(b, false)) - isolateScore(layout(a, false)) || b - a);
      S = candidates[0];
      all = layout(S, false);
    } else {
      // only now allow a mid-phrase split, and only as an emergency below the typographic floor
      const emergency = vert ? 18 : 16;
      S = Math.min(typoFloor, maxS != null ? maxS : typoFloor);
      while (S > emergency && !okAt(S, true)) S -= 2;
      if (!okAt(S, true)) S = Math.max(emergency, S);
      all = layout(S, true) || rawLines.map(L => [L]);
    }
    const maybeSplitParallels = (all0, S0) => {
      const budget = maxColsOf(S0);
      let used = 0;
      const all1 = all0.map((cols, li) => {
        const units = splitLongUnits(unitsOf(rawLines[li]), capOf(S0, tags[li]));
        const want = units ? parallelMin(units) : 0;
        if (!units || want < 3) { used += cols.length; return cols; }
        const cap = capOf(S0, tags[li]);
        const remain = Math.max(cols.length, budget - used - (all0.length - li - 1));
        const isol = packUnits(units, cap, Math.min(units.length, remain), remain);
        const chosen = isol && isol.length > cols.length && isol.length <= remain && isol.every(col => lenCol(col) <= cap + 1e-6) ? isol : cols;
        used += chosen.length;
        return chosen;
      });
      return stageFits(all1, S0) && !stubby(all1) && all1.reduce((m, x) => m + x.length, 0) <= budget ? all1 : all0;
    };
    all = maybeSplitParallels(all, S);
    t.replaceChildren();
    t.classList.add('rf');
    t.classList.toggle('is-title', isTitle);
    all.forEach((cols, li) => {
      const tag = tags[li];
      cols.forEach((col, ci) => {
        const wrap = document.createElement('span');
        wrap.className = 'ln' + (tag ? ' ' + tag : '');
        wrap.dataset.col = col.map(o => o.n.textContent).join('');
        col.forEach((o, i) => {
          const g = i === col.length - 1 ? 0 : o.g;
          o.n.classList.toggle('g1', g === 1);
          o.n.classList.toggle('g2', g === 2);
          const [w, op] = inkScale(o.n.textContent);
          o.n.classList.toggle('w', w < 1);
          if (w < 1) { o.n.style.setProperty('--w', w.toFixed(3)); o.n.style.setProperty('--o', op.toFixed(2)); }
          else { o.n.style.removeProperty('--w'); o.n.style.removeProperty('--o'); }
          wrap.appendChild(o.n);
        });
        t.appendChild(wrap);
        if (ci < cols.length - 1 || li < all.length - 1) t.appendChild(document.createElement('br'));
      });
    });
    t.style.letterSpacing = ls + 'em';
    t.style.maxHeight = '';
    t.style.maxWidth = '';
    t.style.fontSize = S + 'px';
    el.style.setProperty('--fs-ink', S + 'px');
    el.style.fontSize = S + 'px';
    el.dataset.fs = String(S);
    el.dataset.cols = String(all.reduce((m, x) => m + x.length, 0));
    return S;
  }
  function fit(el) {
    const vert = stage.dataset.vert === '1', t = $('.ink-text', el), k = el.dataset.k;
    const cs = getComputedStyle(field);
    const padL = parseFloat(cs.paddingLeft), padR = parseFloat(cs.paddingRight);
    const padT = parseFloat(cs.paddingTop), padB = parseFloat(cs.paddingBottom);
    const AW = field.clientWidth - padL - padR;
    const AH = field.clientHeight - padT - padB;
    const floor = vert ? 22 : 18;
    const contentBox = () => {
      const b = field.getBoundingClientRect();
      return { left: b.left + padL, right: b.right - padR, top: b.top + padT, bottom: b.bottom - padB };
    };
    const glyphBox = () => {
      const boxes = [...t.querySelectorAll('.ch')].map(n => n.getBoundingClientRect());
      return (boxes.length ? boxes : [t.getBoundingClientRect()]).reduce((a, b) => ({
        left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
        top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom)
      }));
    };
    const measure = () => {
      const prev = stage.style.overflow;
      stage.style.overflow = 'visible';
      void t.offsetWidth;
      const f = contentBox(), r = glyphBox();
      stage.style.overflow = prev;
      return r.left >= f.left - 0.5 && r.right <= f.right + 0.5 && r.top >= f.top - 0.5 && r.bottom <= f.bottom + 0.5;
    };
    const applySize = s => {
      t.style.transform = 'none';
      t.style.fontSize = s + 'px';
      el.style.setProperty('--fs-ink', s + 'px');
      el.style.fontSize = s + 'px';
      t.querySelectorAll('.ch').forEach(n => {
        const ln = n.closest('.ln');
        const scale = ln && ln.classList.contains('t1') ? 1.3 : ln && ln.classList.contains('t2') ? 0.46 : 1;
        n.style.setProperty('font-size', (s * scale) + 'px', 'important');
      });
      void t.offsetWidth;
    };
    const centre = () => {
      t.style.transform = 'none';
      void t.offsetWidth;
      const prev = stage.style.overflow;
      stage.style.overflow = 'visible';
      void t.offsetWidth;
      const f = contentBox(), r = glyphBox();
      stage.style.overflow = prev;
      const dx = ((f.left + f.right) - (r.left + r.right)) / 2;
      const dy = ((f.top + f.bottom) - (r.top + r.bottom)) / 2;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) t.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    };
    t.style.transform = 'none';
    let S = layoutInk(el, vert, t, k, AW, AH);
    applySize(S);
    centre();
    glyphBox(); // flush WebKit boxes before measuring
    let guard = 0;
    const emergency = vert ? 18 : 16;
    while (!measure() && S > emergency && guard++ < 30) {
      S = layoutInk(el, vert, t, k, AW, AH, Math.max(emergency, S - 2));
      applySize(S);
      centre();
      glyphBox();
    }
    if (guard > 0 && !el.dataset.shrink) el.dataset.shrink = 'measure';
    el.style.setProperty('--fs-ink', S + 'px');
    el.dataset.fs = String(S);
  }

  let pageVert = '', pageW = 0, pageH = 0;
  const pageKey = () => (stage.dataset.vert || '') + 'x' + field.clientWidth + 'x' + field.clientHeight;
  const needsPaginate = () => pageVert !== (stage.dataset.vert || '') || pageW !== field.clientWidth || pageH !== field.clientHeight;
  const fieldBox = () => {
    const cs = getComputedStyle(field);
    const padL = parseFloat(cs.paddingLeft), padR = parseFloat(cs.paddingRight);
    const padT = parseFloat(cs.paddingTop), padB = parseFloat(cs.paddingBottom);
    return { AW: field.clientWidth - padL - padR, AH: field.clientHeight - padT - padB, padL, padR, padT, padB };
  };
  const largestStep = (k, vert, stageW) => {
    const nk = k === 'n' && hasSpeakers ? 0.75 : 1;
    const base = vert ? Math.min(56, 4 * Math.round(stageW * 0.031)) : Math.min(44, 4 * Math.round(stageW * 0.024));
    return 2 * Math.round(base * nk / 2);
  };
  const makePass = (k, raw, i = 0) => {
    const intro = k === 'i';
    const el = document.createElement('div');
    el.className = `ink-pass k-${k}`; el.dataset.i = String(i); el.dataset.k = k;
    let n = 0, gapW = 0;
    const leadEnd = (!intro && k !== 't' && k !== 'n') ? ((raw.match(LEAD_RE) || ['', ''])[1].length) : 0;
    const chars = (s, base = 0) => {
      const toks = [];
      let i0 = base;
      for (const c of s) {
        if (ENUM.test(c)) { if (toks.length) toks[toks.length - 1].item = true; }
        else if (MINOR.test(c)) { if (toks.length) toks[toks.length - 1].g = Math.max(toks[toks.length - 1].g, 1); }
        else if (MAJOR.test(c)) { if (toks.length) toks[toks.length - 1].g = 2; }
        else if (DROP.test(c)) { if (OPEN.test(c) && toks.length) toks[toks.length - 1].g = Math.max(toks[toks.length - 1].g, 1); i0 += c.length; continue; }
        else toks.push({ c, g: 0, lead: i0 < leadEnd });
        i0 += c.length;
      }
      if (toks.length) toks[toks.length - 1].g = 0;
      return toks.map(o => { gapW += o.g === 2 ? 0.7 : o.g === 1 ? 0.3 : 0; return `<span class="ch${o.lead ? ' lead' : ''}${o.g ? ' g' + o.g : ''}${o.item ? ' item' : ''}"${o.item ? ' data-item="1"' : ''} style="--i:${n++}">${esc(o.c)}</span>`; }).join('');
    };
    let body, off = 0;
    const linesOf = s => s.split('\n').map(line => { const html = chars(line, off); off += line.length + 1; return html; });
    if (intro) body = `<span class="ln t1">${chars(introLines[0])}</span><br><span class="ln t2">${chars(introLines[1], introLines[0].length + 1)}</span>`;
    else if (k === 't') {
      const [a, b] = raw.split('\n');
      body = `<span class="ln t1">${chars(a)}</span>` + (b ? `<br><span class="ln t2">${chars(b, a.length + 1)}</span>` : '');
    } else body = linesOf(raw).map(html => `<span class="ln">${html}</span>`).join('<br>');
    el.dataset.n = String(n); el.dataset.w = String(n + gapW);
    el.innerHTML = `<p class="ink-text" aria-hidden="true">${body}</p>`;
    if (k !== 'i' && k !== 't' && raw.includes('\n')) el.querySelector('.ink-text').classList.add('is-verse');
    return el;
  };
  const fitsLargest = (k, text) => {
    if (!text || !field.clientWidth) return true;
    if (displayGlyphs(text) <= 8) return true;
    const vert = stage.dataset.vert === '1';
    const { AW, AH, padL, padR, padT, padB } = fieldBox();
    const el = makePass(k, text, -2);
    el.style.cssText = 'position:absolute;inset:0;visibility:hidden;pointer-events:none;';
    field.appendChild(el);
    const te = el.querySelector('.ink-text');
    const S0 = largestStep(k, vert, field.clientWidth);
    const laid = layoutInk(el, vert, te, k, AW, AH, S0, true);
    el.remove();
    return laid >= S0;
  };
  // A single phrase longer than a page at the largest step is cut into page-sized pieces at the same smart points
  // (、 items, then between terms — never inside a protected term, every piece ≥3 glyphs, pieces balanced).
  const splitForPages = (k, text) => {
    const pos = [], glyphs = [], phrase = [], item = [];
    [...text].forEach((c, j, arr) => {
      if (!(DROP.test(c) || ENUM.test(c) || MINOR.test(c) || MAJOR.test(c) || c === '\n')) { pos.push(arr.slice(0, j).join('').length); glyphs.push(c); phrase.push(false); item.push(false); }
      else if (glyphs.length) { if (ENUM.test(c)) item[item.length - 1] = true; else if (!DROP.test(c) || OPEN.test(c)) phrase[phrase.length - 1] = true; }
    });
    const n = glyphs.length, cost = cutCosts(glyphs, { phrase, item, terms: CFG.terms, bigram: BIGRAM });
    const out = [];
    let a = 0;
    while (a < n && !fitsLargest(k, text.slice(a ? pos[a] : 0))) {
      const cuts = [];
      for (let p = a + 3; p <= n - 3; p++) if (cost[p] !== Infinity) cuts.push(p);
      let lo = 0, hi = cuts.length - 1, best = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (fitsLargest(k, text.slice(a ? pos[a] : 0, pos[cuts[mid]]))) { best = mid; lo = mid + 1; } else hi = mid - 1; }
      if (best < 0) break; // even the shortest allowed piece does not fit: a protected term overflows, the page may shrink
      const maxG = cuts[best] - a, m = Math.ceil((n - a) / maxG), target = (n - a) / m;
      let pick = best, pc = Infinity;
      for (let j = 0; j <= best; j++) {
        const g = cuts[j] - a;
        if (g < maxG * 0.6) continue;
        const sc = cost[cuts[j]] + 0.4 * Math.abs(g - target);
        if (sc < pc) { pc = sc; pick = j; }
      }
      out.push(text.slice(a ? pos[a] : 0, pos[cuts[pick]]));
      a = cuts[pick];
    }
    out.push(text.slice(a ? pos[a] : 0));
    return out;
  };
  const pagesForTurn = (k, text) => {
    // titles stay one page; a 偈 stays one page per stanza (a stanza ends on 。！？), one line per phrase (it may still shrink)
    if (k === 't' || k === 'i') return [text];
    if (k !== 'n' && text.includes('\n')) {
      if (fitsLargest(k, text)) return [text];
      const stanzas = [];
      let cur = [];
      for (const line of text.split('\n')) { cur.push(line); if (/[。！？!?]\s*$/.test(line)) { stanzas.push(cur.join('\n')); cur = []; } }
      if (cur.length) stanzas.push(cur.join('\n'));
      return stanzas.length > 1 ? stanzas : [text];
    }
    if (fitsLargest(k, text)) return [text];
    // units: whole phrases; one that cannot fit a page on its own is pre-cut at smart points (soft[i]: unit i ends mid-phrase)
    const units = [], soft = [];
    for (const u of phraseUnits(text)) {
      const parts = fitsLargest(k, u) ? [u] : splitForPages(k, u);
      parts.forEach((x, j) => { units.push(x); soft.push(j < parts.length - 1); });
    }
    if (units.length <= 1) return [text];
    const join = (a, b) => units.slice(a, b).join('');
    const mark = (t, b) => { if (soft[b - 1]) SPLIT_PAGES.add(t); return t; };
    const pages = [];
    let i = 0;
    while (i < units.length) {
      if (fitsLargest(k, join(i, units.length))) { pages.push(join(i, units.length)); break; }
      if (!fitsLargest(k, units[i])) { pages.push(mark(units[i], i + 1)); i += 1; continue; } // a protected term too long for a page: may shrink
      let lo = i + 1, hi = units.length - 1, best = i + 1;
      while (lo <= hi) {
        const mid = (lo + hi + 1) >> 1;
        if (fitsLargest(k, join(i, mid))) { best = mid; lo = mid + 1; } else hi = mid - 1;
      }
      // no 1–2 glyph leftover page: back up so the remainder has at least 3 glyphs when possible
      const rest = displayGlyphs(join(best, units.length));
      if (rest > 0 && rest < 3 && best > i + 1 && displayGlyphs(join(i, best - 1)) >= 3) best -= 1;
      pages.push(mark(join(i, best), best));
      i = best;
    }
    return pages;
  };
  const SPLIT_PAGES = new Set(); // page texts that end inside a phrase because the phrase cannot fit one page
  const paginateToFit = want => {
    if (!field.clientWidth) return (want != null ? want : idx);
    const src = want != null ? want : idx;
    const keep = src >= 0 && turns[src] ? turns[src][1] : '';
    const next = [];
    for (const t0 of rawTurns) {
      for (const part of pagesForTurn(t0[0], t0[1])) next.push(SPLIT_PAGES.has(part) ? [t0[0], part, t0[2], 'split'] : [t0[0], part, t0[2]]);
    }
    turns = next;
    N = turns.length;
    figureMap = spkEl ? figuresForTurns(R.id, turns) : [];
    refreshLotusRanges();
    refreshFenRanges();
    buildScrubTicks();
    pageVert = stage.dataset.vert || '';
    pageW = field.clientWidth;
    pageH = field.clientHeight;
    if (keep) {
      const j = turns.findIndex(t => t[1] === keep || t[1].startsWith(keep) || keep.startsWith(t[1]));
      if (j >= 0) { idx = j; return j; }
    }
    idx = Math.max(-1, Math.min(src, N - 1));
    return idx;
  };

  R.fitInk = () => {
    if (R.mode !== 'dlg') return;
    if (needsPaginate()) {
      const j = paginateToFit();
      if (cur()) mount(j, 'instant');
    } else {
      const e = cur(); if (e) fit(e);
    }
  };

  // ---------- writing, holding, dissolving ----------
  // 寧靜 pages write at ≥150ms per glyph (layout unchanged).
  const stepMs = () => { const e = cur(); const s = SPEEDS[speedI].step * (e?.dataset.k === 'n' ? 0.7 : 1); return e?.dataset.quiet === '1' ? Math.max(s, QUIET_STEP_MS) : s; };
  const writeMs = el => (+el.dataset.n) * stepMs() + 900;
  // Reading pause after the ink has finished: ~1.2s + ~0.35s/glyph at 中; title/lead/intro shorter.
  const holdMs = () => {
    const k = idx < 0 ? 'i' : (cur()?.dataset.k || (turns[idx] && turns[idx][0]));
    const n = idx < 0 ? displayGlyphs(introLines.join('')) : displayGlyphs((turns[idx] || ['', ''])[1]);
    const short = k === 't' || k === 'n' || k === 'i';
    const ms = (short ? 700 : 1200) + n * (short ? 160 : 350);
    return Math.min(14000, Math.max(short ? 800 : 1400, ms)) / SPEEDS[speedI].k;
  };
  let wakeLock = null;
  const requestWake = () => {
    if (!navigator.wakeLock?.request) return;
    navigator.wakeLock.request('screen').then(l => {
      wakeLock = l;
      l.addEventListener?.('release', () => { if (wakeLock === l) wakeLock = null; });
    }).catch(() => {});
  };
  const releaseWake = () => { const l = wakeLock; wakeLock = null; try { l?.release(); } catch {} };
  function paintSpeakers() {
    if (!spkEl) return;
    if (!figureMap.length && turns.length) figureMap = figuresForTurns(R.id, turns);
    const k = idx < 0 ? 'i' : (turns[idx] && turns[idx][0]);
    const fig = idx < 0 ? FIG_NONE : (figureMap[idx] || FIG_NONE);
    // Title cards that open a 分 still show 佛 + the 分's first companion, all unlit,
    // so the opening draw-on has a composition and later pages only change who is lit.
    const titleOpen = k === 't' && isFenOpen(idx);
    const companion = (fig === FIG_ANANDA || (titleOpen && fenCompanion(idx) === FIG_ANANDA)) ? FIG_ANANDA
      : (fig === FIG_BUDDHA || fig === FIG_SUBHUTI || titleOpen) ? FIG_SUBHUTI
      : '';
    let comp = companion;
    let lit = titleOpen ? FIG_NONE : fig;
    const locked = comp ? lockedOf(idx) : '';
    if (locked) {
      // Locked 分 (1, 2, 14, 32): keep the opening's disciple; narration lights nobody.
      comp = locked;
      if (lit !== FIG_BUDDHA && lit !== locked) lit = FIG_NONE;
      if (lit === FIG_ANANDA) lit = FIG_NONE;
    }
    if (isQuietPage(idx) || litHold) lit = FIG_NONE;
    const mode = comp === FIG_ANANDA ? 'ananda' : comp ? 'dialogue' : 'none';
    spkEl.dataset.figure = lit;
    spkEl.dataset.mode = mode;
    stage.dataset.figure = lit;
    stage.dataset.spkMode = mode;
    for (const n of spkEl.querySelectorAll('.ink-fig')) {
      const shown = comp
        ? (n.dataset.fig === FIG_BUDDHA || n.dataset.fig === comp)
        : false;
      n.classList.toggle('is-in', shown);
      n.classList.toggle('is-on', shown && lit && n.dataset.fig === lit);
    }
  }
  const fenKey = i => { const f = fenOf(i); return f && turns[f.open] ? R.id + '|' + turns[f.open][1] : ''; };
  // rw-v30: has this figure (佛 / 須菩提 / 阿難 — each is its own pose) been shown yet in this session? The FIRST appearance of
  // each is line-drawn (when it appears on a 分 title); later appearances keep the crossfade / stay behaviour. A figure that settled
  // in without a draw (mid-分 landing, scrub) counts as seen — it cannot be drawn afterwards.
  const figKey = n => R.id + '|fig:' + n;
  const figSeen = n => FIG_PLAYED.has(figKey(n));
  const markFigsSeen = () => { if (spkEl) spkEl.querySelectorAll('.ink-fig.is-in').forEach(f => FIG_PLAYED.add(figKey(f.dataset.fig))); };
  const clearBound = () => { tBound.forEach(clearTimeout); tBound = []; };
  const stageHasFigs = () => !!(spkEl && spkEl.querySelector('.ink-fig.is-in') && !spkEl.classList.contains('is-clearing'));
  // Does landing on page i (with how) play its 分's opening? Only on the 分's title page, once per session,
  // and only for a reading move (write = next / autoplay) or a TOC / resume landing ('land'). Scrub / mid-分 never.
  const opensFen = (how, i) => !!spkEl && (how === 'write' || how === 'land') && isFenOpen(i) && !FIG_PLAYED.has(fenKey(i));
  // Snap (no transition) for one frame: jumps land directly in the settled state.
  const snapStage = () => {
    if (!spkEl || reduced()) return;
    spkEl.classList.add('is-snap');
    requestAnimationFrame(() => requestAnimationFrame(() => spkEl && spkEl.classList.remove('is-snap')));
  };
  function mount(i, how) {
    clearTimeout(tWrite); clearTimeout(tHold); clearTimeout(tOut); clearBound(); clearTimeout(tFig); clearTimeout(tLit);
    pendingNext = null; figDrawing = false; figHoldAt = 0; litHold = false;
    if (needsPaginate()) i = paginateToFit(i);
    const opening = opensFen(how, i);
    if (how === 'land') how = opening ? 'write' : 'fade';
    const play = opening && !reduced();
    const no = fenNo(i);
    const wasQuiet = !!(spkEl && spkEl.classList.contains('is-quiet'));
    const quiet = isQuietPage(i);
    field.textContent = '';
    idx = i;
    const el = build(i);
    if (quiet) el.dataset.quiet = '1';
    field.appendChild(el);
    fit(el);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!R.dead && R.mode === 'dlg' && cur() === el) { fit(el); placeIcon(); yieldFaces(); if (palmEl) syncPalmLayout(); } }));
    el.style.setProperty('--step', stepMs() + 'ms');
    if (how === 'write' && !reduced()) {
      el.classList.add('writing'); phase = 'writing';
    } else {
      el.classList.add('done', (how === 'instant' || how === 'scrub') ? 'instant' : 'fade'); phase = 'held';
    }
    if (spkEl) {
      if (how === 'instant' || how === 'scrub' || (how === 'fade' && !wasQuiet && quiet)) snapStage();
      spkEl.classList.toggle('is-quiet', quiet);
      stage.classList.toggle('is-quiet', quiet);
      spkEl.classList.toggle('is-lineonly', FEN_LINE_ONLY.includes(no));
      // Leaving a quiet page: wait 320ms, then light the speaker over the usual 680ms.
      if (wasQuiet && !quiet && how === 'write' && !reduced()) {
        litHold = true;
        tLit = setTimeout(() => { litHold = false; if (!R.dead) paintSpeakers(); }, QUIET_LIT_DELAY);
      }
    }
    // Figures: full redraw only at 分一／分二 (or onto an empty stage); 分十四／三十二 redraw the disciple; else nothing draws.
    // rw-v30: a disciple who has not been on stage yet this session is drawn on at his first 分 title even when 佛 stays
    // (alone → no 0.85s offset; together with 佛 ('all') the usual offset applies).
    const discNew = play && !!spkEl && isFenOpen(i) && !figSeen(fenCompanion(i));
    const figMode = !play ? '' : (fenOf(i).redrawBuddha || !stageHasFigs()) ? 'all' : (FEN_REDRAW_DISCIPLE.includes(no) || discNew) ? 'disciple' : '';
    const discDelay = discNew ? 0 : FIG_DRAW.disciple.delay;
    const hadFigs = stageHasFigs();
    paint(); paintSpeakers();
    const firstShown = spkEl ? [...spkEl.querySelectorAll('.ink-fig.is-in')].filter(f => !figSeen(f.dataset.fig)).length : 0;
    // Reduced motion: figures arriving at a 分 (or a figure showing for the first time) fade in slowly (1.2s) instead of drawing.
    if (spkEl && reduced() && (!hadFigs || firstShown) && spkEl.querySelector('.ink-fig.is-in')) {
      spkEl.classList.add('is-entering');
      tBound.push(setTimeout(() => spkEl && spkEl.classList.remove('is-entering'), 1400));
    }
    // The figure draw runs on its own fixed clock; the calligraphy keeps its writeMs.
    syncFigAnim(how, el, figMode, discDelay);
    markFigsSeen();
    const iconDraw = syncIcon(no, play, how);
    syncPalm(i, how);
    yieldFaces();
    if (opening) FIG_PLAYED.add(fenKey(i));
    if (play) {
      const ends = [figMode === 'all' ? FIG_DRAW_END : figMode === 'disciple' ? discDelay + FIG_DRAW.disciple.dur : 0,
        iconDraw ? FEN_ICONS[no].end : 0, FEN_LINE_ONLY.includes(no) ? 1550 : 0];
      const drawEnd = Math.max(...ends);
      figDrawing = drawEnd > 0;
      figHoldAt = performance.now() + Math.max(openMsOf(no), drawEnd + 400);
      if (figDrawing) tFig = setTimeout(endFigDraw, drawEnd + 40);
    }
    if (how === 'write' && !reduced()) tWrite = setTimeout(() => finishInk(), writeMs(el));
    else held();
    savePos();
    if (how !== 'scrub') notePin(i, how);
    try {
      document.dispatchEvent(new CustomEvent('rw:dlg-page', { detail: { id: R.id, i, how, playing, quiet } }));
    } catch (_) {}
    if (i >= 0) live.textContent = turns[i][1].replace(/\n/g, '');
    if (i >= 0 && !started) { started = true; stage.classList.remove('show-hint'); clearTimeout(tHint); }
  }
  // Calligraphy finished on its own clock (the figure draw, if any, keeps running).
  function finishInk() {
    clearTimeout(tWrite);
    const el = cur(); if (!el) return;
    el.classList.remove('writing'); el.classList.add('done'); phase = 'held'; held(); paint();
  }
  function endFigDraw() { clearTimeout(tFig); figDrawing = false; finishFigAnim(); }
  function completeFigs() { clearTimeout(tFig); figDrawing = false; figHoldAt = 0; finishFigAnim(); completeIcon(); }
  // A tap / key while the opening is still being drawn completes it; the next one turns the page.
  function finish() {
    completeFigs();
    if (phase === 'writing') finishInk();
  }

  // ---------- per-分 opening icon (hairline, under 佛, left) ----------
  const clearIconTimers = () => { tIcon.forEach(clearTimeout); tIcon = []; };
  function removeIcon() { clearIconTimers(); if (iconEl) iconEl.remove(); iconEl = null; iconFen = 0; removePalm(); }
  function buildIcon(no) {
    const spec = FEN_ICONS[no];
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ink-icon' + (spec.mode === 'filled-dot' ? ' is-dot' : '') + (spec.mode === 'field-line' ? ' is-line' : ''));
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    svg.setAttribute('viewBox', '0 0 72 72');
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', FEN_ICON_SPEC.color);
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    svg.dataset.fen = String(no);
    if (spec.defs) svg.innerHTML = `<defs>${spec.defs}</defs>`;
    for (const st of spec.strokes) {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', st.d);
      path.dataset.k = st.k; path.dataset.s = st.s; path.dataset.t = st.t; path.dataset.id = st.id;
      if (st.k === 'dash') { path.setAttribute('pathLength', '1'); path.setAttribute('stroke-dasharray', '1'); path.setAttribute('stroke-dashoffset', '0'); }
      if (st.fill) path.setAttribute('fill', st.fill);
      if (st['fill-opacity']) path.setAttribute('fill-opacity', st['fill-opacity']);
      if (st.stroke) path.setAttribute('stroke', st.stroke);
      svg.appendChild(path);
    }
    return svg;
  }
  // Position (storyboard 1.2): below 佛's lower edge on the left; 640×360 landscape hugs the disciple's left;
  // ≥860 wide: 佛 left + 24. 分29 sits under the seat. 分27 is a field line to the right edge of the text field.
  function placeIcon() {
    if (!iconEl || !spkEl) return;
    const spec = FEN_ICONS[iconFen]; if (!spec) return;
    const sr = spkEl.getBoundingClientRect();
    const W = sr.width, H = sr.height;
    if (!W || !H) return;
    const bud = spkEl.querySelector('.ink-fig[data-fig="buddha"]').getBoundingClientRect();
    const dis = (spkEl.querySelector('.ink-fig.is-in:not([data-fig="buddha"])') || spkEl.querySelector('.ink-fig[data-fig="subhuti"]')).getBoundingClientRect();
    const land = W > H && H <= 500;
    const size = land ? 48 : Math.round(Math.max(63, Math.min(96, W * 0.175)));
    let left, top;
    if (land) { left = dis.left - sr.left - size - 4; top = dis.bottom - sr.top - size; }
    else if (W >= 860) { left = Math.max(14, bud.left - sr.left + 24); top = bud.bottom - sr.top + 8; }
    else { left = 14; top = bud.bottom - sr.top + 8; }
    left += spec.x || 0;
    if (spec.mode === 'filled-dot') {
      // 分29: the dot sits right under 佛's seat (the seat centre is ~44% across the figure box).
      left = bud.left - sr.left + bud.width * 0.44 - size / 2;
      top = bud.bottom - sr.top - size * 0.5;
    }
    top = Math.max(0, Math.min(top, H - size - 64));
    left = Math.max(land ? 4 : 13, left);
    const scale = size / 72;
    iconEl.style.left = left + 'px';
    iconEl.style.top = top + 'px';
    if (spec.mode === 'field-line') {
      // Length is fixed once per 分 opening (and per viewport): the line is still once drawn. It runs to the right edge
      // of the text field, but stops 10px short of the first calligraphy it would cross (text never sits on it).
      const vw = `${W}x${H}`;
      if (iconEl.dataset.vw === vw && iconEl.dataset.len) { yieldIcon(); return; }
      const fr = field.getBoundingClientRect(), cs = getComputedStyle(field);
      let right = fr.right - sr.left - (parseFloat(cs.paddingRight) || 0);
      const yMid = sr.top + top + size / 2;
      for (const g of (cur() ? cur().querySelectorAll('.ch') : [])) {
        const r = g.getBoundingClientRect();
        if (r.width && r.top - 6 < yMid && r.bottom + 6 > yMid && r.right > sr.left + left) right = Math.min(right, r.left - sr.left - 10);
      }
      const len = Math.max(size, right - left);
      iconEl.dataset.vw = vw; iconEl.dataset.len = String(len);
      iconEl.style.width = len + 'px'; iconEl.style.height = size + 'px';
      iconEl.setAttribute('viewBox', `0 0 ${len} ${size}`);
      const y = size / 2, path = iconEl.querySelector('path');
      // near-horizontal, amplitude ≤ 2px (the 72-box fragment M6 36 C28 34.5, 50 37.5, 72 36, stretched)
      path.setAttribute('d', `M0 ${y} C${len * 0.3} ${y - 1.5}, ${len * 0.69} ${y + 1.5}, ${len} ${y}`);
      iconEl.setAttribute('stroke-width', String(FEN_ICON_SPEC.strokeWidthUser));
    } else {
      iconEl.style.width = size + 'px'; iconEl.style.height = size + 'px';
      iconEl.setAttribute('stroke-width', String(Math.max(FEN_ICON_SPEC.strokeWidthUser, FEN_ICON_SPEC.minPx / scale)));
    }
    iconEl.dataset.size = String(size);
    yieldIcon();
  }
  // Calligraphy never sits on a disciple's face: on a page whose glyphs cross the head, the disciple steps back to
  // a faint .10 for that page (the text stays where the layout puts it; no size or padding change).
  const FACE_BOX = { l: 0.30, r: 0.66, t: 0.0, b: 0.24 };
  function yieldFaces() {
    if (!spkEl) return;
    const el = cur();
    const gl = el ? [...el.querySelectorAll('.ch')].map(g => g.getBoundingClientRect()).filter(r => r.width) : [];
    spkEl.querySelectorAll('.ink-fig:not([data-fig="buddha"])').forEach(f => {
      let hit = false;
      if (f.classList.contains('is-in') && gl.length) {
        const r = f.getBoundingClientRect();
        const L = r.left + r.width * FACE_BOX.l, Rr = r.left + r.width * FACE_BOX.r, T = r.top + r.height * FACE_BOX.t, B = r.top + r.height * FACE_BOX.b;
        hit = gl.some(g => g.right > L && g.left < Rr && g.bottom > T && g.top < B);
      }
      f.classList.toggle('is-face-yield', hit);
    });
  }
  // An icon never sits under calligraphy: if this page's glyphs cross the icon box, it steps back (opacity 0) for the page.
  function yieldIcon() {
    if (!iconEl) return;
    const r0 = iconEl.getBoundingClientRect();
    // 分27's field line only occupies a thin band through the middle of its box
    const ir = iconEl.classList.contains('is-line') ? { left: r0.left, right: r0.right, top: r0.top + r0.height / 2 - 4, bottom: r0.top + r0.height / 2 + 4, width: r0.width } : r0;
    const pad = 2;
    let hit = false;
    const el = cur();
    if (el && ir.width) {
      for (const g of el.querySelectorAll('.ch')) {
        const r = g.getBoundingClientRect();
        if (!r.width) continue;
        if (r.right > ir.left - pad && r.left < ir.right + pad && r.bottom > ir.top - pad && r.top < ir.bottom + pad) { hit = true; break; }
      }
    }
    iconEl.classList.toggle('is-yield', hit);
  }
  // draw: play the opening stroke order on the manifest clock; else show the settled icon (0.22; 分29 dot .45 / halo 0).
  function syncIcon(no, draw, how) {
    if (!spkEl) return false;
    const spec = FEN_ICONS[no];
    if (!spec || !spkEl.querySelector('.ink-fig.is-in')) { if (iconEl) removeIcon(); return false; }
    if (iconEl && (iconFen !== no || iconEl.classList.contains('is-leaving'))) removeIcon();
    const fresh = !iconEl;
    if (fresh) { iconEl = buildIcon(no); iconFen = no; if (draw) iconEl.classList.add('is-drawing'); spkEl.appendChild(iconEl); }
    placeIcon();
    if (draw) { armIcon(spec); return true; }
    // a jump (TOC / scrub / back / instant) lands in the settled state, even mid-opening; reading on lets the 0.30 → 0.22 fade finish
    if (fresh || (how !== 'write' && iconEl.classList.contains('is-drawing'))) settleIcon(true);
    return false;
  }
  function armIcon(spec) {
    clearIconTimers();
    const svg = iconEl;
    svg.classList.remove('is-yield-skip');
    svg.classList.add('is-drawing');
    const t0 = spec.start || 300;
    for (const path of svg.querySelectorAll('path')) {
      path.getAnimations().forEach(a => a.cancel());
      const s = +path.dataset.s, d = Math.max(1, +path.dataset.t);
      if (path.dataset.k === 'dash') {
        path.style.opacity = '0';
        path.style.strokeDashoffset = '1';
        path.animate([{ strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: 0, opacity: 1 }],
          { delay: t0 + s, duration: d, easing: ICON_EASE, fill: 'forwards' });
      } else if (path.dataset.id === 'dot') {
        path.style.fillOpacity = '0';
        path.animate([{ fillOpacity: 0 }, { fillOpacity: 0.55, offset: 0.7 }, { fillOpacity: 0.45 }],
          { delay: t0 + s, duration: d, easing: ICON_EASE, fill: 'forwards' });
      } else {
        path.style.opacity = '0';
        path.animate([{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }],
          { delay: t0 + s, duration: d, easing: 'cubic-bezier(0.4,0,0.2,1)', fill: 'forwards' });
      }
    }
    // 0.6s after the last stroke, fade 0.30 → 0.22 over 600ms (may run into the first body page).
    tIcon.push(setTimeout(() => { if (iconEl === svg) svg.classList.remove('is-drawing'); }, t0 + spec.draw + FEN_ICON_SPEC.restDelayMs));
  }
  function settleIcon(snap) {
    if (!iconEl) return;
    clearIconTimers();
    for (const path of iconEl.querySelectorAll('path')) {
      path.getAnimations().forEach(a => a.cancel());
      path.style.opacity = path.dataset.k === 'dash' || path.dataset.id === 'dot' ? '' : '0';
      path.style.strokeDashoffset = '';
      path.style.fillOpacity = path.dataset.id === 'dot' ? '0.45' : '';
    }
    if (snap) { iconEl.classList.add('is-snap'); const s = iconEl; requestAnimationFrame(() => requestAnimationFrame(() => s.classList.remove('is-snap'))); }
    iconEl.classList.remove('is-drawing');
  }
  // Tap during the opening: strokes jump to their end; the 0.30 → 0.22 settle follows 0.6s later.
  function completeIcon() {
    if (!iconEl || !iconEl.classList.contains('is-drawing')) return;
    const svg = iconEl;
    clearIconTimers();
    for (const path of svg.querySelectorAll('path')) path.getAnimations().forEach(a => { try { a.finish(); } catch (_) {} });
    tIcon.push(setTimeout(() => { if (iconEl === svg) svg.classList.remove('is-drawing'); }, FEN_ICON_SPEC.restDelayMs));
  }

  // ---------- rw-v31: icon in relief above 佛's left hand → card (分六 prototype) ----------
  const palmKeyOf = no => R.id + '|palm|' + no;
  const clearPalmTimers = () => { tPalm.forEach(clearTimeout); tPalm = []; };
  function removePalm() { clearPalmTimers(); if (palmEl) palmEl.remove(); palmEl = null; palmFen = 0; if (iconEl) iconEl.classList.remove('is-palm'); }
  // The key page: the page of this 分 that holds the end of the key sentence (the 寧靜 page that completes it).
  function palmKeyPage(no) {
    const key = PALM_FENS[no]; if (!key) return -1;
    const f = turns.map((_, i) => i).filter(i => fenNo(i) === no);
    let joined = '', hit = -1;
    for (const i of f) { joined += hanOnly(turns[i][1]); if (hit < 0 && joined.includes(key)) hit = i; }
    return hit;
  }
  const palmSize = () => {
    const sr = spkEl.getBoundingClientRect();
    if (sr.width > sr.height && sr.height <= 500) return 48;
    return Math.round(Math.max(63, Math.min(96, sr.width * 0.175)));
  };
  function buildPalm(no, key) {
    const spec = FEN_ICONS[no], NS = 'http://www.w3.org/2000/svg';
    const root = document.createElement('div');
    root.className = 'ink-palm'; root.setAttribute('aria-hidden', 'true'); root.dataset.fen = String(no);
    const sway = spec.mode !== 'filled-dot'; // 分29's dot: relief only, no sway
    root.innerHTML = `<div class="palm-relief"><div class="palm-pitch${sway ? ' is-sway' : ''}"><div class="palm-yaw${sway ? ' is-sway' : ''}"></div></div></div><div class="palm-card"><p class="palm-card-text"></p></div>`;
    const yaw = root.querySelector('.palm-yaw');
    const layers = [...PALM_RELIEF.back.map((o, k) => ({ o, z: -(PALM_RELIEF.back.length - k) })), { o: PALM_RELIEF.front, z: 0, front: true }];
    for (const L of layers) {
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'palm-l' + (L.front ? ' is-front' : ''));
      svg.setAttribute('viewBox', '0 0 72 72'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', FEN_ICON_SPEC.color);
      svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
      svg.style.setProperty('--z', String(L.z)); svg.style.opacity = String(L.o);
      if (spec.defs) svg.innerHTML = `<defs>${spec.defs}</defs>`;
      for (const st of spec.strokes) {
        if (st.k !== 'dash' && st.id !== 'dot') continue; // ghost strokes (opening only) are not part of the settled icon
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', st.d);
        if (st.fill) path.setAttribute('fill', st.fill);
        if (st['fill-opacity']) path.setAttribute('fill-opacity', st['fill-opacity']);
        if (st.stroke) path.setAttribute('stroke', st.stroke);
        svg.appendChild(path);
      }
      yaw.appendChild(svg);
    }
    // the card: the key sentence, vertical, upright, no punctuation; a long sentence goes in 2 columns (right column first)
    const g = [...hanOnly(key)], half = g.length > 5 ? Math.ceil(g.length / 2) : g.length;
    const cols = half < g.length ? [g.slice(0, half).join(''), g.slice(half).join('')] : [g.join('')];
    root.querySelector('.palm-card-text').innerHTML = cols.map(c => `<span class="palm-col">${c}</span>`).join('');
    root.style.setProperty('--sway-yaw', PALM_SWAY.yawDeg + 'deg');
    root.style.setProperty('--sway-pitch', PALM_SWAY.pitchDeg + 'deg');
    root.style.setProperty('--sway-period', PALM_SWAY.periodMs + 'ms');
    root.style.setProperty('--full-period', PALM_SWAY.fullPeriodMs + 'ms');
    root.dataset.yaw = palmYawMode();
    root.style.setProperty('--palm-persp', PALM_RELIEF.perspective + 'px');
    return root;
  }
  // Boxes in viewport px: icon box (centred on the palm, bottom 10px above the thumb tip) and the card box (same bottom).
  function palmBoxes() {
    const bud = spkEl.querySelector('.ink-fig[data-fig="buddha"]').getBoundingClientRect();
    const S = palmSize();
    const cx = bud.left + bud.width * PALM_ANCHOR.x, bottom = bud.top + bud.height * PALM_ANCHOR.thumbY - PALM_ANCHOR.gapPx;
    const cw = Math.round(S * PALM_CARD.w), ch = Math.round(S * PALM_CARD.h);
    return { S, cw, ch, icon: { left: cx - S / 2, right: cx + S / 2, top: bottom - S, bottom }, card: { left: cx - cw / 2, right: cx + cw / 2, top: bottom - ch, bottom } };
  }
  function syncPalmLayout() { placePalm(); }
  function placePalm() {
    if (!palmEl || !spkEl) return;
    const sr = spkEl.getBoundingClientRect(), b = palmBoxes();
    palmEl.style.left = (b.icon.left - sr.left) + 'px'; palmEl.style.top = (b.icon.top - sr.top) + 'px';
    palmEl.style.setProperty('--icon', b.S + 'px');
    palmEl.style.setProperty('--dz', PALM_RELIEF.dz(b.S) + 'px');
    palmEl.style.setProperty('--card-w', b.cw + 'px'); palmEl.style.setProperty('--card-h', b.ch + 'px');
    palmEl.style.setProperty('--card-fs', Math.round(b.S * PALM_CARD.font) + 'px');
    palmEl.querySelectorAll('.palm-l').forEach(svg => svg.setAttribute('stroke-width', String(Math.max(FEN_ICON_SPEC.strokeWidthUser, FEN_ICON_SPEC.minPx / (b.S / 72)))));
  }
  // Does a box cross calligraphy (glyph rects), the 佛 face, the lotus, the 箋匣 button or a disciple's seat?
  const boxHit = (a, r, pad = 2) => r.width && r.right > a.left - pad && r.left < a.right + pad && r.bottom > a.top - pad && r.top < a.bottom + pad;
  function palmBlocked(box, glyphs) {
    if (glyphs.some(r => boxHit(box, r))) return 'text';
    const bud = spkEl.querySelector('.ink-fig[data-fig="buddha"]').getBoundingClientRect();
    const face = { left: bud.left + bud.width * 0.30, right: bud.left + bud.width * 0.62, top: bud.top, bottom: bud.top + bud.height * 0.27, width: 1 };
    if (boxHit(box, face, 0)) return 'face';
    for (const sel of ['.ink-lotus', '.jian-fab']) { const e = stage.querySelector(sel); if (e && !e.hidden && boxHit(box, e.getBoundingClientRect(), 4)) return sel; }
    const dis = spkEl.querySelector('.ink-fig.is-in:not([data-fig="buddha"])');
    if (dis) { const r = dis.getBoundingClientRect(); if (boxHit(box, { left: r.left, right: r.right, top: r.top + r.height * 0.55, bottom: r.bottom, width: 1 }, 0)) return 'seat'; }
    return '';
  }
  const glyphRects = el => el ? [...el.querySelectorAll('.ch')].map(g => g.getBoundingClientRect()).filter(r => r.width) : [];
  // Lay page i out off-screen (same field box, hidden) to learn where its glyphs will sit, before it mounts.
  function glyphRectsOf(i) {
    try {
      const probe = field.cloneNode(false);
      probe.removeAttribute('id'); probe.setAttribute('aria-hidden', 'true');
      probe.style.visibility = 'hidden'; probe.style.pointerEvents = 'none';
      field.parentNode.insertBefore(probe, field.nextSibling);
      const el = build(i); el.classList.add('done', 'instant'); probe.appendChild(el);
      let rects = [];
      try { fit(el); rects = glyphRects(el); } finally { probe.remove(); }
      return rects;
    } catch (_) { return null; }
  }
  // state: 'off' (normal icon bottom-left at .22) | 'icon' (relief icon on the palm, swaying) | 'card' (card sits on the palm)
  function setPalmState(st) {
    if (!palmEl) return;
    palmEl.dataset.state = st;
    if (iconEl) iconEl.classList.toggle('is-palm', st !== 'off');
  }
  function freezeSway() {
    for (const n of palmEl.querySelectorAll('.palm-pitch, .palm-yaw')) {
      const m = getComputedStyle(n).transform;
      n.style.transform = m === 'none' ? '' : m;
      n.classList.remove('is-sway');
    }
  }
  function startUnfold() {
    if (!palmEl) return;
    PALM_PLAYED.add(palmKeyOf(palmFen));
    clearPalmTimers();
    const p = palmEl;
    p.dataset.unfolding = '1';
    if (p.dataset.state === 'off') { p.classList.add('is-snap-in'); }
    setPalmState('icon');
    freezeSway();
    void p.offsetWidth;
    p.classList.add('is-settle'); // 0–400ms: sway → 0°
    for (const n of p.querySelectorAll('.palm-pitch, .palm-yaw')) n.style.transform = 'none';
    tPalm.push(setTimeout(() => { if (palmEl === p) { p.classList.add('is-unfold'); setPalmState('card'); } }, PALM_CARD.settleMs));
    tPalm.push(setTimeout(() => { if (palmEl === p) { p.dataset.unfolding = ''; p.classList.remove('is-snap-in'); } }, PALM_CARD.settleMs + PALM_CARD.unfoldMs + 40));
  }
  function showCardStatic(fade) {
    if (!palmEl) return;
    clearPalmTimers();
    const p = palmEl;
    p.dataset.unfolding = '';
    p.classList.remove('is-settle', 'is-snap-in');
    freezeSway();
    for (const n of p.querySelectorAll('.palm-pitch, .palm-yaw')) n.style.transform = 'none';
    p.classList.add(fade ? 'is-card-fade' : 'is-card-snap', 'is-unfold');
    setPalmState('card');
    void p.offsetWidth;
    p.classList.add('is-card-shown');
  }
  function resetCard() {
    if (!palmEl) return;
    clearPalmTimers();
    palmEl.dataset.unfolding = '';
    palmEl.classList.remove('is-settle', 'is-unfold', 'is-card-fade', 'is-card-snap', 'is-card-shown', 'is-snap-in');
    for (const n of palmEl.querySelectorAll('.palm-pitch, .palm-yaw')) { n.style.transform = ''; n.classList.toggle('is-sway', FEN_ICONS[palmFen]?.mode !== 'filled-dot'); }
  }
  // Called from mount: the stage state for page i.
  function syncPalm(i, how) {
    const no = i >= 0 ? fenNo(i) : 0, key = PALM_FENS[no];
    if (!key || !spkEl || !FEN_ICONS[no] || !iconEl || !spkEl.querySelector('.ink-fig[data-fig="buddha"].is-in') || turns[i][0] === 't') { removePalm(); return; }
    if (!palmEl || palmFen !== no) { removePalm(); palmEl = buildPalm(no, key); palmFen = no; spkEl.appendChild(palmEl); }
    placePalm();
    const b = palmBoxes(), gl = glyphRects(cur());
    if (i === palmKeyPage(no)) {
      const why = palmBlocked(b.card, gl) || palmBlocked(b.icon, gl);
      palmEl.dataset.blocked = why;
      if (why) { resetCard(); setPalmState('off'); return; }
      if (palmEl.dataset.unfolding === '1') return; // the unfold started in the dissolve; let it finish
      if (palmEl.classList.contains('is-card-shown') || palmEl.dataset.state === 'card') return;
      if (how === 'write' && !reduced() && !PALM_PLAYED.has(palmKeyOf(no))) { startUnfold(); return; }
      showCardStatic(reduced());
      return;
    }
    resetCard();
    const why = palmBlocked(b.icon, gl);
    palmEl.dataset.blocked = why;
    setPalmState(why ? 'off' : 'icon');
  }
  // Called from dissolveThen: leaving page idx for nextI. The unfold plays inside the dissolve that enters the key sentence.
  function palmOnLeave(nextI) {
    if (!palmEl || nextI == null || reduced()) return;
    if (fenNo(nextI) !== palmFen || nextI !== palmKeyPage(palmFen) || PALM_PLAYED.has(palmKeyOf(palmFen))) {
      if (fenNo(nextI) !== palmFen && palmEl) palmEl.classList.add('is-leaving');
      return;
    }
    const gl = glyphRectsOf(nextI); if (!gl) return;
    const b = palmBoxes();
    const why = palmBlocked(b.card, gl) || palmBlocked(b.icon, gl);
    palmEl.dataset.blocked = why;
    if (why) return;
    startUnfold();
  }

  // Strokes are scheduled on the fixed figure clock (see FIG_DRAW), eased as one figure.
  // ms=0 parks every figure (finished, nothing running).
  function armFigStrokes(root, draw, disDelay) {
    const figs = draw ? root.querySelectorAll('.ink-fig.is-in:not(.is-kept)') : root.querySelectorAll('.ink-fig');

    figs.forEach(fig => {
      const paths = [...fig.querySelectorAll('.fig-draw')];
      if (!draw) {
        paths.forEach(path => {
          path.getAnimations().forEach(a => a.cancel());
          path.style.strokeDasharray = 'none';
          path.style.strokeDashoffset = '0';
        });
        return;
      }
      const cfg0 = fig.dataset.fig === 'buddha' ? FIG_DRAW.buddha : FIG_DRAW.disciple;
      const cfg = (fig.dataset.fig !== 'buddha' && disDelay != null) ? { ...cfg0, delay: disDelay } : cfg0;
      const lens = paths.map(p => (p.__len ??= p.getTotalLength())); // cached: getTotalLength on every stroke costs a long frame at 4× throttle
      const total = lens.reduce((a, b) => a + b, 0) || 1;
      let acc = 0;
      paths.forEach((path, i) => {
        const len = lens[i];
        path.getAnimations().forEach(a => a.cancel());
        path.style.strokeDasharray = String(len);
        path.style.strokeDashoffset = String(len);
        if (len > 0) {
          const t0 = figEaseInv(acc / total), t1 = figEaseInv((acc + len) / total);
          path.animate(
            [{ strokeDashoffset: String(len) }, { strokeDashoffset: '0' }],
            { duration: Math.max(1, (t1 - t0) * cfg.dur), delay: cfg.delay + t0 * cfg.dur, easing: 'linear', fill: 'forwards' }
          );
        } else {
          path.style.strokeDashoffset = '0';
        }
        acc += len;
      });
    });
  }
  // (kept for tests / tools) would landing here with `how` redraw figures?
  function shouldDrawFigs(how, i) {
    if (!opensFen(how === 'land' ? 'land' : how, i) || reduced()) return false;
    return !!fenOf(i).redrawBuddha || !stageHasFigs() || FEN_REDRAW_DISCIPLE.includes(fenNo(i)) || !figSeen(fenCompanion(i));
  }
  function finishFigAnim() {
    if (!spkEl) return;
    if (!spkEl.classList.contains('is-writing')) return;
    armFigStrokes(spkEl, false);
    spkEl.classList.remove('is-writing', 'is-clearing');
    spkEl.querySelectorAll('.ink-fig.is-kept').forEach(f => f.classList.remove('is-kept'));
    spkEl.classList.add('is-drawn');
    spkEl.dataset.inked = '1';
  }
  // figMode: 'all' (佛 + disciple draw), 'disciple' (佛 stays, is-kept; the disciple redraws), '' (nothing draws).
  function syncFigAnim(how, el, figMode, discDelay) {
    if (!spkEl) return;
    const draw = !!figMode && el && el.classList.contains('writing');
    spkEl.classList.remove('is-dim');
    spkEl.querySelectorAll('.ink-fig.is-out').forEach(f => f.classList.remove('is-out'));
    if (!draw) {
      // Later pages of the same 分, instant / scrub, or reduced motion: already drawn, no restart.
      // If a 分-opening draw was interrupted (jump / scrub), finish strokes in place — do not leave them running.
      const stray = [...spkEl.querySelectorAll('.fig-draw')].some(path =>
        path.getAnimations().some(a => a.playState === 'running'));
      spkEl.classList.remove('is-writing', 'is-clearing');
      spkEl.querySelectorAll('.ink-fig.is-kept').forEach(f => f.classList.remove('is-kept'));
      spkEl.classList.add('is-drawn');
      if (spkEl.dataset.inked !== '1' || stray) {
        armFigStrokes(spkEl, false);
        spkEl.dataset.inked = '1';
      }
      return;
    }
    // Opening of a 分: reset to blank ink (is-clearing may already have faded the layer out
    // during the previous page's dissolve), then draw on the fixed figure clock.
    spkEl.querySelectorAll('.ink-fig').forEach(f => f.classList.toggle('is-kept', figMode === 'disciple' && f.dataset.fig === 'buddha'));
    spkEl.classList.remove('is-drawn');
    spkEl.classList.add('is-writing');
    armFigStrokes(spkEl, true, discDelay);
    spkEl.dataset.inked = '0';
    requestAnimationFrame(() => {
      if (R.dead || cur() !== el) return;
      spkEl.classList.remove('is-clearing');
    });
  }
  function held() {
    clearTimeout(tHold);
    if (!playing) return;
    if (finalePlaying) return; // finish the lotus first; endFinale resumes held()
    if (idx >= N - 1) { tHold = setTimeout(() => pause(), Math.min(1200, holdMs())); return; }
    // 分 opening: hold until the opening length (icon / figure draw end + its pause), no extra 2s.
    // 寧靜 pages: hold × 1.35 + 1.0s, at most 6s.
    const base = holdMs();
    const ms = figHoldAt ? Math.max(500, figHoldAt - performance.now()) : (isQuietPage(idx) ? QUIET_HOLD(base) : base);
    tHold = setTimeout(() => next(), ms);
  }
  // boundary: this page is the last of a 分 and the next page opens another one.
  //   'clear' (next 分 redraws 佛: 分一／分二): dim lit → unlit (680ms), fade all figures (900ms), empty (~250ms), next title.
  //   'stay'  (分三 on): old title / text and the old icon dissolve 900ms; the disciple crossfades if the person or pose
  //           changes; ~250ms gap with 佛 still on stage; then the next title + icon.
  // Otherwise only the text dissolves (a 分's title: 900ms) and the figures stay. Entering a 寧靜 page: the figures
  // settle to the quiet levels inside a 900ms dissolve.
  function dissolveThen(cb, boundary, nextI) {
    const el = cur();
    if (!el) { cb(); return; }
    clearTimeout(tHold); clearBound(); clearTimeout(tLit); litHold = false; phase = 'out'; pendingNext = cb;
    el.classList.remove('writing'); el.classList.add('out');
    try { document.dispatchEvent(new CustomEvent('rw:dlg-leave', { detail: { id: R.id, i: idx, quiet: isQuietPage(idx), boundary: !!boundary } })); } catch (_) {}
    const run = () => { clearBound(); const f = pendingNext; pendingNext = null; f && f(); };
    const seq = boundary && spkEl && !reduced() && !!spkEl.querySelector('.ink-fig.is-in');
    if (boundary && iconEl) iconEl.classList.add('is-leaving');
    if (boundary && palmEl) palmEl.classList.add('is-leaving');
    if (seq && boundary === 'stay') {
      spkEl.classList.add('is-dim');
      spkEl.querySelectorAll('.ink-fig.is-on').forEach(f => f.classList.remove('is-on'));
      // disciple: crossfade only when the next 分's person / pose differs (or the next opening redraws him)
      const nc = nextI != null ? fenCompanion(nextI) : '';
      const redrawDis = nextI != null && FEN_REDRAW_DISCIPLE.includes(fenNo(nextI)) && !FIG_PLAYED.has(fenKey(nextI));
      // rw-v30: a disciple who has never been on stage is not crossfaded in here — the old one fades out and the new one is
      // line-drawn when the title mounts.
      const firstIn = nextI != null && !!nc && !figSeen(nc) && !FIG_PLAYED.has(fenKey(nextI));
      spkEl.querySelectorAll('.ink-fig:not([data-fig="buddha"])').forEach(f => {
        const want = f.dataset.fig === nc;
        if (redrawDis && want) f.classList.add('is-out');
        if (nc) f.classList.toggle('is-in', want && !firstIn);
      });
      el.classList.add('is-slow');
      tOut = setTimeout(run, TITLE_OUT_MS + FIG_EMPTY_MS);
      return;
    }
    if (seq) {
      spkEl.classList.add('is-dim');
      tBound.push(setTimeout(() => spkEl && spkEl.classList.add('is-clearing'), FIG_DIM_MS));
      tOut = setTimeout(run, FIG_DIM_MS + FIG_FADE_MS + FIG_EMPTY_MS);
      return;
    }
    if (boundary === 'clear' && spkEl && reduced()) spkEl.classList.add('is-clearing');
    const toQuiet = nextI != null && spkEl && !reduced() && isQuietPage(nextI) && !isQuietPage(idx);
    if (toQuiet) {
      el.classList.add('is-slow');
      spkEl.classList.add('is-quiet'); stage.classList.add('is-quiet');
      spkEl.querySelectorAll('.ink-fig.is-on').forEach(f => f.classList.remove('is-on'));
    }
    palmOnLeave(nextI);
    tOut = setTimeout(run, reduced() ? 260 : ((el.dataset.k === 't' || toQuiet) ? TITLE_OUT_MS : 720));
  }
  function next() {
    if (phase === 'out') { clearTimeout(tOut); clearBound(); const f = pendingNext; pendingNext = null; f && f(); return; }
    if (phase === 'writing' || figDrawing) { finish(); return; }
    if (idx >= N - 1) { restart(); return; }
    const n = idx + 1;
    dissolveThen(() => mount(n, 'write'), isFenOpen(n) ? (fenOf(n).redrawBuddha ? 'clear' : 'stay') : false, n);
  }
  function prev() {
    clearTimeout(tOut); clearBound(); pendingNext = null;
    if (idx < 0 && phase !== 'out') return;
    const t = Math.max(-1, (phase === 'out' ? idx : idx) - 1);
    mount(t, 'fade');
  }
  const resetFigSession = () => { for (const k of [...FIG_PLAYED]) if (k.startsWith(R.id + '|')) FIG_PLAYED.delete(k); for (const k of [...PALM_PLAYED]) if (k.startsWith(R.id + '|')) PALM_PLAYED.delete(k); };
  function restart() { pause(); resetFigSession(); mount(-1, 'write'); }
  function play() {
    if (idx >= N - 1 && phase !== 'out') { resetFigSession(); mount(-1, 'write'); }
    playing = true; requestWake(); paint(); if (phase === 'held') held();
    try { document.dispatchEvent(new CustomEvent('rw:dlg-play', { detail: { playing: true } })); } catch (_) {}
    announce(t('autoplayOn'));
  }
  function pause() { playing = false; clearTimeout(tHold); releaseWake(); paint();
    try { document.dispatchEvent(new CustomEvent('rw:dlg-play', { detail: { playing: false } })); } catch (_) {}
  }

  // ---------- chrome: the faint dot, tools, contents ----------
  function paint() {
    /* progress width + thumb are painted in paintScrub() */
    const sp = SPEEDS[speedI];
    $$('[data-a="play"]', stage).forEach(pl => {
      pl.setAttribute('aria-pressed', String(playing));
      const lab = playing ? t('pauseAutoplay') : t('autoplay');
      pl.title = lab; pl.setAttribute('aria-label', lab);
    });
    $$('[data-a="speed"]', stage).forEach(sb => {
      const spLab = t(sp.t === '慢' ? 'speedSlow' : sp.t === '快' ? 'speedFast' : 'speedNormal');
      sb.textContent = spLab;
      const lab = t('speedOf', { sp: spLab });
      sb.setAttribute('aria-label', lab); sb.title = lab;
    });
    const vb = btn('vert'), v = stage.dataset.vert === '1'; vb.textContent = v ? t('vertShort') : t('horizShort'); vb.setAttribute('aria-pressed', String(v)); vb.title = v ? t('vertClickHoriz') : t('horizClickVert');
    $('#inkDot', stage).setAttribute('aria-label', `${t('showDlgTools')} (${idx + 1} / ${N})`);
    stage.classList.toggle('is-playing', playing);
    paintScrub();
    R.markToc?.();
  }
  const peek = on => {
    clearTimeout(tPeek);
    tools.classList.toggle('open', !!on);
    $('#inkDot', stage).setAttribute('aria-expanded', String(!!on));
    if (on) { revealScrub(3800); tPeek = setTimeout(() => peek(false), 3800); }
  };
  const bump = () => { if (tools.classList.contains('open')) { clearTimeout(tPeek); tPeek = setTimeout(() => peek(false), 3800); } };
  $('#inkDot', stage).onclick = e => { e.stopPropagation(); peek(true); if (e.detail === 0) btn('read').focus(); };
  const buildToc = () => {
    const list = $('#inkTocList', stage), c = R.curToc ? R.curToc() : -1;
    list.innerHTML = (R.toc || []).map((e, i) => `<li><button type="button" class="ink-toc-item${i === c ? ' cur' : ''}" data-i="${i}"${i === c ? ' aria-current="true"' : ''}>${esc(e.label)}</button></li>`).join('');
  };
  const toc = on => {
    tocEl.hidden = !on;
    if (on) { buildToc(); peek(false); $('.ink-toc-item.cur', tocEl)?.scrollIntoView({ block: 'center' }); ($('.ink-toc-item.cur', tocEl) || $('#inkTocX', stage)).focus({ preventScroll: true }); }
    else stage.focus({ preventScroll: true });
  };
  $('#inkTocX', stage).onclick = e => { e.stopPropagation(); toc(false); };
  $('#inkTocList', stage).onclick = e => { const b = e.target.closest('.ink-toc-item'); if (!b) return; e.stopPropagation(); R.gotoToc(R.toc[+b.dataset.i]); toc(false); };
  const act = {
    read: () => R.setMode('read'), prev: () => prev(), restart: () => restart(),
    play: () => (playing ? pause() : play()),
    speed: () => { speedI = (speedI + 1) % SPEEDS.length; st.dlgSpeed = SPEEDS[speedI].k; store.save(); const e = cur(); if (e) { e.style.setProperty('--step', stepMs() + 'ms'); if (spkEl && phase === 'writing') spkEl.style.setProperty('--fig-draw-ms', writeMs(e) + 'ms'); } paint(); if (playing && phase === 'held') held(); },
    vert: () => { stage.dataset.vert = stage.dataset.vert === '1' ? '0' : '1'; st.dlgVert = stage.dataset.vert === '1'; store.save(); mount(paginateToFit(idx), 'instant'); paint(); },
    toc: () => toc(true), fs: () => fs.toggle(), close: () => peek(false),
    'lotus-reset': () => resetLotus(),
  };
  $('.ink-row', stage).addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (!b) return; e.stopPropagation(); act[b.dataset.a]?.(); if (b.dataset.a !== 'close' && b.dataset.a !== 'read' && b.dataset.a !== 'toc') bump(); });
  $('.ink-row', stage).addEventListener('pointerdown', bump);
  const scrubEl = $('#inkScrub', stage), scrubLab = $('#inkScrubLab', stage), scrubHit = $('#inkScrubHit', stage), scrubThumb = $('#inkScrubThumb', stage);
  let scrubbing = false;
  const pinTitleAt = i => {
    if (i < 0) return introLines[0] || '';
    let title = '';
    for (let j = 0; j <= Math.min(i, N - 1); j++) if (turns[j][0] === 't') title = turns[j][1].split('\n')[0];
    return title;
  };
  const scrubLabel = i => {
    const title = pinTitleAt(i);
    if (i < 0) return (title || introLines[0] || '序') + ' · 序';
    return (title ? title + ' · ' : '') + (i + 1) + ' / ' + N;
  };
  const buildScrubTicks = () => {
    const box = $('#inkScrubTicks', stage);
    if (!box) return;
    box.textContent = '';
    for (let i = 0; i < N; i++) {
      if (turns[i][0] !== 't') continue;
      const tick = document.createElement('i');
      tick.className = 'ink-scrub-tick';
      tick.style.left = ((i + 1) / N * 100).toFixed(3) + '%';
      box.appendChild(tick);
    }
  };
  const paintScrub = () => {
    const pct = N ? ((idx + 1) / N * 100) : 0;
    const p = pct.toFixed(2) + '%';
    prog.style.width = p;
    if (scrubThumb) scrubThumb.style.left = p;
    if (scrubEl) {
      scrubEl.setAttribute('aria-valuenow', String(idx + 1));
      scrubEl.setAttribute('aria-valuemax', String(N));
      scrubEl.setAttribute('aria-valuetext', scrubLabel(idx));
    }
    if (scrubbing && scrubLab) { scrubLab.hidden = false; scrubLab.textContent = scrubLabel(idx); }
  };
  const revealScrub = (hold = 2800) => {
    if (!scrubEl) return;
    scrubEl.classList.add('show');
    clearTimeout(tScrub);
    if (!scrubbing) tScrub = setTimeout(() => { if (!scrubbing) scrubEl.classList.remove('show'); }, hold);
  };
  const idxFromClientX = x => {
    const track = $('.ink-scrub-track', stage);
    if (!track || !N) return idx;
    const r = track.getBoundingClientRect();
    const t = r.width ? (x - r.left) / r.width : 0;
    return Math.max(-1, Math.min(N - 1, Math.round(t * N) - 1));
  };
  const jumpScrub = i => {
    if (i === idx && phase !== 'out') { paintScrub(); return; }
    mount(i, 'scrub');
  };
  if (scrubEl) {
    scrubEl.setAttribute('role', 'slider');
    scrubEl.setAttribute('aria-label', t('progress'));
    scrubEl.setAttribute('aria-valuemin', '0');
  }
  const onScrubPtr = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    ptr0 = null;
    suppressNav = true;
    scrubbing = true;
    if (playing) pause();
    scrubEl.classList.add('dragging');
    revealScrub(60000);
    if (scrubLab) { scrubLab.hidden = false; }
    const go = ev => jumpScrub(idxFromClientX(ev.clientX));
    go(e);
    const move = ev => { ev.preventDefault(); go(ev); };
    const up = ev => {
      go(ev);
      scrubbing = false;
      scrubEl.classList.remove('dragging');
      if (scrubLab) tScrub = setTimeout(() => { if (!scrubbing) scrubLab.hidden = true; }, 900);
      revealScrub();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  scrubHit?.addEventListener('pointerdown', onScrubPtr);
  buildScrubTicks();

  $('#inkPlaybar', stage).addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (!b) return; e.stopPropagation(); act[b.dataset.a]?.(); revealScrub(); });
  $('#inkPlaybar', stage).addEventListener('pointerdown', e => { e.stopPropagation(); revealScrub(); });
  // Phone / narrow / coarse-pointer, matching right-to-left vertical reading:
  // left two-thirds (including the centre) = next; right third = previous.
  // Desktop (wide + fine pointer): click anywhere still goes next, as before.
  // A tap while the passage is still being revealed always finishes the writing first.
  // Taps on the dot, tool row or contents do not navigate; a swipe is ignored; a tap
  // that only closes the tools or contents does not also turn the page.
  const sideNav = () => matchMedia('(max-width: 860px), (pointer: coarse)').matches;
  let ptr0 = null, suppressNav = false;
  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('.ink-tools, .ink-toc, .ink-lotus, .ink-lotus-finale, .ink-lotus-tip, .ink-playbar, .ink-scrub, .ink-moon, .plum-layer, .ink-ripple-layer, .jian-fab, .keep-frame-btn')) { ptr0 = null; return; }
    suppressNav = false;
    if (tools.classList.contains('open')) { peek(false); suppressNav = true; }
    if (!tocEl.hidden) { toc(false); suppressNav = true; }
    ptr0 = { x: e.clientX, y: e.clientY };
  });
  stage.addEventListener('click', e => {
    if (e.target.closest('.ink-tools, .ink-toc, .ink-lotus, .ink-lotus-finale, .ink-lotus-tip, .ink-playbar, .ink-scrub, .ink-moon, .plum-layer, .ink-ripple-layer, .jian-fab, .keep-frame-btn')) { suppressNav = false; return; }
    if (suppressNav) { suppressNav = false; return; }
    if (ptr0 && Math.hypot(e.clientX - ptr0.x, e.clientY - ptr0.y) > 28) { ptr0 = null; return; }
    ptr0 = null;
    if (playing) { pause(); return; }
    if (phase === 'writing' || figDrawing) { finish(); return; }
    if (sideNav()) {
      const r = stage.getBoundingClientRect();
      if (e.clientX >= r.left + r.width * 2 / 3) prev();
      else next();
    } else next();
  });
  const onKey = e => {
    if (R.dead || R.mode !== 'dlg' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const t = e.target, tag = t?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return;
    const k = e.key, onBtn = tag === 'BUTTON' || tag === 'A';
    if (k === 'Escape') { if (!tocEl.hidden) { toc(false); e.preventDefault(); } else if (tools.classList.contains('open')) { peek(false); } else if (playing) pause(); return; }
    if (!tocEl.hidden) return;
    if ((k === ' ' || k === 'Enter') && !onBtn) { e.preventDefault(); next(); }
    else if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown') { e.preventDefault(); next(); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace') { e.preventDefault(); prev(); }
    else if (k === 'p' || k === 'P') { e.preventDefault(); playing ? pause() : play(); }
  };
  document.addEventListener('keydown', onKey);
  const onVis = () => { if (document.hidden && playing) pause(); };
  document.addEventListener('visibilitychange', onVis);
  const onRs = debounce(() => R.fitInk(), 150);
  addEventListener('resize', onRs);
  R.cleanup.push(() => { document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onVis); removeEventListener('resize', onRs); [tWrite, tHold, tOut, tPeek, tHint, tFinale, tLotusTip, tLotusLong, tScrub, tFig].forEach(clearTimeout); clearBound(); root.classList.remove('ink-lock'); releaseWake(); });

  // ---------- going to a place (TOC, switching modes) ----------
  const firstTurnOfBlock = bi => { const i = turns.findIndex(t => t[2] >= bi); return i < 0 ? N - 1 : i; };
  // TOC landing: on the title page of a 分 not yet opened this session the opening plays once ('land'); mid-分 never.
  R.dlgGoto = bi => { pause(); mount(firstTurnOfBlock(bi), 'land'); R.markToc?.(); };
  const num = a => +String(a).slice(1);
  const baseCur = R.curToc, baseGoto = R.gotoToc, baseFit = R.fitVertical;
  const lastBlock = () => (idx >= 0 && turns[idx] ? turns[idx][2] : -1);
  R.curToc = () => {
    if (R.mode !== 'dlg') return baseCur();
    const b = Math.max(0, lastBlock()); let c = 0;
    R.toc.forEach((e, i) => { if (num(e.anchor) <= b) c = i; });
    return c;
  };
  R.gotoToc = e => { if (R.mode !== 'dlg') return baseGoto(e); R.dlgGoto(num(e.anchor)); if (innerWidth < 860) R.closePanel(); };
  R.fitVertical = () => {
    if (R.mode !== 'dlg') return baseFit && baseFit();
    $$('#fontUp, #landPop [data-size="1"]').forEach(b => { b.removeAttribute('aria-disabled'); b.title = t('largerText'); });
  };

  // ---------- 閱讀 Reading ⇄ 對話 Dialogue ----------
  const syncUI = () => {
    const dlg = R.mode === 'dlg';
    $$('#modeSeg button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.m === 'dlg') === dlg)));
    const mb = $('#modeBtn');
    if (mb) { if (dlg) mb.textContent = t('reading'); else mb.innerHTML = inkLabelHTML(); const l = dlg ? t('switchToReading') : t('switchToDialogue'); mb.setAttribute('aria-label', l); mb.title = l; }
    const tm = $('#tabMode');
    if (tm) { tm.setAttribute('aria-pressed', String(dlg)); const l = dlg ? t('switchToReading') : t('switchToDialogue'); tm.setAttribute('aria-label', l); tm.title = l; }
  };
  R.setMode = (m, { remember = true, silent = false } = {}) => {
    if (m === R.mode) return;
    const wasRead = R.mode === 'read';
    const keepEl = wasRead ? R.firstVisible() : null;
    pause(); clearTimeout(tWrite); clearTimeout(tOut); clearBound(); completeFigs();
    R.mode = m;
    const dlg = m === 'dlg';
    rd.classList.toggle('mode-dlg', dlg);
    root.classList.toggle('ink-lock', dlg);
    const docEl = $('.doc', R.root);
    rd.classList.toggle('is-vertical', !dlg && docEl.classList.contains('vertical'));
    hideBar(); getSelection().removeAllRanges();
    if (remember) { modeMap[R.id] = m; store.save(); }
    syncUI();
    if (dlg) {
      try { document.dispatchEvent(new CustomEvent('rw:dlg-open', { detail: { id: R.id } })); } catch (_) {}
      $('.vcoach button')?.click();
      if (R.sheetOpen && R.sheetOpen()) R.closePanel();
      peek(false); tocEl.hidden = true;
      let start = idx;
      if (keepEl && keepEl.dataset.anchor) { const t = firstTurnOfBlock(num(keepEl.dataset.anchor)); if (t > Math.max(idx, 0)) start = t; }
      const ready = Promise.race([document.fonts?.load('40px "RW Brush"', '世尊善現須菩提能斷金剛分金剛般若波羅蜜經玄奘譯鳩摩羅什藥師琉璃光如來本願功德經曼殊室利文殊阿難救脫藥叉馬鳴大乘起信論真諦菩薩造').catch(() => {}), new Promise(r => setTimeout(r, 1800))]);
      requestAnimationFrame(async () => {
        await ready;
        if (R.dead || R.mode !== 'dlg') return;
        fs.sync();
        mount(start, start < 0 ? 'write' : 'land'); // resume: same landing rule as the TOC
        if (start < 0 && !started) { clearTimeout(tHint); tHint = setTimeout(() => stage.classList.add('show-hint'), 2600); }
        stage.focus({ preventScroll: true });
        R.fitVertical();
      });
    } else {
      baseFit && baseFit();
      const b = lastBlock();
      requestAnimationFrame(() => {
        const el = b >= 0 && R.root.querySelector(`[data-anchor="b${b}"]`);
        if (el) R.restoreTo(el); else { scrollTo(0, 0); const d = R.vdoc && R.vdoc(); if (d) d.scrollLeft = 0; }
        R.edge && R.edge(); R.markToc?.();
      });
    }
    if (!silent) announce(dlg ? t('dialogueMode') : t('readingMode'));
  };
  $$('#modeSeg button').forEach(b => b.onclick = () => R.setMode(b.dataset.m));
  $('#modeBtn')?.addEventListener('click', () => R.setMode(R.mode === 'dlg' ? 'read' : 'dlg'));
  $('#tabMode')?.addEventListener('click', () => R.setMode(R.mode === 'dlg' ? 'read' : 'dlg'));
  // anything that targets the reading text (notes list, links) shows the reading view first
  R.toReading = () => { if (R.mode === 'dlg') R.setMode('read', { silent: true }); };

  // state for tests / debugging
  R.dlg = { next, prev, play, pause, restart, goto: R.dlgGoto, finish,
    get figure() { return idx < 0 ? FIG_NONE : (figureMap[idx] || FIG_NONE); }, detectSpeaker, figures: () => figureMap.slice(),
    get fenOpen() { return isFenOpen(idx); }, shouldDrawFigs,
    get figWriting() { return !!(spkEl && spkEl.classList.contains('is-writing')); },
    get figDrawing() { return figDrawing; }, resetFigSession,
    get figDrawn() { return !!(spkEl && spkEl.classList.contains('is-drawn')); },
    show: i => { pause(); mount(i, 'instant'); },
    open: (i, how) => { pause(); mount(i, how || 'fade'); },
    get shown() { return idx + 1; }, get idx() { return idx; }, get total() { return N; }, get playing() { return playing; }, get phase() { return phase; },
    get speed() { return SPEEDS[speedI].t; }, holdMs, writeMs: () => { const e = cur(); return e ? writeMs(e) : 0; },
    scrubTo: i => { pause(); jumpScrub(i); }, revealScrub,
    sideNav, get turns() { return turns; }, paginate: () => paginateToFit(idx),
    // final design (storyboard v4.1) helpers for tests / tools
    holdMsFor: () => holdMs(), fenNo: i => fenNo(i == null ? idx : i), get quiet() { return isQuietPage(idx); },
    quietPages: () => turns.map((_, i) => i).filter(isQuietPage),
    quietKeys: () => Object.entries(QUIET_KEYS).flatMap(([fen, keys]) => keys.map(key => ({ fen: +fen, key,
      pages: turns.map((t, i) => i).filter(i => fenNo(i) === +fen && isQuietPage(i) && (() => { const p = hanOnly(turns[i][1]); return p.includes(key) || (p.length >= 4 && key.includes(p)) || overlapLen(p, key) >= 6; })()) }))),
    get iconFen() { return iconFen; },
    palm: { get el() { return palmEl; }, keyPage: no => palmKeyPage(no), boxes: () => (spkEl ? palmBoxes() : null), played: () => [...PALM_PLAYED], resetSession: () => PALM_PLAYED.clear(), SWAY: PALM_SWAY },
    lotus: {
      get has() { return hasLotus; },
      done: () => [...lotusState.done].sort((a, b) => a - b),
      get finalePlayed() { return !!lotusState.finale; },
      get finalePlaying() { return finalePlaying; },
      get ranges() { return lotusRanges; },
      pinOf: pinOfLastPage,
      lastPageOf: pin => (lotusRanges && pin >= 1 && pin <= 32) ? lotusRanges[pin - 1].end : -1,
      seed: (pins, { finale = false } = {}) => {
        if (!hasLotus) return;
        lotusState.done = new Set((pins || []).filter(n => n >= 1 && n <= 32));
        lotusState.finale = !!finale;
        persistLotus();
        endFinale();
        paintLotus();
      },
      earn: pin => notePin(lotusRanges && pin >= 1 && pin <= 32 ? lotusRanges[pin - 1].end : -1, 'fade'),
      reset: () => resetLotus({ confirm: false }),
      playFinale: () => playFinale({ replay: true }),
      endFinale,
    },
  };
  // start where we left off (the stage is drawn when the mode is entered)
  const saved = Math.min(N, Math.max(0, +posMap[R.id] || 0));
  idx = saved - 1;
  syncUI(); paint();
  if (modeMap[R.id] === 'dlg') requestAnimationFrame(() => requestAnimationFrame(() => { if (!R.dead) R.setMode('dlg', { remember: false, silent: true }); }));
}
