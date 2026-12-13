/*
 * worker.js — se ejecuta en varios hilos a la vez. Cada mensaje "page" dibuja
 * una página sin/con plantilla y la devuelve comprimida, lista para el PDF.
 * Depende de las funciones de core.js y codec.js (se concatenan delante).
 */
let codec = null;
const jobs = new Map();
let queue = Promise.resolve(); // una página a la vez por hilo: el búfer wasm es compartido

async function decodePng(bytes, w, h) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) {
    gray[p] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
  }
  return gray;
}

/** Reduce una imagen gris (media por áreas) a tw de ancho. */
function downscale(px, w, h, tw) {
  const th = Math.round((h * tw) / w);
  const out = new Uint8Array(tw * th);
  const fx = w / tw, fy = h / th;
  for (let y = 0; y < th; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      let sum = 0, n = 0;
      for (let yy = y0; yy < y1; yy += 2) { // una fila de cada dos: de sobra para una miniatura
        const row = yy * w;
        for (let xx = x0; xx < x1; xx++) { sum += px[row + xx]; n++; }
      }
      out[y * tw + x] = n ? sum / n : 255;
    }
  }
  return { width: tw, height: th, pixels: out };
}

async function handlePage(m) {
  const job = jobs.get(m.jobId);
  if (!job) return;
  try {
    const page = job.note.pages[m.index];
    const png = async (b, w, h) => (await decodePng(b, w, h)) || new Uint8Array(w * h).fill(255);
    const opts = { keepTemplate: job.keep, decodePng: png };
    if (codec) { opts.dst = codec.dst; opts.decode = codec.decode; }
    const r = await renderPage(job.reader, job.note, page, opts);
    // recortes para colorear los recuadros de título (antes de que el búfer se reutilice)
    const overlays = !m.thumb && job.hl.length ? await titleOverlays(job.note, m.index, r.pixels, r.width, r.height, job.hl) : [];
    if (m.thumb) {
      const t = downscale(r.pixels, r.width, r.height, m.thumb);
      postMessage({ type: 'thumb', jobId: m.jobId, index: m.index, width: t.width, height: t.height, pixels: t.pixels }, [t.pixels.buffer]);
      return;
    }
    if (job.vector && codec) {
      const data = await codec.vectorizeCurrent(r.width, r.height, 1, job.ink);
      postMessage({ type: 'page', jobId: m.jobId, index: m.index, width: r.width, height: r.height, vector: data, overlays }, [data.buffer, ...overlays.map((o) => o.data.buffer)]);
      return;
    }
    const data = codec ? await codec.encodeCurrent() : await deflate(packbitsJs(r.pixels));
    postMessage({ type: 'page', jobId: m.jobId, index: m.index, width: r.width, height: r.height, data, overlays }, [data.buffer, ...overlays.map((o) => o.data.buffer)]);
  } catch (err) {
    postMessage({ type: 'error', jobId: m.jobId, index: m.index, message: String((err && err.message) || err) });
  }
}

onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') {
    queue = queue.then(async () => {
      try { codec = m.wasm ? await createCodec(m.wasm) : null; } catch { codec = null; }
      postMessage({ type: 'ready', wasm: !!codec });
    });
  } else if (m.type === 'job') {
    jobs.set(m.jobId, { reader: blobReader(m.file), note: m.note, keep: m.keep, vector: !!m.vector, hl: m.hl || [], ink: m.ink || null });
  } else if (m.type === 'end') {
    jobs.delete(m.jobId);
  } else if (m.type === 'page') {
    queue = queue.then(() => handlePage(m));
  }
};
