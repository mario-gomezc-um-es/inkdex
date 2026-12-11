import fs from 'node:fs';
import { parseNote, renderPage, renderTitle, bytesReader } from '../src/core.js';
const path = process.argv[2], refDir = process.argv[3];
let t = performance.now();
const bytes = new Uint8Array(fs.readFileSync(path));
console.log('read file ms', (performance.now() - t).toFixed(0));
const reader = bytesReader(bytes);
t = performance.now();
const note = await parseNote(reader);
console.log('parse ms', (performance.now() - t).toFixed(1), note.signature, note.width, note.height, 'pages', note.pages.length, 'titles', note.titles.length, 'stars', note.pages.filter(p => p.star).map(p => p.index + 1).join(','));
console.log('first titles', note.titles.slice(0, 3).map(t => [t.page, t.style, t.rect.join(',')]));
let bad = 0;
for (const keep of [false, true]) for (const i of [0, 1, 4, 38, 46, 87]) {
  const r = await renderPage(reader, note, note.pages[i], { keepTemplate: keep });
  const ref = fs.readFileSync(`${refDir}/p${i}_${keep ? 1 : 0}.gray`);
  let diff = 0; for (let p = 0; p < ref.length; p++) if (ref[p] !== r.pixels[p]) diff++;
  if (diff) bad++;
  console.log(`page ${i} keep=${keep} diffs=${diff}`);
}
for (let k = 0; k < 10; k++) {
  const r = await renderTitle(reader, note, note.titles[k]);
  const ref = fs.readFileSync(`${refDir}/t${k}.gray`);
  let diff = 0; for (let p = 0; p < ref.length; p++) if (ref[p] !== r.pixels[p]) diff++;
  if (diff) { bad++; console.log('title', k, 'diffs', diff); }
}
console.log(bad ? 'FAIL' : 'ALL IDENTICAL');
// timing: all pages
t = performance.now();
for (const p of note.pages) await renderPage(reader, note, p, { keepTemplate: false });
const dt = performance.now() - t;
console.log(`render all ${note.pages.length} pages: ${dt.toFixed(0)} ms (${(dt / note.pages.length).toFixed(1)} ms/page)`);
t = performance.now();
for (const p of note.pages) await renderPage(reader, note, p, { keepTemplate: true });
console.log(`with template: ${(performance.now() - t).toFixed(0)} ms`);
