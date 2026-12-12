// Script lines ({x, text, center?, style?, para?} per page, from pdf.js or docx.js) -> scenes and characters.
// Layout-generic: action/headings sit in the leftmost column; dialogue is indented, either as
// "AD: replik" / "AD – replik" or as a cue line "AD" with the replik on the indented lines below it.
import { ALIASES } from './aliases.js';

const L = 'A-ZÇĞİÖŞÜÂÎÛ';
const SPEAKER_RE = new RegExp(`^([${L}0-9][${L}0-9.'’/ ]{0,28}?)\\s*((?:\\([^)]*\\)\\s*)*)(?::|\\s*[-–—](?![${L}0-9]+\\s*[-–—]))\\s*(.*)$`);
// "Yiğit -replik", "Yaşlı Kadın- replik": names in normal case, only trusted on indented lines
const MIXED_RE = /^((?:\p{Lu}[\p{Ll}’'.]*\s?){1,3}?)\s*((?:\([^)]*\)\s*)*)[-–:]\s*(\S.*)$/u;
const CUE_STYLE = /karakter(?!ler)|kişi(?!ler)|character(?!s)|isim/i, DIAL_STYLE = /dialog|diyalog|replik|konuşma/i;
const CUE_RE = new RegExp(`^([${L}0-9][${L}0-9.'’/ ]{0,30})\\s*((?:\\([^)]*\\)\\s*)*)$`);
const INOUT_RE = /(^|[^\p{L}])(İÇ|IÇ|İC|IC|DIŞ|DIS|DİŞ|DİS|INT|EXT)(?=[^\p{L}]|$)/iu;
const TIME_RE = /(^|[^\p{L}])(GÜNDÜZ|GUNDUZ|GÜN|GUN|GECE|SABAH|AKŞAM|AKSAM|ÖĞLE|ÖĞLEN|ŞAFAK|ALACAKARANLIK|DAY|NIGHT)(?=[^\p{L}]|$)/iu;
const NUM_RE = /^\s*(?:SAHNE\s+)?(\d+(?:\s*\/\s*(?:\d+|[A-Z]{1,2}))?(?:[\s.\-–]{0,3}[A-Z](?!\p{L}))?|[A-Z]\d+)(?![\d])[\s.)\-–:]*/u;
const NOISE_RE = /^(\*+|\.|[\d.\s]+|\(?(CONTINUED|CONT['’]D|DEVAM(I|EDİYOR)?|MORE)\b.*|Sahnenin başı önceki sayfada.*)$/i;
const VOICE_RE = /\s*\b(İÇ SES|DIŞ SES|SES|V\.?O\.?|O\.?S\.?)$/;
const NOT_NAMES = new Set(['FİG', 'FGR', 'FİGÜRAN', 'FİGÜRANLAR', 'GECE', 'GÜN', 'KESME', 'SON', 'JENERİK', 'FLASHBACK', 'CUT TO']);

const upper = s => s.toLocaleUpperCase('tr');
export const nameKey = name => name.replace(/[.\s]/g, '').replace(/İ/g, 'I');
const canonical = new Map(Object.entries(ALIASES).flatMap(([main, others]) => [main, ...others].map(n => [nameKey(n), main])));

// some PDFs carry Turkish letters as accent + letter, or in a Western (cp1252) font encoding
const ACCENTS = { '¸s': 'ş', '¸S': 'Ş', '¸c': 'ç', '¸C': 'Ç', '˘g': 'ğ', '˘G': 'Ğ', '˙I': 'İ', '˙i': 'i', '¨o': 'ö', '¨O': 'Ö', '¨u': 'ü', '¨U': 'Ü' };
const CP1252 = { 'ý': 'ı', 'Ý': 'İ', 'þ': 'ş', 'Þ': 'Ş', 'ð': 'ğ', 'Ð': 'Ğ' };
function repairer(all) {
  const western = (all.match(/[ýÝþÞðÐ]/g)?.length ?? 0) > (all.match(/[ıİşŞğĞ]/g)?.length ?? 0);
  return t => {
    t = t.replace(/([¸˘˙¨])\s?([A-Za-z])/g, (m, a, c) => ACCENTS[a + c] ?? c);
    return western ? t.replace(/[ýÝþÞðÐ]/g, c => CP1252[c]) : t;
  };
}

// a short name in capitals: "YAVUZ", "H. ALİ", "ADAM 2" (+ "(SES)" etc. stripped)
function cleanName(raw) {
  const n = raw.replace(/\s+/g, ' ').trim().replace(VOICE_RE, '').trim();
  return n.length >= 2 && /\p{L}/u.test(n) && !NOT_NAMES.has(n.replace(/\.$/, '')) && !TIME_RE.test(n) ? n : null;
}

function isHeading(l, text) {
  if (/^\d+\)\s*\S/.test(text)) return true; // "12) GÜLSÜM EV (İÇ/DIŞ-GECE)"
  if (text.length > 240) return false;
  if (/sahne|scene|heading|başlık/i.test(l.style ?? '') && !/[.…!?]$/.test(text)) return true;
  const io = text.match(INOUT_RE), tm = text.match(TIME_RE);
  const caps = m => m && m[2] === upper(m[2]);
  const numbered = NUM_RE.test(text);
  if (io && tm && (caps(io) || caps(tm) || numbered || l.bold) && text.length <= (numbered ? 240 : 120)) return true; // numbered ones may list the cast
  const rest = text.replace(NUM_RE, '');
  if (rest === text) return false;
  if (/^(İÇ|IÇ|İC|IC|DIŞ|DIS|INT|EXT)[\s.\/-]/.test(rest)) return true; // "5 DIŞ. SİTE ..." (time may wrap to the next line)
  if (/^(KLİP|KLIP|MONTAJ|FLASH ?BACK|JENERİK|KARA EKRAN)$/.test(rest)) return true; // "16 KLİP"
  return caps(tm) && rest === upper(rest) && rest.length <= 80; // "1 ARAMA MERKEZİ, BEKLEME SALONU GÜN"
}

function splitHeading(text, n) {
  const yer = text.match(/^(\d+)\)\s*(.*)$/);
  if (yer) return [yer[1], yer[2]];
  const m = text.match(NUM_RE);
  if (!m) return [String(n), text];
  const no = m[1].replace(/[\s.\-–]/g, '');
  let title = text.slice(m[0].length).replace(new RegExp(`^${no}(?=\\D)`), '').replace(new RegExp(`\\s+${no}$`), '');
  return [no, title.trim()];
}

export function parseScript(pages) {
  // 1. clean lines: fix letters, drop page furniture (numbers, "CONTINUED", lines repeated on many pages)
  const fix = repairer(pages.flat().map(l => l.text).join('\n'));
  const seen = new Map();
  const edge = page => page.length ? [page[0], page[page.length - 1]] : []; // headers/footers: first and last line of a page
  for (const page of pages) for (const t of new Set(edge(page).map(l => l.text.replace(/\d+/g, '#')))) seen.set(t, (seen.get(t) ?? 0) + 1);
  const repeated = t => pages.length >= 4 && !/^\d+\)/.test(t) && seen.get(t.replace(/\d+/g, '#')) >= Math.max(3, pages.length * 0.25);
  const lines = [];
  for (const page of pages) {
    const ends = new Set(edge(page));
    for (const l of page) {
      const text = fix(l.text).replace(/\s+/g, ' ').trim();
      if (text && !NOISE_RE.test(text) && !(ends.has(l) && repeated(l.text))) lines.push({ ...l, text });
    }
  }

  // 2. columns: the usual x of dialogue ("AD: replik" lines, lines under a cue "AD") and of action text
  const mode = arr => {
    const c = new Map();
    for (const x of arr) { const k = Math.round(x / 5) * 5; c.set(k, (c.get(k) ?? 0) + 1); }
    return [...c].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const dialXs = [];
  lines.forEach((l, i) => {
    if (l.center) return;
    if (isHeading(l, l.text)) return;
    if (SPEAKER_RE.test(l.text) || DIAL_STYLE.test(l.style ?? '') || (l.x > 0 && MIXED_RE.test(l.text))) dialXs.push(l.x);
    else if (CUE_RE.test(l.text) && lines[i + 1] && lines[i + 1].x > l.x * 0.6) dialXs.push(lines[i + 1].x);
  });
  const dialX = mode(dialXs) ?? 0, actX = mode(lines.filter(l => !l.center && l.x < dialX - 15 && !CUE_RE.test(l.text) && !CUE_STYLE.test(l.style ?? '')).map(l => l.x)); // cue lines sit left of dialogue in some files
  // no indentation difference (some Word files): tell dialogue by its paragraph style
  const indented = actX == null ? l => l.center || DIAL_STYLE.test(l.style ?? '') || CUE_STYLE.test(l.style ?? '') : l => l.center || l.x >= (actX + dialX) / 2;

  // 3. walk the lines
  const scenes = [];
  const pre = { blocks: [] }; // before the first heading: title pages, or a script that starts mid-scene
  let scene = pre;
  const spellings = new Map(); // key -> Map(spelling -> count)
  const speak = (name, text) => {
    const raw = nameKey(name), key = canonical.has(raw) ? nameKey(canonical.get(raw)) : raw;
    if (!spellings.has(key)) spellings.set(key, new Map());
    spellings.get(key).set(name, (spellings.get(key).get(name) ?? 0) + 1);
    scene.blocks.push({ type: 'line', speaker: key, text });
  };
  const used = new Set();

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], { text } = l;
    const blocks = scene.blocks, last = blocks[blocks.length - 1];
    // indented text is dialogue, unless it is a numbered or styled heading
    if (!indented(l) || NUM_RE.test(text) || /sahne|scene/i.test(l.style ?? '')) {
      if (isHeading(l, text)) {
        if (scene === pre && pre.blocks.filter(b => b.type === 'line').length >= 3) scenes.push(Object.assign(pre, { no: '00', title: 'Başlangıç' }));
        let [no, title] = splitHeading(text, scenes.length + 1);
        const next = lines[i + 1];
        if (next && !TIME_RE.test(title) && next.text.length <= 30 && TIME_RE.test(next.text) && !indented(next)) { title += ' ' + next.text; i++; }
        if (/^\d+$/.test(no)) no = no.padStart(2, '0');
        for (let k = 2; used.has(no); k++) no = no.replace(/~\d+$/, '') + '~' + k;
        used.add(no);
        scene = { no, title, blocks: [] };
        scenes.push(scene);
        continue;
      }
    }
    const next = lines[i + 1];
    // Word paragraph style says this is the speaker line
    if (CUE_STYLE.test(l.style ?? '') && indented(l) && text.length <= 40 && !/[,.…!?]$/.test(text) && !text.includes(',') && cleanName(upper(text).replace(/\(.*$/, '').trim())) { speak(cleanName(upper(text).replace(/\(.*$/, '').trim()), ''); continue; }
    const mx = indented(l) && !SPEAKER_RE.test(text) && text.match(MIXED_RE), mxName = mx && cleanName(upper(mx[1]));
    if (mxName) { speak(mxName, mx[3].trim()); continue; }
    const sp = text.match(SPEAKER_RE), name = sp && cleanName(sp[1]);
    // "CEVHER - BERFİN’İN ANNESİ" as a cue: the capitals after the dash describe the role, the replik follows
    if (name && sp[3].length <= 40 && sp[3] === upper(sp[3]) && lines[i + 1] && indented(lines[i + 1]) && !SPEAKER_RE.test(lines[i + 1].text)) { speak(name, ''); continue; }
    if (name) { speak(name, sp[3].trim()); continue; }
    const cue = indented(l) && text.match(CUE_RE), cueName = cue && cleanName(cue[1]);
    if (cueName && next && indented(next) && !CUE_RE.test(next.text)) { speak(cueName, ''); continue; }
    // Word files that write the cue as a bold "Tarık" line
    if (l.bold && indented(l) && next && indented(next) && /^(\p{Lu}[\p{Ll}.]*\s?){1,3}$/u.test(text) && cleanName(text)) { speak(upper(text), ''); continue; }
    if (indented(l) && last?.type === 'line') { last.text = (last.text + ' ' + text).trim(); continue; }
    if (last?.type === 'action' && !l.para) last.text += ' ' + text;
    else blocks.push({ type: 'action', text });
  }

  if (!scenes.length && pre.blocks.some(b => b.type === 'line')) scenes.push(Object.assign(pre, { no: '01', title: 'Senaryo' }));

  // replace keys with the most frequent spelling
  const display = new Map();
  for (const [key, m] of spellings) display.set(key, canonical.get(key) ?? [...m].sort((a, b) => b[1] - a[1])[0][0]);
  const counts = new Map();
  for (const sc of scenes) {
    sc.blocks = sc.blocks.filter(b => b.text || b.type === 'line');
    for (const b of sc.blocks) if (b.type === 'line') {
      b.speaker = display.get(b.speaker);
      counts.set(b.speaker, (counts.get(b.speaker) ?? 0) + 1);
    }
  }
  const characters = [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  return { scenes, characters };
}
