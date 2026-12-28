// Web engine vs the plugin: builds a PDF with the web code from the same "key=value" options the
// plugin sends to its C core, so both can be compared.
// Usage: node test/parity.mjs NOTE.note out.pdf "key=value\nkey=value"
import fs from 'node:fs';
import { parseNote, bytesReader, renderPage, renderTitle, deflate } from '../src/core.js';
import { createCodec, packbitsJs, titleOverlays } from '../src/codec.js';
import { buildPdf, customHeadStyles, styleIndex, vectorInk } from '../src/pdf.js';
import { TITLE_STYLES } from '../src/core.js';

const [,, input, output, cfgText = ''] = process.argv;
const cfg = Object.fromEntries(cfgText.replace(/\\n/g, '\n').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1)]));
const get = (k, d) => (cfg[k] !== undefined ? cfg[k] : d);

const reader = bytesReader(new Uint8Array(fs.readFileSync(input)));
const note = await parseNote(reader);
const codec = await createCodec(fs.readFileSync(new URL('../src/rle.wasm', import.meta.url)));

// pages "1-10, 15, 30-"
let sel = note.pages.map((p) => p.index);
if (/\d/.test(get('pages', ''))) {
  const set = new Set();
  for (const part of get('pages').split(',')) {
    const m = part.trim().match(/^(\d*)\s*(-)?\s*(\d*)$/);
    if (!m) continue;
    const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : note.pages.length) : a;
    for (let k = Math.min(a, b); k <= Math.max(a, b) && k <= note.pages.length; k++) if (k >= 1) set.add(k - 1);
  }
  sel = [...set].sort((x, y) => x - y);
}
const outOf = new Map(sel.map((p, i) => [p, i]));
const fromOne = get('numberfrom', 'note') === 'one';

const colors = {
  ink: ['ink_black', 'ink_darkgray', 'ink_lightgray', 'ink_white'].map((k) => get(k, '') || null),
  box: [0, 1, 2, 3].map((i) => get(`head_box${i}`, '') || null),
  text: [0, 1, 2, 3].map((i) => get(`head_text${i}`, '') || null),
};
const CODES = [TITLE_STYLES.STRIPES, TITLE_STYLES.GRAY_WHITE, TITLE_STYLES.GRAY_BLACK, TITLE_STYLES.BLACK_WHITE];
const hl = customHeadStyles(colors).map((i) => CODES[i]);
const vector = get('strokes', 'image') === 'vector';
const ink = vectorInk(colors);

const pages = [];
for (const idx of sel) {
  const r = await renderPage(reader, note, note.pages[idx], { keepTemplate: get('keep', '0') === '1', dst: codec.dst, decode: codec.decode });
  const overlays = hl.length ? await titleOverlays(note, idx, r.pixels, r.width, r.height, hl) : [];
  const label = String(fromOne ? pages.length + 1 : idx + 1);
  const base = { width: r.width, height: r.height, label, pageId: note.pages[idx].pageId, overlays };
  if (vector) pages.push({ ...base, vector: await codec.vectorizeCurrent(r.width, r.height, 1, ink) });
  else pages.push({ ...base, image: { width: r.width, height: r.height, data: await codec.encodeCurrent(), filter: 'rlflate' } });
}

const levels = get('levels', '1,2,3,4').split(',').map(Number);
const include = get('include', '1,1,1,1').split(',').map((v) => v.trim() !== '0');
const heads = note.titles.filter((t) => include[styleIndex(t.style)] && outOf.has(t.page))
  .sort((a, b) => a.page - b.page || a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
const headings = [];
for (const t of heads) {
  const img = await renderTitle(reader, note, t);
  headings.push({ page: outOf.get(t.page), level: levels[styleIndex(t.style)], style: styleIndex(t.style), label: null,
    image: img ? { width: img.width, height: img.height, data: await deflate(packbitsJs(img.pixels)), filter: 'rlflate' } : null });
}
const cal = get('calendar', '');
const sizeKey = { xs: 'xs', s: 's', m: 'm', l: 'l' }[get('cal_size', 'm')] || 'm';
const parts = buildPdf({
  title: get('title', input.split('/').pop().replace(/\.note$/i, '')), subtitle: get('subtitle', ''),
  header: { font: get('font', 'helvetica'), titleSize: +get('titlesize', 88), subtitleSize: +get('subtitlesize', 48), align: get('align', 'center') },
  cover: get('cover', 'none') !== 'none' ? { style: get('cover'), date: get('date', '') } : null,
  numbering: get('numbering', 'none') !== 'none' ? { position: get('numbering') } : null,
  calendar: cal ? { place: cal, below: get('cal_start', 'new') === 'below', layout: get('cal_layout', 'days'), style: get('cal_style', 'latex'), size: sizeKey, titleSize: +get('cal_titlesize', 48) } : null,
  colors,
  pageWidth: note.width, pageHeight: note.height, pages, headings,
  stars: note.pages.filter((p) => p.star && outOf.has(p.index)).map((p) => outOf.get(p.index)),
  starsMode: get('stars', 'bookmarks'),
  keywords: note.keywords.filter((k) => outOf.has(k.page)).map((k) => ({ page: outOf.get(k.page), text: k.text })),
  links: [],
  labels: { index: 'Index', cover: 'Cover', headings: 'Headings', stars: 'Stars', keywords: 'Keywords', keyword: 'Keyword', pageShort: 'p.', page: 'Page', starsSection: 'Stars',
    calendar: 'Calendar', months: 'January,February,March,April,May,June,July,August,September,October,November,December'.split(','), weekdays: 'M,T,W,T,F,S,S'.split(',') },
  producer: 'Inkdex for Supernote',
});
fs.writeFileSync(output, Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))));
console.log('ok', output, pages.length, 'pages');
