// Prueba de extremo a extremo en Node: .note → PDF con el mismo código que el navegador.
// Uso: node test/e2e.mjs MI.note salida.pdf [opciones JSON]
//   opciones: {"keep":true,"vector":true,"pages":"1-10","cover":"latex","numbering":"bottom-center",
//              "seq":true,"font":"latex","subtitle":"…","stars":"index"}
import fs from 'node:fs';
import { parseNote, bytesReader, renderPage, renderTitle, deflate } from '../src/core.js';
import { createCodec, packbitsJs } from '../src/codec.js';
import { buildPdf } from '../src/pdf.js';

const [,, input, output, json] = process.argv;
const o = json ? JSON.parse(json) : {};
const t0 = performance.now();
const reader = bytesReader(new Uint8Array(fs.readFileSync(input)));
const note = await parseNote(reader);
const codec = await createCodec(fs.readFileSync(new URL('../src/rle.wasm', import.meta.url)));

// selección de páginas "1-5, 9"
let sel = note.pages.map((p) => p.index);
if (o.pages) {
  sel = [];
  for (const part of o.pages.split(',')) {
    const [a, b] = part.split('-').map((x) => parseInt(x, 10));
    for (let k = a; k <= (b || a); k++) if (k >= 1 && k <= note.pages.length) sel.push(k - 1);
  }
}
const outOf = new Map(sel.map((p, i) => [p, i]));
const t1 = performance.now();
const pages = [];
for (const idx of sel) {
  const r = await renderPage(reader, note, note.pages[idx], { keepTemplate: !!o.keep, dst: codec.dst, decode: codec.decode });
  const label = String(o.seq ? pages.length + 1 : idx + 1);
  if (o.vector) pages.push({ width: r.width, height: r.height, label, vector: await codec.vectorizeCurrent(r.width, r.height) });
  else pages.push({ width: r.width, height: r.height, label, image: { width: r.width, height: r.height, data: await codec.encodeCurrent(), filter: 'rlflate' } });
}
const t2 = performance.now();
const LEVELS = { '1000000': 1, '1157254': 2, '1201000': 3, '1000254': 4 };
const headings = [];
for (const t of note.titles) {
  if (!outOf.has(t.page)) continue;
  const img = await renderTitle(reader, note, t);
  headings.push({ page: outOf.get(t.page), level: LEVELS[t.style] ?? 4, label: null,
    image: img ? { width: img.width, height: img.height, data: await deflate(packbitsJs(img.pixels)), filter: 'rlflate' } : null });
}
const parts = buildPdf({
  title: 'Teoría_FVV3', subtitle: o.subtitle || '',
  header: { font: o.font || 'helvetica' },
  cover: o.cover ? { style: o.cover, date: '11 de diciembre de 2026' } : null,
  numbering: o.numbering ? { position: o.numbering } : null,
  pageWidth: note.width, pageHeight: note.height, pages, headings,
  stars: note.pages.filter((p) => p.star && outOf.has(p.index)).map((p) => outOf.get(p.index)),
  starsMode: o.stars || 'bookmarks', keywords: [], links: [],
  labels: { index: 'Índice', cover: 'Portada', headings: 'Títulos', stars: 'Estrellas', keywords: 'Palabras clave', keyword: 'Palabra clave', pageShort: 'pág.', page: 'Página', starsSection: 'Estrellas' },
});
fs.writeFileSync(output, Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))));
const t3 = performance.now();
console.log(`parse ${(t1 - t0).toFixed(0)} ms · ${pages.length} páginas ${(t2 - t1).toFixed(0)} ms (${((t2 - t1) / pages.length).toFixed(1)} ms/pág, 1 hilo) · pdf ${(t3 - t2).toFixed(0)} ms · ${(fs.statSync(output).size / 1e6).toFixed(1)} MB`);
