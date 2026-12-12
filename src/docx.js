// Word .docx -> lines, in the same shape as pdf.js gives ({x, text}), as one page.
// x = left indent in points; center = centred paragraph. Reads the zip with the platform's DecompressionStream.

async function unzip(data, wanted) {
  const b = new Uint8Array(data), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = b.length - 22;
  while (eocd >= 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Word dosyası okunamadı.');
  const out = {};
  for (let i = 0, p = v.getUint32(eocd + 16, true), n = v.getUint16(eocd + 10, true); i < n; i++) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    if (wanted.includes(name)) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      let raw = b.subarray(start, start + size);
      if (method === 8) raw = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      out[name] = new TextDecoder().decode(raw);
    }
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

const attr = (xml, tag, name) => xml.match(new RegExp(`<w:${tag}\\b[^>]*\\bw:${name}="([^"]*)"`))?.[1];
const on = (xml, tag) => { const m = xml.match(new RegExp(`<w:${tag}\\b([^>]*)/?>`)); return !!m && !/w:val="(0|false|off)"/.test(m[1]); };
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// paragraph style id -> { left, center, caps, name }, following basedOn
function readStyles(xml = '') {
  const raw = new Map();
  for (const m of xml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const s = m[2], ppr = s.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] ?? '', rpr = s.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? '';
    raw.set(m[1], {
      base: attr(s, 'basedOn', 'val'), name: attr(s, 'name', 'val') ?? m[1],
      left: attr(ppr, 'ind', 'left') ?? attr(ppr, 'ind', 'start'), jc: attr(ppr, 'jc', 'val'),
      caps: /<w:caps\b/.test(rpr) ? on(rpr, 'caps') : undefined, bold: /<w:b\b/.test(rpr) ? on(rpr, 'b') : undefined,
    });
  }
  const done = new Map();
  const get = (id, depth = 0) => {
    if (!raw.has(id) || depth > 20) return { left: 0, center: false, caps: false, bold: false, name: '' };
    if (done.has(id)) return done.get(id);
    const s = raw.get(id), b = s.base ? get(s.base, depth + 1) : { left: 0, center: false, caps: false, bold: false };
    const r = { left: s.left != null ? +s.left : b.left, center: s.jc ? s.jc === 'center' : b.center, caps: s.caps ?? b.caps, bold: s.bold ?? b.bold, name: s.name };
    done.set(id, r);
    return r;
  };
  return get;
}

export async function extractDocx(data) {
  const f = await unzip(data, ['word/document.xml', 'word/styles.xml']);
  if (!f['word/document.xml']) throw new Error('Word dosyası okunamadı.');
  const style = readStyles(f['word/styles.xml']);
  const lines = [];
  for (const [p] of f['word/document.xml'].matchAll(/<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/g)) {
    const ppr = p.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] ?? '';
    const st = style(attr(ppr, 'pStyle', 'val') ?? 'Normal');
    const left = attr(ppr, 'ind', 'left') ?? attr(ppr, 'ind', 'start');
    const jc = attr(ppr, 'jc', 'val');
    let text = '', bold = true;
    for (const [r] of p.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g)) {
      const rpr = r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? '';
      const caps = /<w:caps\b/.test(rpr) ? on(rpr, 'caps') : st.caps;
      let t = '';
      for (const [, tag, body] of r.matchAll(/<w:(t|tab|br|cr)\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:t>)/g)) t += tag === 't' ? decode(body ?? '') : ' ';
      if (t.trim() && !(/<w:b\b/.test(rpr) ? on(rpr, 'b') : st.bold)) bold = false;
      text += caps ? t.toLocaleUpperCase('tr') : t;
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    lines.push({ x: (left != null ? +left : st.left) / 20, text, center: jc ? jc === 'center' : st.center, style: st.name, bold, para: true });
  }
  return [lines];
}
