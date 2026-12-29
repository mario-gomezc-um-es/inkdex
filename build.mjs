// build.mjs — builds index.html (one self-contained file) from src/.
// Usage: node build.mjs   (to rebuild the WebAssembly: ./build_wasm.sh)
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const b64 = (p) => fs.readFileSync(new URL(p, import.meta.url)).toString('base64');
const plain = (code) => code
  .replace(/^import .*? from .*?;\s*$/gm, '')
  .replace(/^export (?=(async )?(function|const|class|let))/gm, '');

const lib = ['src/fontdata.js', 'src/core.js', 'src/codec.js', 'src/calendar.js', 'src/pdf.js'].map((p) => plain(read(p))).join('\n');
const worker = plain(read('src/worker.js'));
const app = plain(read('src/i18n.js')) + '\n' + plain(read('src/datestamp.js')) + '\n' + plain(read('src/app.js'));
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');

let html = read('src/index.template.html');
// calendar thumbnails, the same pictures the plugin shows
const thumbs = Object.fromEntries(['days', 'months', 'weeks', 'latex', 'methods', 'dots', 'blocks']
  .map((k) => [k, 'data:image/png;base64,' + b64(`src/cal/cal-${k}.png`)]));
// the eight Computer Modern faces of the date designs (Ink Date's), subset to Latin with accents
const dateFonts = Object.fromEntries(['serif', 'serifBold', 'serifItalic', 'sans', 'sansBold', 'mono', 'monoBold', 'serifDisplayItalic']
  .map((k) => [k, 'data:font/woff2;base64,' + b64(`src/fonts/date/${k}.woff2`)]));
const fill = { DATEFONTS: JSON.stringify(dateFonts), CMUR: b64('src/fonts/CMU-Roman.otf'), CMUB: b64('src/fonts/CMU-Bold.otf'), CALTHUMBS: JSON.stringify(thumbs),
  LIB: safe(lib), WORKER: safe(JSON.stringify(worker)), WASM: b64('src/rle.wasm'), APP: safe(app) };
for (const [k, v] of Object.entries(fill)) html = html.split(`{{${k}}}`).join(v);
fs.writeFileSync(new URL('index.html', import.meta.url), html);
console.log(`index.html: ${(html.length / 1024).toFixed(0)} KB`);
