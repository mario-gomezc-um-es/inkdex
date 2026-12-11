/*
 * core.js — lectura del formato .note y descompresión de páginas.
 * Sin DOM: se usa igual en el hilo principal, en los workers y en Node (tests).
 *
 * El formato .note se ha portado a partir de supernotelib (jya-dev/supernote-tool),
 * Copyright (c) 2020 jya, Apache License 2.0. Ver NOTICE.
 */

export const GRAY = Object.freeze({
  BLACK: 0x00, DARK_GRAY: 0x9d, GRAY: 0xc9, WHITE: 0xfe, TRANSPARENT: 0xff,
  DARK_GRAY_COMPAT: 0x30, GRAY_COMPAT: 0x50,
});

// Estilos de título (subrayados) tal y como los guarda el Supernote.
export const TITLE_STYLES = Object.freeze({
  STRIPES: '1000000',      // subrayado con rayas //////
  GRAY_WHITE: '1157254',   // fondo gris, letra blanca
  GRAY_BLACK: '1201000',   // fondo gris, letra negra
  BLACK_WHITE: '1000254',  // fondo negro, letra blanca
});

const LAYER_KEYS = ['MAINLAYER', 'LAYER1', 'LAYER2', 'LAYER3', 'BGLAYER'];
const SPECIAL_WHITE_STYLE_BLOCK_SIZE = 0x140e;
const utf8 = new TextDecoder('utf-8');
const latin1 = new TextDecoder('latin1');

/* ------------------------------------------------------------------ */
/* Lectores                                                            */
/* ------------------------------------------------------------------ */

/** Lector sobre un File/Blob del navegador: solo lee los trozos necesarios. */
export function blobReader(blob) {
  return {
    size: blob.size,
    async read(offset, length) {
      return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
    },
  };
}

/** Lector sobre bytes ya cargados en memoria. */
export function bytesReader(bytes) {
  return {
    size: bytes.length,
    async read(offset, length) { return bytes.subarray(offset, offset + length); },
  };
}

const u32 = (b, o = 0) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function readBlock(reader, address) {
  if (!address) return null;
  const len = u32(await reader.read(address, 4));
  return reader.read(address + 4, len);
}

async function readBlockLength(reader, address) {
  if (!address) return 0;
  return u32(await reader.read(address, 4));
}

/** "<KEY:VALUE><KEY:VALUE>..." → objeto; claves repetidas → array (igual que supernotelib). */
function parseParams(text) {
  const params = {};
  const re = /<([^:<>]+):(.*?)>/gs;
  let m;
  while ((m = re.exec(text)) !== null) {
    const key = m[1], value = m[2];
    if (Object.prototype.hasOwnProperty.call(params, key) && params[key]) {
      if (Array.isArray(params[key])) params[key].push(value);
      else params[key] = [params[key], value];
    } else {
      params[key] = value;
    }
  }
  return params;
}

async function readParams(reader, address) {
  const block = await readBlock(reader, address);
  return block ? parseParams(utf8.decode(block)) : {};
}

const asList = (v) => (Array.isArray(v) ? v : [v]);

/* ------------------------------------------------------------------ */
/* Lectura de metadatos                                                */
/* ------------------------------------------------------------------ */

export class UnsupportedFileError extends Error {}

/**
 * Lee la estructura del cuaderno (sin decodificar imágenes).
 * Devuelve un objeto plano que se puede enviar a un worker con postMessage.
 */
