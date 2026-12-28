/*
 * codec.js — envoltorio del módulo WebAssembly (rle.c):
 * descompresión RATTA_RLE + compresión PackBits, sobre una memoria propia.
 */
import { deflate } from './core.js';

const BASE = 1 << 20; // deja el primer MB para la pila/datos del módulo
const PAGE = 65536;

export async function createCodec(wasmBytes) {
  const memory = new WebAssembly.Memory({ initial: 32 });
  const { instance } = await WebAssembly.instantiate(wasmBytes, { env: { memory } });
  const ex = instance.exports;
  let lutKey = null;
  let total = 0, LUT = BASE, DST = BASE + 1024, OUT = 0, SRC = 0;

  function ensure(bytes) {
    const need = Math.ceil(bytes / PAGE) - memory.buffer.byteLength / PAGE;
    if (need > 0) memory.grow(need);
  }
  function layout(pixels) {
    if (pixels === total) return;
    total = pixels;
    OUT = DST + total + 64;
    SRC = OUT + total + (total >> 7) + 256;
    // reserva de una vez el peor caso (RLE ≤ 2 bytes/píxel): así la memoria no crece
    // a mitad de página (crecer invalidaría las vistas JS sobre ella)
    ensure(SRC + 2 * total + 4096);
  }
  function setLut(lut) {
    if (lutKey === lut) return;
    new Int16Array(memory.buffer, LUT, 256).set(lut);
    lutKey = lut;
  }

  return {
    /** Búfer de salida dentro de la memoria wasm (se reutiliza en cada página). */
    dst(pixels) {
      layout(pixels);
      return new Uint8Array(memory.buffer, DST, total);
    },
    /** Misma firma que decodeRle de core.js, pero en WebAssembly. */
    decode(src, dst, lut, allBlank, overlay) {
      ensure(SRC + src.length + 64);
      setLut(lut);
      new Uint8Array(memory.buffer, SRC, src.length).set(src);
      return ex.decode(SRC, src.length, DST, dst.length, LUT, allBlank ? 1 : 0, overlay ? 1 : 0);
    },
    /** PackBits + Flate de la página actual → datos listos para el PDF. */
    /**
     * Vectoriza la página actual: devuelve el flujo de contenido PDF (comprimido)
     * con los trazos como rellenos de curvas, en coordenadas de píxel (y hacia abajo).
     */
    /** ink: { light, dark, black: [r,g,b] (0..1) | null } recolours the three ink grays. */
    async vectorizeCurrent(W, H, eps = 1, ink = null) {
      const CLS = SRC + 2 * total + 4096;
      const MASK = CLS + total;
      const VIS = MASK + total;
      let TOUT = (VIS + (W + 1) * H + 64) & ~3;
      let cap = 1 << 21;
      ensure(TOUT + cap * 4);
      ex.classify(DST, CLS, W, H);
      const parts = [`0.5 0 0 -0.5 0 ${H} cm\n`];
      const tones = [[1, 0xc9], [2, 0x9d], [3, 0]];
      for (const [level, gray] of tones) {
        let n;
        ex.mask_level(CLS, MASK, W, H, level);
        for (;;) {
          n = ex.trace(MASK, W, H, 1, VIS, TOUT, cap);
          if (n !== 0xffffffff) break;
          cap *= 2; ensure(TOUT + cap * 4);
        }
        if (!n) continue;
        const pts = new Int32Array(memory.buffer, TOUT, n);
        const col = ink && (level === 1 ? ink.light : level === 2 ? ink.dark : ink.black);
        const fill = col ? `${col.map((v) => +v.toFixed(3)).join(' ')} rg\n` : `${(gray / 255).toFixed(3)} g\n`;
        parts.push(fill, contoursToPath(pts, eps), "f\n");
      }
      return deflate(new TextEncoder().encode(parts.join('')));
    },
    async encodeCurrent() {
      const n = ex.packbits(DST, total, OUT);
      const packed = new Uint8Array(memory.buffer, OUT, n).slice();
      return deflate(packed);
    },
  };
}

const r1 = (v) => Math.round(v * 2); // medio píxel como unidad: números enteros y cortos

/** Contornos de esquinas → curvas suaves: cada esquina es el control de una
 *  curva entre los puntos medios de sus lados (como hace potrace a grandes rasgos). */
