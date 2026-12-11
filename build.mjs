// build.mjs — genera index.html (un único archivo autocontenido) a partir de src/.
// Uso: node build.mjs   (para recompilar el WebAssembly: ./build_wasm.sh)
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const b64 = (p) => fs.readFileSync(new URL(p, import.meta.url)).toString('base64');
const plain = (code) => code
  .replace(/^import .*? from .*?;\s*$/gm, '')
  .replace(/^export (?=(async )?(function|const|class|let))/gm, '');

const lib = ['src/fontdata.js', 'src/core.js', 'src/codec.js', 'src/pdf.js'].map((p) => plain(read(p))).join('\n');
const worker = plain(read('src/worker.js'));
const app = plain(read('src/i18n.js')) + '\n' + plain(read('src/app.js'));
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');

let html = read('src/index.template.html');
const fill = { CMUR: b64('src/fonts/CMU-Roman.otf'), CMUB: b64('src/fonts/CMU-Bold.otf'), FONT400: b64('src/fonts/schibsted-grotesk-latin-400-normal.woff2'), FONT700: b64('src/fonts/schibsted-grotesk-latin-700-normal.woff2'),
  LIB: safe(lib), WORKER: safe(JSON.stringify(worker)), WASM: b64('src/rle.wasm'), APP: safe(app) };
for (const [k, v] of Object.entries(fill)) html = html.split(`{{${k}}}`).join(v);
fs.writeFileSync(new URL('index.html', import.meta.url), html);
console.log(`index.html: ${(html.length / 1024).toFixed(0)} KB`);
