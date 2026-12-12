// Old Word (.doc, Word 97-2003) reader: paragraphs with left indent, centering, style name, caps and bold,
// in the same line shape as docx.js. Runs on the device; follows the [MS-CFB] and [MS-DOC] layouts.

function cfb(buf) {
  const v = new DataView(buf), u32 = o => v.getUint32(o, true);
  const size = 1 << v.getUint16(30, true), miniSize = 1 << v.getUint16(32, true);
  const at = s => (s + 1) * size;
  const difat = [];
  for (let i = 0; i < 109; i++) difat.push(u32(76 + i * 4));
  for (let s = u32(68), n = u32(72); n-- > 0 && s < 0xfffffffa; s = u32(at(s) + size - 4))
    for (let i = 0; i < size / 4 - 1; i++) difat.push(u32(at(s) + i * 4));
  const fat = [];
  for (const s of difat.slice(0, u32(44))) for (let i = 0; i < size / 4; i++) fat.push(u32(at(s) + i * 4));
  const chain = (s, next) => { const out = []; while (s < 0xfffffffa && out.length <= next.length) { out.push(s); s = next[s]; } return out; };
  const read = (s, len) => {
    const out = new Uint8Array(len);
    let o = 0;
    for (const c of chain(s, fat)) { if (o >= len) break; out.set(new Uint8Array(buf, at(c), Math.min(size, len - o, buf.byteLength - at(c))), o); o += size; }
    return out;
  };
  const dirs = read(u32(48), chain(u32(48), fat).length * size);
  const dv = new DataView(dirs.buffer);
  const entries = [];
  for (let o = 0; o + 128 <= dirs.length; o += 128) {
    const n = dv.getUint16(o + 64, true);
    entries.push({ name: String.fromCharCode(...new Uint16Array(dirs.buffer.slice(o, o + Math.max(0, n - 2)))), type: dirs[o + 66], start: dv.getUint32(o + 116, true), len: dv.getUint32(o + 120, true) });
  }
  const root = entries[0], cutoff = v.getUint32(56, true);
  const minifat = [];
  if (u32(64)) { const m = read(u32(60), u32(64) * size), mv = new DataView(m.buffer); for (let i = 0; i < m.length; i += 4) minifat.push(mv.getUint32(i, true)); }
  let mini;
  return name => {
    const e = entries.find(e => e.type === 2 && e.name === name);
    if (!e) return null;
    if (e.len >= cutoff) return read(e.start, e.len);
    mini ??= read(root.start, root.len);
    const out = new Uint8Array(e.len);
    let o = 0;
    for (const c of chain(e.start, minifat)) { if (o >= e.len) break; out.set(mini.subarray(c * miniSize, c * miniSize + Math.min(miniSize, e.len - o)), o); o += miniSize; }
    return out;
  };
}

// sprm operand length: by the top three bits, with the two variable-length table sprms
function prls(b, o, end, fn) {
  while (o + 2 <= end) {
    const sprm = b[o] | b[o + 1] << 8, spra = sprm >> 13;
    o += 2;
    let len = [1, 1, 2, 4, 2, 2, 0, 3][spra];
    if (spra === 6) len = sprm === 0xd608 ? (b[o] | b[o + 1] << 8) + 1 : sprm === 0xc615 && b[o] === 255 ? 1 + b[o + 1] * 4 + 1 + 1 + b[o + 2 + b[o + 1] * 4] * 3 : b[o] + 1;
    fn(sprm, o);
    o += len;
  }
}

function paraProps(b, o, end, p) {
  const s16 = i => ((b[i] | b[i + 1] << 8) << 16) >> 16;
  prls(b, o, end, (sprm, i) => {
    if (sprm === 0x840f || sprm === 0x845e) p.left = s16(i);
    else if (sprm === 0x2403 || sprm === 0x2461) p.jc = b[i];
  });
}
// toggles: 0/1 set, 0x80 keeps the inherited value, 0x81 flips it
function charProps(b, o, end, c) {
  const toggle = (val, was) => val === 0x80 ? was : val === 0x81 ? !was : !!val;
  prls(b, o, end, (sprm, i) => {
    if (sprm === 0x083b) c.caps = toggle(b[i], c.caps);
    else if (sprm === 0x0835) c.bold = toggle(b[i], c.bold);
  });
}