export async function parseNote(reader) {
  if (reader.size < 32) throw new UnsupportedFileError('archivo demasiado pequeño');
  const head = latin1.decode(await reader.read(0, 24));
  let format, signature;
  if (/^SN_FILE_VER_\d{8}$/.test(head.slice(4, 24))) {
    format = 'X'; signature = head.slice(4, 24);
  } else if (/^SN_FILE_ASA_\d{8}$/.test(head.slice(0, 20))) {
    format = 'ORIGINAL'; signature = head.slice(0, 20);
  } else {
    throw new UnsupportedFileError('no es un archivo .note de Supernote');
  }
  const fileType = head.slice(0, 4);
  if (format === 'X' && fileType !== 'note') {
    // .mark (anotaciones de PDF) u otros tipos: no soportados
    throw new UnsupportedFileError(`tipo de archivo no soportado: ${fileType}`);
  }

  const footerAddress = u32(await reader.read(reader.size - 4, 4));
  const footer = await readParams(reader, footerAddress);
  const header = await readParams(reader, parseInt(footer.FILE_FEATURE || '0', 10));

  const sigNum = parseInt(signature.slice(-8), 10);
  const highres = format === 'X' && sigNum >= 20230015;
  const isN5 = header.APPLY_EQUIPMENT === 'N5';
  const width = isN5 ? 1920 : 1404;
  const height = isN5 ? 2560 : 1872;

  const keys = Object.keys(footer);

  // --- páginas ---
  let pageAddresses;
  if (format === 'X') {
    pageAddresses = keys.filter((k) => k.startsWith('PAGE')).map((k) => parseInt(footer[k], 10));
  } else {
    pageAddresses = asList(footer.PAGE).map((a) => parseInt(a, 10));
  }
  const pages = await Promise.all(pageAddresses.map(async (addr, index) => {
    const info = await readParams(reader, addr);
    return buildPage(reader, info, index, format);
  }));

  // --- títulos ---
  const titles = [];
  if (format === 'X') {
    const titleEntries = [];
    for (const k of keys) {
      if (!k.startsWith('TITLE_')) continue;
      const page = parseInt(k.slice(6, 10), 10) - 1;
      for (const a of asList(footer[k])) titleEntries.push({ page, addr: parseInt(a, 10) });
    }
    const metas = await Promise.all(titleEntries.map((e) => readParams(reader, e.addr)));
    metas.forEach((md, i) => {
      const rectStr = md.TITLERECTORI || md.TITLERECT || '0,0,0,0';
      const [x, y, w, h] = rectStr.split(',').map((v) => parseInt(v, 10));
      titles.push({
        id: i,
        page: titleEntries[i].page,
        rect: [x, y, w, h],
        style: md.TITLESTYLE || '',
        protocol: md.TITLEPROTOCOL || 'RATTA_RLE',
        bitmap: parseInt(md.TITLEBITMAP || '0', 10),
      });
    });
  }

  // --- palabras clave ---
  const keywords = [];
  if (format === 'X') {
    const kwAddrs = [];
    for (const k of keys) {
      if (!k.startsWith('KEYWORD_')) continue;
      for (const a of asList(footer[k])) kwAddrs.push(parseInt(a, 10));
    }
    const metas = await Promise.all(kwAddrs.map((a) => readParams(reader, a)));
    for (const md of metas) {
      let text = '';
      try {
        const site = await readBlock(reader, parseInt(md.KEYWORDSITE || '0', 10));
        if (site) text = utf8.decode(site);
      } catch { /* sin texto */ }
      keywords.push({ page: parseInt(md.KEYWORDPAGE || '1', 10) - 1, text: text.trim() });
    }
  }

  // --- enlaces ---
  const links = [];
  if (format === 'X') {
    const linkEntries = [];
    for (const k of keys) {
      if (!k.startsWith('LINK')) continue;
      const page = parseInt(k.slice(6, 10), 10) - 1;
      for (const a of asList(footer[k])) linkEntries.push({ page, addr: parseInt(a, 10) });
    }
    const metas = await Promise.all(linkEntries.map((e) => readParams(reader, e.addr)));
    metas.forEach((md, i) => {
      const [l, t, w, h] = (md.LINKRECT || '0,0,0,0').split(',').map((v) => parseInt(v, 10));
      links.push({
        page: linkEntries[i].page,
        rect: [l, t, l + w, t + h],
        type: parseInt(md.LINKTYPE || '-1', 10),
        inout: parseInt(md.LINKINOUT || '0', 10),
        file: md.LINKFILE || '',
        fileId: md.LINKFILEID && md.LINKFILEID !== 'none' ? md.LINKFILEID : null,
        pageId: md.PAGEID && md.PAGEID !== 'none' ? md.PAGEID : null,
      });
    });
  }

  return {
    format, signature, sigNum, highres, fileType,
    width, height,
    fileId: header.FILE_ID || null,
    equipment: header.APPLY_EQUIPMENT || '',
    pages, titles, keywords, links,
  };
}

