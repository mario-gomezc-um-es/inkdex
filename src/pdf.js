/*
 * pdf.js — generador de PDF mínimo y rápido, sin dependencias.
 * Escribe: páginas con imagen en gris, páginas de índice (imágenes de los
 * títulos, números de página, líneas punteadas, enlaces), enlaces internos
 * y marcadores (outline) jerárquicos.
 */
import { FONT_WIDTHS, CP1252_EXTRA, EMBED_FONTS } from './fontdata.js';
import { TITLE_STYLES } from './core.js';

const enc = new TextEncoder();

/* --------------------------- utilidades de texto --------------------------- */

/** Unicode → byte WinAnsi (cp1252) o -1 si no existe. */
function winAnsiByte(cp) {
  if (cp >= 0x20 && cp <= 0x7e) return cp;
  if (cp >= 0xa0 && cp <= 0xff) return cp;
  return CP1252_EXTRA[cp] ?? -1;
}

/** Convierte texto a bytes WinAnsi; lo que no cabe pierde la tilde o pasa a '?'. */
export function toWinAnsi(text) {
  const out = [];
  for (const ch of text.normalize('NFC')) {
    let b = winAnsiByte(ch.codePointAt(0));
    if (b < 0) {
      const base = ch.normalize('NFKD').replace(/\p{M}/gu, '');
      const bytes = [...base].map((c) => winAnsiByte(c.codePointAt(0)));
      if (base && bytes.every((x) => x >= 0)) { out.push(...bytes); continue; }
      b = 0x3f; // '?'
    }
    out.push(b);
  }
  return out;
}

export function textWidth(bytes, size, font = 'Helvetica-Bold') {
  const table = FONT_WIDTHS[font] || FONT_WIDTHS['Helvetica-Bold'];
  let w = 0;
  for (const b of bytes) w += table[b - 32] ?? 556;
  return (w * size) / 1000;
}

function pdfLiteral(bytes) {
  let s = '(';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += '\\' + String.fromCharCode(b);
    else if (b < 0x20 || b > 0x7e) s += '\\' + b.toString(8).padStart(3, '0');
    else s += String.fromCharCode(b);
  }
  return s + ')';
}

/** Cadena de texto PDF en UTF-16BE (para marcadores y metadatos: admite cualquier carácter). */
function pdfTextString(text) {
  let hex = '<FEFF';
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      hex += (0xd800 + (v >> 10)).toString(16).padStart(4, '0');
      hex += (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
    } else {
      hex += cp.toString(16).padStart(4, '0');
    }
  }
  return hex.toUpperCase() + '>';
}

const num = (v) => (Math.round(v * 100) / 100).toString();

/* ------------------------------ escritor PDF ------------------------------- */

class PdfWriter {
  constructor() {
    this.parts = [];
    this.offset = 0;
    this.offsets = [0];
    this.count = 0;
    this.push(enc.encode('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'));
  }
  push(bytes) { this.parts.push(bytes); this.offset += bytes.length; }
  reserve() { this.count += 1; return this.count; }
  write(id, dict, stream) {
    this.offsets[id] = this.offset;
    if (stream) {
      this.push(enc.encode(`${id} 0 obj\n${dict.replace(/>>\s*$/, '')}/Length ${stream.length}>>\nstream\n`));
      this.push(stream);
      this.push(enc.encode('\nendstream\nendobj\n'));
    } else {
      this.push(enc.encode(`${id} 0 obj\n${dict}\nendobj\n`));
    }
  }
  add(dict, stream) { const id = this.reserve(); this.write(id, dict, stream); return id; }
  finish(rootId, infoId) {
    const xref = this.offset;
    let s = `xref\n0 ${this.count + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= this.count; i++) s += `${String(this.offsets[i] || 0).padStart(10, '0')} 00000 n \n`;
    s += `trailer\n<</Size ${this.count + 1}/Root ${rootId} 0 R/Info ${infoId} 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
    this.push(enc.encode(s));
    return this.parts;
  }
}

function imageDict(img, maskWhite = false, colorSpace = '/DeviceGray') {
  const filter = img.filter === 'rlflate' ? '[/FlateDecode/RunLengthDecode]' : '/FlateDecode';
  // /Mask [255 255]: los píxeles 255 (papel vacío) se vuelven transparentes y dejan ver la plantilla
  return `<</Type/XObject/Subtype/Image/Width ${img.width}/Height ${img.height}` +
    `/ColorSpace${colorSpace.startsWith('/') ? '' : ' '}${colorSpace}/BitsPerComponent 8/Filter${filter}${maskWhite ? '/Mask[255 255]' : ''}>>`;
}