/** Douglas-Peucker sobre un contorno cerrado (las escaleras de píxeles se vuelven rectas). */
function simplify(xs, ys, eps) {
  const n = xs.length;
  if (n <= 4) return [...Array(n).keys()];
  // parte el contorno por el punto más lejano al primero
  let far = 0, fd = -1;
  for (let k = 1; k < n; k++) { const d = (xs[k] - xs[0]) ** 2 + (ys[k] - ys[0]) ** 2; if (d > fd) { fd = d; far = k; } }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const e2 = eps * eps;
  const stack = [[0, far], [far, n]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const bx = xs[b % n], by = ys[b % n], ax = xs[a], ay = ys[a];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
    let md = -1, mi = -1;
    for (let k = a + 1; k < b; k++) {
      const cr = (xs[k] - ax) * dy - (ys[k] - ay) * dx;
      const d = (cr * cr) / len2;
      if (d > md) { md = d; mi = k; }
    }
    if (md > e2) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  const out = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(k);
  return out;
}

export function contoursToPath(pts, eps = 0.75) {
  const out = [];
  let i = 0;
  while (i < pts.length) {
    const n0 = pts[i++];
    const base0 = i;
    i += 2 * n0;
    if (n0 < 3) continue;
    const xs = new Array(n0), ys = new Array(n0);
    for (let k = 0; k < n0; k++) { xs[k] = pts[base0 + 2 * k]; ys[k] = pts[base0 + 2 * k + 1]; }
    let area = 0;
    for (let k = 0, j = n0 - 1; k < n0; j = k++) area += (xs[j] + xs[k]) * (ys[j] - ys[k]);
    if (Math.abs(area) < 3) continue; // motas de 1 píxel
    const idx = simplify(xs, ys, eps);
    const n = idx.length;
    if (n < 3) continue;
    const X = (k) => xs[idx[k % n]], Y = (k) => ys[idx[k % n]];
    let px = (X(n - 1) + X(0)) / 2, py = (Y(n - 1) + Y(0)) / 2;
    let s = `${r1(px)} ${r1(py)} m`;
    for (let k = 0; k < n; k++) {
      const qx = X(k), qy = Y(k);
      const ex = (qx + X(k + 1)) / 2, ey = (qy + Y(k + 1)) / 2;
      s += ` ${r1(px + (2 / 3) * (qx - px))} ${r1(py + (2 / 3) * (qy - py))} ${r1(ex + (2 / 3) * (qx - ex))} ${r1(ey + (2 / 3) * (qy - ey))} ${r1(ex)} ${r1(ey)} c`;
      px = ex; py = ey;
    }
    out.push(s + ' h');
  }
  return out.join('\n') + '\n';
}

/** Versión sin WebAssembly (solo para pruebas y navegadores muy antiguos). */
export function packbitsJs(input) {
  const n = input.length;
  const out = new Uint8Array(n + (n >> 7) + 256);
  let i = 0, o = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && j - i < 128 && input[j] === input[i]) j++;
    if (j - i >= 2) { out[o++] = 257 - (j - i); out[o++] = input[i]; i = j; continue; }
    const start = i++;
    while (i < n && i - start < 128) {
      if (i + 2 < n && input[i] === input[i + 1] && input[i] === input[i + 2]) break;
      i++;
    }
    const len = i - start;
    out[o++] = len - 1;
    out.set(input.subarray(start, i), o); o += len;
  }
  out[o++] = 128;
  return out.subarray(0, o);
}

/**
 * Recortes de la página bajo los recuadros de título que se van a colorear
 * (gris/blanco, gris/negro, negro/blanco). En el PDF se dibujan encima con
 * una paleta propia, así el recuadro cambia de color y el resto no.
 * Devuelve [{x, y, w, h, style, data}] (data: PackBits + deflate).
 */
export async function titleOverlays(note, pageIndex, pixels, width, height, styles) {
  if (!styles || !styles.length || !note.titles) return [];
  const out = [];
  for (const t of note.titles) {
    if (t.page !== pageIndex || !styles.includes(t.style) || !t.rect) continue;
    const [rx, ry, rw, rh] = t.rect;
    const x0 = Math.max(0, rx), y0 = Math.max(0, ry);
    const x1 = Math.min(width, rx + rw), y1 = Math.min(height, ry + rh);
    const w = x1 - x0, h = y1 - y0;
    if (w < 2 || h < 2) continue;
    const crop = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) crop.set(pixels.subarray((y0 + y) * width + x0, (y0 + y) * width + x1), y * w);
    out.push({ x: x0, y: y0, w, h, style: t.style, data: await deflate(packbitsJs(crop)) });
  }
  return out;
}