async function buildPage(reader, info, index, format) {
  const orientationRaw = info.ORIENTATION || '1000';
  const horizontal = orientationRaw === '1090' || orientationRaw === '1270';
  const fiveStar = info.FIVESTAR && info.FIVESTAR !== '0' && info.FIVESTAR !== 'none';
  const page = {
    index,
    pageId: info.PAGEID || null,
    style: info.PAGESTYLE || '',
    horizontal,
    star: !!fiveStar,
    layered: false,
    layers: [],
    order: [],
    visibility: {},
  };

  const layerKeys = Object.keys(info).filter((k) => LAYER_KEYS.includes(k));
  if (format === 'X' && layerKeys.length) {
    page.layered = true;
    const layerInfos = await Promise.all(layerKeys.map((k) => readParams(reader, parseInt(info[k], 10))));
    let mainVisited = false;
    for (const li of layerInfos) {
      let name = li.LAYERNAME || null;
      // Arreglo de supernotelib: un MAINLAYER duplicado es en realidad el fondo
      if (name === 'MAINLAYER') {
        if (mainVisited) name = 'BGLAYER'; else mainVisited = true;
      }
      const addr = parseInt(li.LAYERBITMAP || '0', 10);
      page.layers.push({
        name,
        protocol: li.LAYERPROTOCOL || 'RATTA_RLE',
        type: li.LAYERTYPE || '',
        addr,
        size: name === 'BGLAYER' ? await readBlockLength(reader, addr) : 0,
      });
    }
    page.order = (info.LAYERSEQ || '').split(',').filter(Boolean);
    page.visibility = layerVisibility(info, page.layers);
  } else {
    page.protocol = info.PROTOCOL || 'RATTA_RLE';
    page.dataAddr = parseInt(info.DATA || '0', 10);
  }
  return page;
}

function layerVisibility(info, layers) {
  const vis = {};
  let raw = info.LAYERINFO;
  if (!raw || raw === 'none') {
    for (const l of layers) if (l.name) vis[l.name] = l.type === 'MARK';
    return vis;
  }
  raw = raw.replaceAll('#', ':');
  let arr;
  try { arr = JSON.parse(raw); } catch {
    try { arr = JSON.parse(atob(raw)); } catch { arr = []; }
  }
  for (const l of arr) {
    const isBg = !!l.isBackgroundLayer;
    const id = l.layerId;
    if (isBg) vis.BGLAYER = !!l.isVisible;
    else if (id === 0) vis.MAINLAYER = !!l.isVisible;
    else vis['LAYER' + id] = !!l.isVisible;
  }
  if (vis.MAINLAYER === undefined) vis.MAINLAYER = true;
  return vis;
}

/* ------------------------------------------------------------------ */
/* Descompresión RATTA_RLE                                             */
/* ------------------------------------------------------------------ */

const LUT_CACHE = new Map();

/** Tabla código → gris (0..254) o -1 = transparente. */
export function rleLut(x2) {
  const key = x2 ? 'x2' : 'x';
  if (LUT_CACHE.has(key)) return LUT_CACHE.get(key);
  const lut = new Int16Array(256);
  for (let c = 0; c < 256; c++) lut[c] = c;  // X2: códigos desconocidos = gris de antialiasing
  lut[0xff] = -1;
  lut[0x61] = GRAY.BLACK;
  lut[0x62] = -1;
  lut[0x65] = GRAY.WHITE;
  lut[0x66] = GRAY.BLACK;
  if (x2) {
    lut[0x9d] = GRAY.DARK_GRAY; lut[0xc9] = GRAY.GRAY;
    lut[0x9e] = GRAY.DARK_GRAY; lut[0xca] = GRAY.GRAY;
    lut[0x63] = GRAY.DARK_GRAY_COMPAT; lut[0x64] = GRAY.GRAY_COMPAT;
  } else {
    lut[0x63] = GRAY.DARK_GRAY; lut[0x64] = GRAY.GRAY;
    lut[0x67] = GRAY.DARK_GRAY; lut[0x68] = GRAY.GRAY;
  }
  LUT_CACHE.set(key, lut);
  return lut;
}

/**
 * Descomprime un mapa de bits RATTA_RLE directamente sobre `dst`.
 *  - overlay = false: escribe todos los píxeles (transparente → blanco 255).
 *  - overlay = true : los píxeles transparentes no se tocan (capa encima de otra).
 * Devuelve el número de píxeles escritos/recorridos.
 */
export function decodeRle(src, dst, lut, allBlank = false, overlay = false) {
  const total = dst.length;
  const n = src.length - 1;
  const special = allBlank ? 0x400 : 0x4000;
  let pos = 0;
  let holdC = -1, holdL = 0;

  // Escribe una racha; inlined a mano en los casos calientes más abajo.
  const emit = (c, len) => {
    let end = pos + len;
    if (end > total) end = total;
    const v = lut[c];
    if (v >= 0) {
      if (end - pos > 24) dst.fill(v, pos, end);
      else for (let p = pos; p < end; p++) dst[p] = v;
    } else if (!overlay) {
      if (end - pos > 24) dst.fill(255, pos, end);
      else for (let p = pos; p < end; p++) dst[p] = 255;
    }
    pos = end;
  };

  for (let i = 0; i < n; i += 2) {
    const c = src[i];
    const l = src[i + 1];
    if (holdC >= 0) {
      const pc = holdC, pl = holdL;
      holdC = -1;
      if (c === pc) {
        emit(c, 1 + l + (((pl & 0x7f) + 1) << 7));
        continue;
      }
      emit(pc, ((pl & 0x7f) + 1) << 7);
    }
    if (l === 0xff) emit(c, special);
    else if (l & 0x80) { holdC = c; holdL = l; }
    else emit(c, l + 1);
  }
  if (holdC >= 0) {
    const gap = total - pos;
    for (let k = 7; k >= 0; k--) {
      const L = ((holdL & 0x7f) + 1) << k;
      if (L <= gap) { emit(holdC, L); break; }
    }
  }
  return pos;
}