/**
 * Paleta de 256 grises con algunos grises exactos de Supernote cambiados por
 * colores: las páginas siguen ocupando un byte por píxel y colorear no cuesta nada.
 * swaps: [[gris, 'rrggbb'], …]. Devuelve la referencia al espacio de color.
 */
function indexedColorSpace(w, swaps) {
  const pal = new Uint8Array(768);
  for (let v = 0; v < 256; v++) pal[v * 3] = pal[v * 3 + 1] = pal[v * 3 + 2] = v;
  for (const [v, hex] of swaps) {
    if (!hex) continue;
    for (let k = 0; k < 3; k++) pal[v * 3 + k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16);
  }
  const palId = w.add('<<>>', pal);
  return `${w.add(`[/Indexed/DeviceRGB 255 ${palId} 0 R]`)} 0 R`;
}
const HL_BACKGROUND = { [TITLE_STYLES.GRAY_WHITE]: 0x9d, [TITLE_STYLES.GRAY_BLACK]: 0xc9, [TITLE_STYLES.BLACK_WHITE]: 0x00 };

/* ------------------------------ maquetación -------------------------------- */

// Medidas para una página de 1920 px de ancho (Manta); se escalan para otros modelos.
const L = {
  MARGIN_X: 137, HEADER_TOP: 110, HEADER_SIZE: 88, FIRST_ROW_Y: 267,
  ROW_MIN_H: 170, ROW_PAD: 40, INDENT_STEP: 110, PAGENUM_SIZE: 44,
  PAGENUM_COL_W: 160, BOTTOM_MARGIN: 140, SECTION_SIZE: 60, STAR_TEXT_SIZE: 44,
};

function layoutIndex(rows, W, H, s, firstRowY) {
  const pages = [];
  let cur = [];
  let y = firstRowY;
  for (const r of rows) {
    let h, scale = 1;
    if (r.kind === 'heading') {
      const avail = W - 2 * L.MARGIN_X * s - L.PAGENUM_COL_W * s - (r.level - 1) * L.INDENT_STEP * s;
      const iw = r.image ? r.image.width : 0;
      const ih = r.image ? r.image.height : 50 * s;
      scale = iw ? Math.min(1, avail / iw) : 1;
      h = Math.max(L.ROW_MIN_H * s, ih * scale + 2 * L.ROW_PAD * s);
    } else {
      h = L.ROW_MIN_H * s;
    }
    if (y + h > H - L.BOTTOM_MARGIN * s && cur.length) {
      pages.push(cur); cur = []; y = L.HEADER_TOP * s;
    }
    cur.push({ ...r, y, h, scale });
    y += h;
  }
  if (cur.length || !pages.length) pages.push(cur);
  return pages;
}

function starPath(cx, cy, R) {
  const r = R * 0.45;
  let p = '';
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5; // PDF: el eje Y apunta hacia arriba
    const rad = i % 2 === 0 ? R : r;
    const x = cx + rad * Math.cos(a), y = cy + rad * Math.sin(a);
    p += `${num(x)} ${num(y)} ${i === 0 ? 'm' : 'l'}\n`;
  }
  return p + 'h\n';
}

/* -------------------------------- fuentes ---------------------------------- */

export const FONT_FAMILIES = {
  helvetica: { bold: 'Helvetica-Bold', regular: 'Helvetica', italic: 'Helvetica' },
  times: { bold: 'Times-Bold', regular: 'Times-Roman', italic: 'Times-Roman' },
  courier: { bold: 'Courier-Bold', regular: 'Courier', italic: 'Courier' },
  latex: { bold: 'CMU-Bold', regular: 'CMU-Roman', italic: 'CMU-Italic' }, // Computer Modern (LaTeX)
};