function readStyles(t, fc, lcb) {
  const b = t.subarray(fc, fc + lcb), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const cbStshi = v.getUint16(0, true), cstd = v.getUint16(2, true), cbBase = v.getUint16(4, true);
  const raw = [];
  for (let i = 0, o = 2 + cbStshi; i < cstd && o + 2 <= b.length; i++) {
    const cb = v.getUint16(o, true), s = o + 2;
    o = s + cb;
    if (!cb || o > b.length) { raw.push(null); continue; }
    const stk = v.getUint16(s + 2, true) & 0xf, base = v.getUint16(s + 2, true) >> 4, cupx = v.getUint16(s + 4, true) & 0xf;
    let n = s + cbBase;
    const cch = v.getUint16(n, true);
    const name = String.fromCharCode(...new Uint16Array(b.buffer.slice(b.byteOffset + n + 2, b.byteOffset + n + 2 + cch * 2)));
    n += 2 + cch * 2 + 2;
    const upx = [];
    for (let k = 0; k < cupx; k++) {
      if ((n - s) % 2) n++; // UPXs are aligned from the start of the style entry
      if (n + 2 > Math.min(o, b.length)) break;
      const len = v.getUint16(n, true);
      upx.push([n + 2, n + 2 + len]);
      n += 2 + len;
    }
    raw.push({ stk, base, name, upx });
  }
  const memo = new Map();
  const get = (i, depth = 0) => {
    if (memo.has(i)) return memo.get(i);
    const s = raw[i], b0 = s && s.base !== 0xfff && depth < 20 ? get(s.base, depth + 1) : { left: 0, jc: 0, caps: false, bold: false };
    const r = { ...b0, name: s?.name ?? '' };
    if (s?.stk === 1 && s.upx[0]) paraProps(b, s.upx[0][0] + 2, s.upx[0][1], r);
    const ch = s?.stk === 1 ? s.upx[1] : s?.stk === 2 ? s.upx[0] : null;
    if (ch) charProps(b, ch[0], ch[1], r);
    memo.set(i, r);
    return r;
  };
  return i => get(i);
}

// an FKP lookup: the run holding file offset fc
function fkpRuns(w, t, fc, lcb) {
  if (!lcb) return () => null;
  const v = new DataView(t.buffer, t.byteOffset + fc, lcb), n = (lcb - 4) / 8, pages = [];
  for (let i = 0; i < n; i++) pages.push({ from: v.getUint32(i * 4, true), to: v.getUint32((i + 1) * 4, true), pn: v.getUint32((n + 1) * 4 + i * 4, true) & 0x3fffff });
  return pos => {
    const p = pages.find(p => pos >= p.from && pos < p.to);
    if (!p) return null;
    const o = p.pn * 512, crun = w[o + 511], fv = new DataView(w.buffer, w.byteOffset + o, 512);
    for (let i = 0; i < crun; i++) if (pos >= fv.getUint32(i * 4, true) && pos < fv.getUint32(i * 4 + 4, true)) return { o, i, crun };
    return null;
  };
}