/* ------------------------------------------------------------------ */
/* Descompresión SN_ASA_COMPRESS (Supernote A5 original)              */
/* ------------------------------------------------------------------ */

export async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
}

export async function deflate(bytes) {
  const cs = new CompressionStream('deflate');
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
  return new Uint8Array(out);
}

async function decodeAsaCompress(src, dst, width) {
  const raw = await inflate(src);
  const words = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
  const IW = 1404, IH = 1888; // tamaño interno: 1404 filas × 1888 columnas
  const outH = dst.length / width;
  for (let i = 0; i < outH; i++) {
    for (let j = 0; j < width; j++) {
      const v = words[(IW - 1 - j) * IH + i];
      let g;
      if (v === 0x0000) g = GRAY.BLACK;
      else if (v === 0xffff) g = GRAY.WHITE;
      else if (v === 0x2104) g = GRAY.DARK_GRAY;
      else if (v === 0xe1e2) g = GRAY.GRAY;
      else g = v & 0xff;
      dst[i * width + j] = g;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Renderizado de una página completa                                  */
/* ------------------------------------------------------------------ */

/**
 * Dibuja la página en escala de grises (1 byte por píxel).
 * @param reader   lector del archivo
 * @param note     resultado de parseNote
 * @param page     note.pages[i]
 * @param opts     { keepTemplate: boolean, decodePng?: async (bytes, w, h) => Uint8Array }
 */
export async function renderPage(reader, note, page, opts = {}) {
  const w = page.horizontal ? note.height : note.width;
  const h = page.horizontal ? note.width : note.height;
  // opts.dst: búfer de salida (p. ej. memoria WebAssembly); opts.decode: descompresor alternativo
  const dst = opts.dst ? opts.dst(w * h) : new Uint8Array(w * h);
  const decode = opts.decode || decodeRle;

  if (!page.layered) {
    const data = await readBlock(reader, page.dataAddr);
    if (page.protocol === 'SN_ASA_COMPRESS') await decodeAsaCompress(data, dst, w);
    else decode(data, dst, rleLut(note.highres), false, false);
    return { width: w, height: h, pixels: dst };
  }

  const byName = {};
  for (const l of page.layers) if (l.name) byName[l.name] = l;
  let drawn = false;
  const order = page.order.length ? page.order : ['MAINLAYER', 'BGLAYER'];
  for (let k = order.length - 1; k >= 0; k--) {
    const name = order[k];
    const isBg = name === 'BGLAYER';
    if (isBg && !opts.keepTemplate) continue;
    if (!page.visibility[name]) continue;
    const layer = byName[name];
    if (!layer || !layer.addr) continue;
    const data = await readBlock(reader, layer.addr);
    if (!data) continue;

    if (isBg && page.style.startsWith('user_')) {
      // Plantilla personalizada: se guarda como PNG
      if (!opts.decodePng) continue;
      const gray = await opts.decodePng(data, w, h); // Uint8Array w*h, 255 = blanco
      if (!drawn) dst.set(gray);
      else for (let p = 0; p < gray.length; p++) if (gray[p] !== 255) dst[p] = gray[p];
      drawn = true;
      continue;
    }
    const allBlank = isBg && page.style === 'style_white' && layer.size === SPECIAL_WHITE_STYLE_BLOCK_SIZE;
    if (layer.protocol !== 'RATTA_RLE') continue;
    decode(data, dst, rleLut(note.highres), allBlank, drawn);
    drawn = true;
  }
  if (!drawn) dst.fill(255);
  return { width: w, height: h, pixels: dst };
}

/** Descomprime la imagen manuscrita de un título (fondo → blanco). */
export async function renderTitle(reader, note, title) {
  const [, , w, h] = title.rect;
  if (!title.bitmap || w <= 0 || h <= 0) return null;
  const data = await readBlock(reader, title.bitmap);
  if (!data) return null;
  const dst = new Uint8Array(w * h);
  decodeRle(data, dst, rleLut(note.highres), false, false);
  return { width: w, height: h, pixels: dst };
}