function b64bytes(b64) {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

/** Crea cada fuente una sola vez; las CMU se incrustan (CFF). */
class Fonts {
  constructor(w) { this.w = w; this.ids = new Map(); }
  id(name) {
    if (!this.ids.has(name)) this.ids.set(name, this.create(name));
    return this.ids.get(name);
  }
  create(name) {
    const e = EMBED_FONTS[name];
    if (!e) return this.w.add(`<</Type/Font/Subtype/Type1/BaseFont/${name}/Encoding/WinAnsiEncoding>>`);
    const ff = this.w.add('<</Subtype/Type1C>>', b64bytes(e.cff));
    const fd = this.w.add(`<</Type/FontDescriptor/FontName/${name}/Flags ${e.flags}/FontBBox[${e.bbox.join(' ')}]` +
      `/ItalicAngle ${e.italicAngle}/Ascent ${e.ascent}/Descent ${e.descent}/CapHeight ${e.capHeight}/StemV ${e.stemV}/FontFile3 ${ff} 0 R>>`);
    return this.w.add(`<</Type/Font/Subtype/Type1/BaseFont/${name}/FirstChar 32/LastChar 255` +
      `/Widths[${FONT_WIDTHS[name].join(' ')}]/Encoding/WinAnsiEncoding/FontDescriptor ${fd} 0 R>>`);
  }
}

/** Fuentes usadas en una página → nombres de recurso /F0, /F1… */
function pageFonts(fonts) {
  const used = new Map();
  return {
    ref(name) { if (!used.has(name)) used.set(name, `F${used.size}`); return used.get(name); },
    dict() { return [...used].map(([n, r]) => `/${r} ${fonts.id(n)} 0 R`).join(''); },
  };
}

/** Texto en una línea: x, baseline en coordenadas PDF. */
function textOp(pf, font, bytes, size, x, y, gray = 0) {
  return `BT /${pf.ref(font)} ${num(size)} Tf ${num(gray)} g ${num(x)} ${num(y)} Td ${pdfLiteral(bytes)} Tj ET\n`;
}

/** Parte un texto en líneas que quepan en maxW. */
function wrapText(text, font, size, maxW) {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (cur && textWidth(toWinAnsi(t), size, font) > maxW) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines.map((l) => toWinAnsi(l));
}

/* -------------------------------- portadas --------------------------------- */

function coverContent(style, info, W, H, pf) {
  const s = W / 1920;
  const x0 = 160 * s, maxW = W - 2 * x0;
  let c = '';
  const block = (lines, font, size, top, lh, align, gray) => {
    let y = top;
    for (const l of lines) {
      y += size * (y === top ? 0.8 : lh);
      const tw = textWidth(l, size, font);
      const x = align === 'center' ? (W - tw) / 2 : x0;
      c += textOp(pf, font, l, size, x, H - y, gray);
    }
    return y;
  };
  const fit = (text, font, size, minSize, maxLines) => {
    let sz = size, lines = wrapText(text, font, sz, maxW);
    while (lines.length > maxLines && sz > minSize) { sz -= 4 * s; lines = wrapText(text, font, sz, maxW); }
    return { sz, lines };
  };

  if (style === 'latex') {
    const F = FONT_FAMILIES.latex;
    const t = fit(info.title, F.regular, 104 * s, 56 * s, 3);
    let y = block(t.lines, F.regular, t.sz, H * 0.27, 1.22, 'center', 0);
    if (info.subtitle) y = block(wrapText(info.subtitle, F.regular, 58 * s, maxW), F.regular, 58 * s, y + 70 * s, 1.3, 'center', 0);
    if (info.date) block([toWinAnsi(info.date)], F.regular, 54 * s, y + 70 * s, 1.3, 'center', 0);
  } else if (style === 'block') {
    const F = FONT_FAMILIES.helvetica;
    const band = H * 0.5;
    c += `0 g 0 ${num(H - band)} ${num(W)} ${num(band)} re f\n`;
    const t = fit(info.title, F.bold, 128 * s, 60 * s, 4);
    const lh = 1.06;
    const top = band - 150 * s - t.sz * (0.8 + lh * (t.lines.length - 1));
    block(t.lines, F.bold, t.sz, top, lh, 'left', 1);
    if (info.subtitle) block(wrapText(info.subtitle, F.regular, 56 * s, maxW), F.regular, 56 * s, band + 90 * s, 1.3, 'left', 0);
    if (info.date) c += textOp(pf, F.regular, toWinAnsi(info.date), 38 * s, x0, 170 * s, 0.35);
  } else {
    // minimal
    const F = FONT_FAMILIES.helvetica;
    const ruleY = H * 0.4;
    c += `0 g ${num(x0)} ${num(H - ruleY - 12 * s)} ${num(150 * s)} ${num(12 * s)} re f\n`;
    const t = fit(info.title, F.bold, 124 * s, 60 * s, 4);
    let y = block(t.lines, F.bold, t.sz, ruleY + 70 * s, 1.06, 'left', 0);
    if (info.subtitle) y = block(wrapText(info.subtitle, F.regular, 54 * s, maxW), F.regular, 54 * s, y + 50 * s, 1.3, 'left', 0.35);
    if (info.date) c += textOp(pf, F.regular, toWinAnsi(info.date), 38 * s, x0, 170 * s, 0.35);
  }
  return c;
}

/* ------------------------------ PDF completo ------------------------------- */

/**
 * @param doc {
 *   title, subtitle, pageWidth, pageHeight,
 *   header: {font, titleSize, subtitleSize, align},
 *   cover: null | {style: 'minimal'|'latex'|'block', date},
 *   numbering: null | {position: 'bottom-center'|'bottom-corner'|'top-corner'},
 *   pages: [{width, height, label, image?:{…}, vector?: Uint8Array (flujo comprimido)}],
 *   headings: [{page (índice de salida), level 1..4, label|null, image|null}],
 *   stars: [índice de salida], starsMode: 'bookmarks'|'index'|'none',
 *   keywords: [{page, text}], links: [{page, rect, kind, target, uri}],
 *   template: null | imagen gris, labels: {...},
 *   colors: null | { ink: {dark, light} | null, hl: {código de estilo: 'rrggbb'} }
 *     (las páginas pueden traer overlays: [{x, y, w, h, style, data}])
 * }
 */
export function buildPdf(doc) {
  const w = new PdfWriter();
  const catalogId = w.reserve();
  const pagesId = w.reserve();
  const fonts = new Fonts(w);
  const lab = doc.labels;
  const W = doc.pageWidth, H = doc.pageHeight;
  const s = W / 1920;
  const labelOf = (p) => (doc.pages[p] && doc.pages[p].label) || String(p + 1);

  const hd = Object.assign({ font: 'helvetica', titleSize: L.HEADER_SIZE, subtitleSize: 48, align: 'center' }, doc.header || {});
  const fam = FONT_FAMILIES[hd.font] || FONT_FAMILIES.helvetica;
  const hasCover = !!(doc.cover && doc.cover.style);

  // Colores: tintas grises por paleta; recuadros de título con un recorte encima
  const colors = doc.colors || {};
  const pageCs = colors.ink ? indexedColorSpace(w, [[0x9d, colors.ink.dark], [0xc9, colors.ink.light]]) : '/DeviceGray';
  const hlCs = {};
  for (const [style, hex] of Object.entries(colors.hl || {})) {
    if (hex && style in HL_BACKGROUND) hlCs[style] = indexedColorSpace(w, [[HL_BACKGROUND[style], hex]]);
  }

  // Cabecera del índice: con portada, el índice se titula «Índice»
  const headTitle = hasCover ? lab.index : (doc.title || '');
  const headSub = hasCover ? '' : (doc.subtitle || '');
  const maxW = W - 2 * L.MARGIN_X * s;
  const titleBytes = toWinAnsi(headTitle.trim());
  const subBytes = toWinAnsi(headSub.trim());
  let titleFs = hd.titleSize * s;
  while (titleBytes.length && textWidth(titleBytes, titleFs, fam.bold) > maxW && titleFs > 24 * s) titleFs -= 2 * s;
  let subFs = hd.subtitleSize * s;
  while (subBytes.length && textWidth(subBytes, subFs, fam.regular) > maxW && subFs > 16 * s) subFs -= 2 * s;
  const headerItems = [];
  let baseline = L.HEADER_TOP * s;
  if (titleBytes.length) { baseline += titleFs * 0.85; headerItems.push([fam.bold, titleBytes, titleFs, baseline]); }
  if (subBytes.length) { baseline += titleBytes.length ? subFs * 1.45 : subFs * 0.85; headerItems.push([fam.regular, subBytes, subFs, baseline]); }
  const firstRowY = Math.max(baseline + 82 * s, L.HEADER_TOP * s);

  // Filas del índice
  const rows = doc.headings.map((h) => ({ kind: 'heading', ...h }));
  if (doc.starsMode === 'index' && doc.stars.length) {
    rows.push({ kind: 'section', text: lab.starsSection });
    for (const p of doc.stars) rows.push({ kind: 'star', page: p });
  }
  const indexLayout = rows.length ? layoutIndex(rows, W, H, s, firstRowY) : [];
  const nIndex = indexLayout.length;
  const nFront = (hasCover ? 1 : 0) + nIndex;
  const total = nFront + doc.pages.length;

  const pageIds = [];
  for (let i = 0; i < total; i++) pageIds.push(w.reserve());
  const noteRef = (p) => pageIds[nFront + p];
  const destFor = (p) => `[${noteRef(p)} 0 R/XYZ 0 ${doc.pages[p] ? doc.pages[p].height : H} 0]`;
  const writePage = (id, pw, ph, contentIds, res, annots) => {
    w.write(id, `<</Type/Page/Parent ${pagesId} 0 R/MediaBox[0 0 ${num(pw)} ${num(ph)}]/Resources${res}` +
      `/Contents${contentIds.length === 1 ? ` ${contentIds[0]} 0 R` : `[${contentIds.map((c) => `${c} 0 R`).join(' ')}]`}` +
      `${annots.length ? `/Annots[${annots.map((a) => `${a} 0 R`).join(' ')}]` : ''}>>`);
  };

  // ---- portada ----
  if (hasCover) {
    const pf = pageFonts(fonts);
    const c = coverContent(doc.cover.style, { title: doc.title || '', subtitle: doc.subtitle || '', date: doc.cover.date || '' }, W, H, pf);
    const cid = w.add('<<>>', enc.encode(c));
    writePage(pageIds[0], W, H, [cid], `<</Font<<${pf.dict()}>>>>`, []);
  }

  // ---- páginas de índice ----
  for (let k = 0; k < nIndex; k++) {
    const pf = pageFonts(fonts);
    const xobjs = [];
    const annots = [];
    let c = '';
    if (k === 0) {
      for (const [font, bytes, fs, bl] of headerItems) {
        const tw = textWidth(bytes, fs, font);
        const x = hd.align === 'left' ? L.MARGIN_X * s : (W - tw) / 2;
        c += textOp(pf, font, bytes, fs, x, H - bl, 0);
      }
    }
    for (const r of indexLayout[k]) {
      const { y, h } = r;
      const x0 = L.MARGIN_X * s, x1 = W - L.MARGIN_X * s;
      if (r.kind === 'heading') {
        const x = x0 + (r.level - 1) * L.INDENT_STEP * s;
        if (r.image) {
          const id = w.add(imageDict(r.image, false, pageCs), r.image.data);
          const name = `I${xobjs.length}`;
          xobjs.push(`/${name} ${id} 0 R`);
          const dw = r.image.width * r.scale, dh = r.image.height * r.scale;
          const iy = y + (h - dh) / 2;
          c += `q ${num(dw)} 0 0 ${num(dh)} ${num(x)} ${num(H - iy - dh)} cm /${name} Do Q\n`;
        }
        const nb = toWinAnsi(labelOf(r.page));
        const fs = L.PAGENUM_SIZE * s;
        c += textOp(pf, 'Helvetica-Bold', nb, fs, x1 - textWidth(nb, fs), H - (y + h / 2 + fs * 0.36));
      } else if (r.kind === 'section') {
        const fs = L.SECTION_SIZE * s;
        c += textOp(pf, 'Helvetica-Bold', toWinAnsi(r.text), fs, x0, H - (y + h / 2 + fs * 0.36));
      } else if (r.kind === 'star') {
        const R = 26 * s;
        c += `q 0 g\n${starPath(x0 + R, H - (y + h / 2), R)}f Q\n`;
        const fs = L.STAR_TEXT_SIZE * s;
        c += textOp(pf, 'Helvetica-Bold', toWinAnsi(`${lab.page} ${labelOf(r.page)}`), fs, x0 + 2 * R + 30 * s, H - (y + h / 2 + fs * 0.36));
      }
      if (r.kind !== 'section') {
        annots.push(w.add(`<</Type/Annot/Subtype/Link/Rect[${num(x0)} ${num(H - y - h)} ${num(x1)} ${num(H - y)}]/Border[0 0 0]/Dest${destFor(r.page)}>>`));
      }
      c += `q 0.45 G ${num(2.5 * s)} w [${num(5.5 * s)} ${num(5.5 * s)}] 0 d ${num(x0)} ${num(H - y - h)} m ${num(x1)} ${num(H - y - h)} l S Q\n`;
    }
    const cid = w.add('<<>>', enc.encode(c));
    writePage(pageIds[(hasCover ? 1 : 0) + k], W, H, [cid], `<</Font<<${pf.dict()}>>${xobjs.length ? `/XObject<<${xobjs.join('')}>>` : ''}>>`, annots);
  }

  // ---- páginas del cuaderno ----
  const linksByPage = new Map();
  for (const l of doc.links || []) {
    if (!linksByPage.has(l.page)) linksByPage.set(l.page, []);
    linksByPage.get(l.page).push(l);
  }
  const tplId = doc.template ? w.add(imageDict(doc.template), doc.template.data) : 0;
  const numFont = fam.regular;
  doc.pages.forEach((pg, i) => {
    const pf = pageFonts(fonts);
    const xo = [];
    let pre = '';
    if (tplId) { xo.push(`/T0 ${tplId} 0 R`); pre += `q ${pg.width} 0 0 ${pg.height} 0 0 cm /T0 Do Q\n`; }
    const contents = [];
    if (pg.vector) {
      contents.push(w.add('<<>>', enc.encode(pre + 'q\n')));
      contents.push(w.add('<</Filter/FlateDecode>>', pg.vector));
      pre = 'Q\n';
    } else {
      const imgId = w.add(imageDict(pg.image, !!tplId, pageCs), pg.image.data);
      xo.push(`/Im0 ${imgId} 0 R`);
      pre += `q ${pg.width} 0 0 ${pg.height} 0 0 cm /Im0 Do Q\n`;
    }
    (pg.overlays || []).forEach((o, k) => {
      if (!hlCs[o.style]) return;
      const id = w.add(imageDict({ width: o.w, height: o.h, filter: 'rlflate' }, false, hlCs[o.style]), o.data);
      xo.push(`/H${k} ${id} 0 R`);
      pre += `q ${o.w} 0 0 ${o.h} ${o.x} ${num(pg.height - o.y - o.h)} cm /H${k} Do Q\n`;
    });
    if (doc.numbering && doc.numbering.position) {
      const sp = pg.width / 1920;
      const nb = toWinAnsi(pg.label || String(i + 1));
      const fs = 38 * sp;
      const tw = textWidth(nb, fs, numFont);
      const pos = doc.numbering.position;
      const x = pos === 'bottom-center' ? (pg.width - tw) / 2 : pg.width - 110 * sp - tw;
      const y = pos === 'top-corner' ? pg.height - 70 * sp - fs * 0.75 : 70 * sp;
      pre += textOp(pf, numFont, nb, fs, x, y, 0.35);
    }
    if (pre) contents.push(w.add('<<>>', enc.encode(pre)));
    const annots = [];
    for (const l of linksByPage.get(i) || []) {
      const [a, t, b, bt] = l.rect;
      const rect = `[${a} ${pg.height - bt} ${b} ${pg.height - t}]`;
      if (l.kind === 'goto' && l.target >= 0 && l.target < doc.pages.length) {
        annots.push(w.add(`<</Type/Annot/Subtype/Link/Rect${rect}/Border[0 0 0]/Dest${destFor(l.target)}>>`));
      } else if (l.kind === 'uri' && l.uri) {
        const uri = l.uri.replace(/[()\\]/g, (m) => '\\' + m);
        annots.push(w.add(`<</Type/Annot/Subtype/Link/Rect${rect}/Border[0 0 0]/A<</S/URI/URI(${uri})>>>>`));
      }
    }
    const fontsDict = pf.dict();
    const res = `<<${xo.length ? `/XObject<<${xo.join('')}>>` : ''}${fontsDict ? `/Font<<${fontsDict}>>` : ''}>>`;
    writePage(pageIds[nFront + i], pg.width, pg.height, contents, res, annots);
  });

  w.write(pagesId, `<</Type/Pages/Kids[${pageIds.map((id) => `${id} 0 R`).join(' ')}]/Count ${total}>>`);

  // ---- etiquetas de página (lo que muestra el lector): i, ii… y luego la numeración elegida ----
  const nums = [];
  if (nFront) nums.push(`0<</S/r>>`);
  let prev = null;
  doc.pages.forEach((pg, i) => {
    const n = parseInt(pg.label, 10);
    if (!Number.isFinite(n)) return;
    if (prev === null || n !== prev + 1) nums.push(`${nFront + i}<</S/D/St ${n}>>`);
    prev = n;
  });

  // ---- marcadores ----
  const root = { children: [], open: true };
  const node = (title, dest, open = false) => ({ title, dest, open, children: [] });
  if (hasCover) root.children.push(node(doc.title || lab.cover, `[${pageIds[0]} 0 R/XYZ 0 ${H} 0]`));
  const firstIndex = pageIds[hasCover ? 1 : 0];
  if (nIndex) root.children.push(node(lab.index, `[${firstIndex} 0 R/XYZ 0 ${H} 0]`));
  if (doc.headings.length) {
    const group = node(`${lab.headings} (${doc.headings.length})`, `[${firstIndex} 0 R/XYZ 0 ${H} 0]`, true);
    const stack = [group];
    const counters = [0, 0, 0, 0];
    for (const h of doc.headings) {
      const depth = Math.min(h.level, stack.length); // el formato no permite saltar niveles
      counters[depth - 1] += 1;
      for (let j = depth; j < 4; j++) counters[j] = 0;
      const auto = `${counters.slice(0, depth).join('.')}  ·  ${lab.pageShort} ${labelOf(h.page)}`;
      const n = node(h.label && h.label.trim() ? h.label.trim() : auto, destFor(h.page));
      stack.length = depth;
      stack[depth - 1].children.push(n);
      stack.push(n);
    }
    root.children.push(group);
  }
  if (doc.starsMode !== 'none' && doc.stars.length) {
    const g = node(`${lab.stars} (${doc.stars.length})`, destFor(doc.stars[0]), false);
    for (const p of doc.stars) g.children.push(node(`★ ${lab.pageShort} ${labelOf(p)}`, destFor(p)));
    root.children.push(g);
  }
  if (doc.keywords && doc.keywords.length) {
    const g = node(`${lab.keywords} (${doc.keywords.length})`, destFor(doc.keywords[0].page), false);
    for (const kw of doc.keywords) g.children.push(node(`${kw.text || lab.keyword} · ${lab.pageShort} ${labelOf(kw.page)}`, destFor(kw.page)));
    root.children.push(g);
  }

  let outlinesId = 0;
  if (root.children.length) {
    outlinesId = w.reserve();
    const assign = (n) => { n.id = w.reserve(); n.children.forEach(assign); };
    root.children.forEach(assign);
    const visible = (n) => n.children.reduce((a, ch) => a + 1 + (ch.open ? visible(ch) : 0), 0);
    const emit = (n, parentId, prv, nxt) => {
      let d = `<</Title ${pdfTextString(n.title)}/Parent ${parentId} 0 R/Dest${n.dest}`;
      if (prv) d += `/Prev ${prv.id} 0 R`;
      if (nxt) d += `/Next ${nxt.id} 0 R`;
      if (n.children.length) {
        d += `/First ${n.children[0].id} 0 R/Last ${n.children[n.children.length - 1].id} 0 R`;
        d += `/Count ${n.open ? visible(n) : -n.children.length}`;
      }
      w.write(n.id, d + '>>');
      n.children.forEach((ch, i) => emit(ch, n.id, n.children[i - 1], n.children[i + 1]));
    };
    root.children.forEach((ch, i) => emit(ch, outlinesId, root.children[i - 1], root.children[i + 1]));
    w.write(outlinesId, `<</Type/Outlines/First ${root.children[0].id} 0 R/Last ${root.children[root.children.length - 1].id} 0 R/Count ${visible(root)}>>`);
  }

  w.write(catalogId, `<</Type/Catalog/Pages ${pagesId} 0 R${outlinesId ? `/Outlines ${outlinesId} 0 R/PageMode/UseOutlines` : ''}` +
    `${nums.length ? `/PageLabels<</Nums[${nums.join(' ')}]>>` : ''}/ViewerPreferences<</DisplayDocTitle true>>>>`);
  const infoId = w.add(`<</Title ${pdfTextString(doc.title || '')}${doc.subtitle ? `/Subject ${pdfTextString(doc.subtitle)}` : ''}/Producer ${pdfTextString(doc.producer || 'Inkdex')}>>`);
  return w.finish(catalogId, infoId);
}