export function extractDoc(data) {
  const get = cfb(data), w = get('WordDocument');
  if (!w) throw new Error('Word dosyası okunamadı.');
  const v = new DataView(w.buffer, w.byteOffset, w.byteLength), flags = v.getUint16(10, true);
  if (flags & 0x0100) throw new Error('Bu Word dosyası şifreli.');
  if (v.getUint16(2, true) < 0xc1) throw new Error('Bu Word dosyası çok eski bir sürümle kaydedilmiş. Word’de “Farklı Kaydet → .docx” yapıp tekrar deneyin.');
  const t = get(flags & 0x0200 ? '1Table' : '0Table');
  const fcLcb = k => [v.getUint32(154 + k * 8, true), v.getUint32(158 + k * 8, true)];
  const ccpText = v.getUint32(76, true);
  const style = readStyles(t, ...fcLcb(1));
  const papAt = fkpRuns(w, t, ...fcLcb(13)), chpAt = fkpRuns(w, t, ...fcLcb(12));

  // piece table: text positions -> file offsets
  let [o, lcb] = fcLcb(33);
  const end = o + lcb;
  while (t[o] === 1) o += 3 + (t[o + 1] | t[o + 2] << 8);
  o += 5;
  const tv = new DataView(t.buffer, t.byteOffset), n = (end - o - 4) / 12;
  const cp = i => tv.getUint32(o + i * 4, true);
  const latin = new TextDecoder('windows-1252');

  const lines = [];
  let text = '', lead = 0, notBold = false, unsetBold = false, field = [];
  const para = fc => {
    const r = papAt(fc);
    let istd = 0;
    const p = { left: null, jc: null };
    if (r) {
      const bo = w[r.o + (r.crun + 1) * 4 + r.i * 13] * 2;
      if (bo) {
        let cb = w[r.o + bo], s = r.o + bo + 1;
        if (cb === 0) { cb = w[s] * 2; s++; } else cb = cb * 2 - 1;
        istd = w[s] | w[s + 1] << 8;
        paraProps(w, s + 2, s + cb, p);
      }
    }
    const st = style(istd);
    const t2 = text.replace(/\s+/g, ' ').trim();
    const bold = !notBold && (!unsetBold || st.bold);
    if (t2) lines.push({ x: ((p.left ?? st.left) + lead * 720) / 20, text: st.caps ? t2.toLocaleUpperCase('tr') : t2, center: (p.jc ?? st.jc) === 1, style: st.name, bold, para: true });
    text = ''; lead = 0; notBold = unsetBold = false;
  };
  for (let i = 0; i < n; i++) {
    const a = cp(i), b = Math.min(cp(i + 1), ccpText);
    if (a >= b) break;
    const raw = tv.getUint32(o + (n + 1) * 4 + i * 8 + 2, true), packed = !!(raw & 0x40000000);
    const fc0 = packed ? (raw & 0x3fffffff) / 2 : raw, step = packed ? 1 : 2;
    const chars = packed ? latin.decode(w.subarray(fc0, fc0 + b - a)) : String.fromCharCode(...new Uint16Array(w.buffer.slice(w.byteOffset + fc0, w.byteOffset + fc0 + (b - a) * 2)));
    let props = null, runEnd = -1;
    for (let k = 0; k < chars.length; k++) {
      const fc = fc0 + k * step;
      if (fc >= runEnd) {
        const run = chpAt(fc);
        runEnd = run ? new DataView(w.buffer, w.byteOffset + run.o, 512).getUint32(run.i * 4 + 4, true) : Infinity;
        props = { caps: false, bold: null };
        const bo = run ? w[run.o + (run.crun + 1) * 4 + run.i] * 2 : 0;
        if (bo) charProps(w, run.o + bo + 1, run.o + bo + 1 + w[run.o + bo], props);
      }
      const ch = chars[k];
      if (ch === '\x13') { field.push(true); continue; }
      if (ch === '\x14') { field[field.length - 1] = false; continue; }
      if (ch === '\x15') { field.pop(); continue; }
      if (field.at(-1)) continue;
      if (ch === '\r' || ch === '\x07') { para(fc); continue; }
      if (ch === '\t' && !text.trim()) { lead++; continue; }
      const c = ch === '\x0b' || ch === '\x0c' || ch === '\t' || ch === '\xa0' ? ' ' : ch === '\x1e' ? '-' : ch < ' ' ? '' : ch;
      if (c.trim()) { if (props.bold === false) notBold = true; else if (props.bold === null) unsetBold = true; }
      text += props.caps ? c.toLocaleUpperCase('tr') : c;
    }
  }
  if (text.trim()) para(-1);
  return [lines];
}
