/*
 * app.js — interfaz. Depende de core.js, codec.js y pdf.js (cargados antes)
 * y de las constantes WORKER_SRC / WASM_B64 que inserta build.mjs.
 */
{
  /* ------------------------------ configuración ------------------------------ */
  // Rellena estos enlaces al publicar el proyecto (déjalos vacíos para ocultar el botón).
  const CONFIG = {
    github: 'https://github.com/mario-gomezc-um-es/inkdex',
    donate: 'https://ko-fi.com/mariogc',
  };

  // Los textos (I18N) y las cifras de rendimiento (PERF) están en i18n.js

  const store = {
    get(k, d) { try { const v = localStorage.getItem('inkdex.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('inkdex.' + k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
  };

  let lang = store.get('lang', (navigator.language || 'es').toLowerCase().startsWith('es') ? 'es' : 'en');
  const t = (key, ...args) => { const v = I18N[lang][key]; return typeof v === 'function' ? v(...args) : v; };

  /* ---------------------------------- estado ---------------------------------- */
  const STYLE_KEYS = [
    { key: 'STRIPES', code: TITLE_STYLES.STRIPES, label: 'styleStripes', cls: 's-stripes' },
    { key: 'GRAY_WHITE', code: TITLE_STYLES.GRAY_WHITE, label: 'styleGrayWhite', cls: 's-graywhite' },
    { key: 'GRAY_BLACK', code: TITLE_STYLES.GRAY_BLACK, label: 'styleGrayBlack', cls: 's-grayblack' },
    { key: 'BLACK_WHITE', code: TITLE_STYLES.BLACK_WHITE, label: 'styleBlackWhite', cls: 's-blackwhite' },
  ];
  const HEADER_DEFAULT = { font: 'helvetica', titleSize: 88, subtitleSize: 48, align: 'center' };
  const saved = store.get('settings', {});
  const settings = Object.assign({
    advanced: false,
    template: saved.keepTemplate ? 'keep' : 'remove', // remove | keep | custom
    stars: 'bookmarks',
    cover: 'none',           // none | minimal | latex | block
    coverDate: false,
    numbering: 'none',       // none | bottom-center | bottom-corner | top-corner
    numberFrom: 'note',      // note (como en el cuaderno) | one (desde 1)
    stroke: 'image',         // image | vector
    highlights: 'gray',      // gray | ocean | forest | coral | violet
    darkInk: 'gray',         // gray | blue | red | green | violet
    lightInk: 'gray',        // gray | sky | mint | pink | amber
    levels: { STRIPES: 1, GRAY_WHITE: 2, GRAY_BLACK: 3, BLACK_WHITE: 4 },
    include: { STRIPES: true, GRAY_WHITE: true, GRAY_BLACK: true, BLACK_WHITE: true },
  }, saved);
  settings.header = Object.assign({}, HEADER_DEFAULT, saved.header || {});
  if ((saved.v || 1) < 2) settings.coverDate = false; // desde v2 la fecha viene desactivada
  settings.v = 2;
  delete settings.keepTemplate;
  const saveSettings = () => store.set('settings', settings);

  // Colores del PDF. «gray» = sin tocar. Recuadros: [gris/blanco, gris/negro, negro/blanco]
  const HL_PRESETS = {
    gray: null,
    ocean: ['4f86f7', 'bcd4ff', '1d3b8f'],
    forest: ['3fae6a', 'c3ecd0', '1d6b3e'],
    coral: ['f07a5a', 'ffd6c7', 'a63d2a'],
    violet: ['9b6be8', 'e0d0ff', '5a33a0'],
  };
  const DARK_INKS = { gray: null, blue: '2f6fe4', red: 'd93b3b', green: '2a9d5c', violet: '7c4dd6' };
  const LIGHT_INKS = { gray: null, sky: '7fb6ff', mint: '6fd3a0', pink: 'ff9a9a', amber: 'ffc04d' };
  const rgb01 = (hex) => (hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) : null);
  /** Lo que necesitan los workers y el PDF para colorear, o null si todo va en gris. */
  function colorPlan() {
    const p = HL_PRESETS[settings.highlights] || null;
    const dark = DARK_INKS[settings.darkInk] || null, light = LIGHT_INKS[settings.lightInk] || null;
    if (!p && !dark && !light) return null;
    const hl = p ? { [TITLE_STYLES.GRAY_WHITE]: p[0], [TITLE_STYLES.GRAY_BLACK]: p[1], [TITLE_STYLES.BLACK_WHITE]: p[2] } : {};
    return {
      hl,
      hlStyles: Object.keys(hl),
      ink: dark || light ? { dark, light } : null,
      inkRgb: dark || light ? { dark: rgb01(dark), light: rgb01(light) } : null,
    };
  }

  // Ajustes que de verdad se aplican: lo avanzado solo cuenta con el modo avanzado activo
  const eff = {
    template: () => (settings.template === 'custom' && !settings.advanced ? 'remove' : settings.template),
    header: () => (settings.advanced ? settings.header : HEADER_DEFAULT),
  };

  // Plantilla propia (solo en memoria: no se guarda entre visitas)
  let customTpl = null; // { name, source: ImageBitmap|canvas, preview: dataURL, cache: Map }
  let customTplState = ''; // '', 'loading', 'error'

  const files = []; // { id, file, name, title, note, error, names: Map, status, result }
  let nextId = 1;

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ------------------------------ motor (workers) ----------------------------- */
  const WASM_BYTES = (() => {
    try { const bin = atob(WASM_B64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; } catch { return null; }
  })();

  const pool = {
    workers: [], ready: null, wasm: false, failed: false, jobs: new Map(),
    init() {
      if (this.ready) return this.ready;
      const n = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
      this.ready = new Promise((resolve) => {
        let pending = n;
        try {
          const libSrc = document.getElementById('lib-src').textContent;
          const url = URL.createObjectURL(new Blob([libSrc, '\n', WORKER_SRC], { type: 'text/javascript' }));
          for (let i = 0; i < n; i++) {
            const w = new Worker(url);
            w.busy = false;
            w.onmessage = (e) => {
              if (e.data.type === 'ready') { this.wasm = this.wasm || e.data.wasm; if (--pending === 0) resolve(); return; }
              this.onMessage(w, e.data);
            };
            w.onerror = () => { this.failed = true; if (--pending === 0) resolve(); };
            w.postMessage({ type: 'init', wasm: WASM_BYTES ? WASM_BYTES.slice() : null });
            this.workers.push(w);
          }
        } catch {
          this.failed = true; this.workers = []; resolve();
        }
        setTimeout(resolve, 4000);
      });
      return this.ready;
    },
    onMessage(w, m) {
      const job = this.jobs.get(m.jobId);
      w.busy = false;
      if (job) {
        if (m.type === 'error') job.onError(m);
        else job.onItem(m);
      }
      this.pumpAll();
    },
    pumpAll() { for (const j of this.jobs.values()) this.pump(j); },
    pump(job) {
      for (const w of this.workers) {
        if (w.busy || job.next >= job.list.length || job.failed || job.cancelled) continue;
        if (!job.sent.has(w)) {
          w.postMessage({ type: 'job', jobId: job.id, file: job.file, note: job.note, keep: job.keep, vector: job.vector, hl: job.hl, ink: job.ink });
          job.sent.add(w);
        }
        w.busy = true;
        w.postMessage({ type: 'page', jobId: job.id, index: job.list[job.next++], thumb: job.thumb || 0 });
      }
    },
    /**
     * Procesa las páginas `list` del cuaderno. onItem(mensaje) por cada una.
     * opts: { keep, vector, thumb (ancho de miniatura), hl (estilos a colorear), ink (colores para vectorial) }
     */
    async run(file, note, list, opts, onItem) {
      await this.init();
      if (!this.workers.length || this.failed) {
        // sin workers: en el hilo principal
        const reader = blobReader(file);
        for (const index of list) {
          const r = await renderPage(reader, note, note.pages[index], { keepTemplate: !!opts.keep });
          const overlays = await titleOverlays(note, index, r.pixels, r.width, r.height, opts.hl || []);
          onItem({ type: 'page', index, width: r.width, height: r.height, data: await deflate(packbitsJs(r.pixels)), pixels: r.pixels, overlays });
        }
        return;
      }
      return new Promise((resolve, reject) => {
        const job = { id: Math.random().toString(36).slice(2), file, note, list, keep: !!opts.keep, vector: !!opts.vector,
          hl: opts.hl || [], ink: opts.ink || null,
          thumb: opts.thumb || 0, next: 0, done: 0, sent: new Set(), failed: false, cancelled: false };
        const finish = () => {
          this.jobs.delete(job.id);
          for (const w of job.sent) w.postMessage({ type: 'end', jobId: job.id });
          this.pumpAll();
        };
        job.onItem = (m) => {
          if (!job.cancelled) onItem(m);
          if (++job.done === list.length) { finish(); resolve(); }
        };
        job.onError = (m) => { job.failed = true; finish(); reject(new Error(`p. ${m.index + 1}: ${m.message}`)); };
        job.cancel = () => { job.cancelled = true; finish(); resolve(); };
        if (opts.onJob) opts.onJob(job);
        if (!list.length) { finish(); resolve(); return; }
        this.jobs.set(job.id, job);
        this.pump(job);
      });
    },
  };

  /* --------------------------- títulos e índice ------------------------------- */
  const styleKeyOf = (code) => (STYLE_KEYS.find((s) => s.code === code) || STYLE_KEYS[3]).key;

  function includedHeadings(entry) {
    return entry.note.titles
      .filter((tt) => settings.include[styleKeyOf(tt.style)])
      .sort((a, b) => a.page - b.page || a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
  }

  function autoLabels(heads) {
    const counters = [0, 0, 0, 0];
    let prev = 0;
    return heads.map((h) => {
      const level = settings.levels[styleKeyOf(h.style)];
      const depth = Math.min(level, prev + 1);
      counters[depth - 1]++;
      for (let j = depth; j < 4; j++) counters[j] = 0;
      prev = depth;
      return t('autoLabel', counters.slice(0, depth).join('.'), h.page + 1);
    });
  }

  async function titlePixels(entry, title) {
    entry.titleCache = entry.titleCache || new Map();
    if (!entry.titleCache.has(title.id)) {
      entry.titleCache.set(title.id, renderTitle(blobReader(entry.file), entry.note, title).catch(() => null));
    }
    return entry.titleCache.get(title.id);
  }

  function grayToCanvas(img) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    const data = ctx.createImageData(img.width, img.height);
    const px = img.pixels;
    for (let i = 0, j = 0; i < px.length; i++, j += 4) {
      data.data[j] = data.data[j + 1] = data.data[j + 2] = px[i];
      data.data[j + 3] = px[i] === 255 ? 0 : 255;
    }
    ctx.putImageData(data, 0, 0);
    return c;
  }

  /* -------------------------------- conversión -------------------------------- */
  /** Páginas que se convierten (todas, salvo que el modo avanzado tenga una selección). */
  function selectedPages(entry) {
    const all = entry.note.pages.map((p) => p.index);
    if (!settings.advanced || !entry.selected) return all;
    return all.filter((i) => entry.selected.has(i));
  }

  function todayText() {
    try { return new Date().toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return ''; }
  }

  async function convert(entry) {
    if (!entry.note || entry.status === 'working') return;
    const list = selectedPages(entry);
    if (!list.length) { entry.error = t('errNoPages'); entry.status = 'ready'; renderFile(entry); return; }
    entry.status = 'working'; entry.error = null; entry.result = null; entry.staleNote = false;
    entry.progress = [0, list.length];
    renderFile(entry);
    const t0 = performance.now();
    try {
      const note = entry.note;
      const adv = settings.advanced;
      const tplMode = eff.template();
      const vector = adv && settings.stroke === 'vector';
      const template = tplMode === 'custom' && customTpl ? await customTemplateFor(note.width, note.height) : null;
      const outOf = new Map(list.map((p, i) => [p, i]));
      const fromOne = adv && settings.numberFrom === 'one';
      const pages = new Array(list.length);
      let done = 0;
      const colors = colorPlan();
      const runOpts = { keep: tplMode === 'keep', vector, hl: colors ? colors.hlStyles : [], ink: colors ? colors.inkRgb : null };
      await pool.run(entry.file, note, list, runOpts, (m) => {
        const i = outOf.get(m.index);
        const label = String(fromOne ? i + 1 : m.index + 1);
        const overlays = m.overlays || [];
        pages[i] = m.vector
          ? { width: m.width, height: m.height, label, vector: m.vector, overlays }
          : { width: m.width, height: m.height, label, image: { width: m.width, height: m.height, data: m.data, filter: 'rlflate' }, overlays };
        entry.progress = [++done, list.length];
        updateProgress(entry);
      });
      entry.progress = null; entry.building = true; updateProgress(entry);

      const heads = includedHeadings(entry).filter((h) => outOf.has(h.page));
      const headings = [];
      for (const h of heads) {
        const px = await titlePixels(entry, h);
        const image = px ? { width: px.width, height: px.height, data: await deflate(packbitsJs(px.pixels)), filter: 'rlflate' } : null;
        const custom = adv ? entry.names.get(h.id) : null;
        headings.push({ page: outOf.get(h.page), level: settings.levels[styleKeyOf(h.style)], label: custom && custom.trim() ? custom : null, image });
      }
      const pageIdx = new Map(note.pages.map((p, i) => [p.pageId, i]));
      const links = [];
      for (const l of note.links) {
        if (l.inout === 1 || !outOf.has(l.page)) continue;
        if (l.type === 0 && l.fileId === note.fileId && outOf.has(pageIdx.get(l.pageId))) links.push({ page: outOf.get(l.page), rect: l.rect, kind: 'goto', target: outOf.get(pageIdx.get(l.pageId)) });
        else if (l.type === 4) { try { links.push({ page: outOf.get(l.page), rect: l.rect, kind: 'uri', uri: atob(l.file) }); } catch { /* enlace ilegible */ } }
      }
      const parts = buildPdf({
        title: entry.title,
        subtitle: adv ? entry.subtitle || '' : '',
        header: eff.header(),
        cover: adv && settings.cover !== 'none' ? { style: settings.cover, date: settings.coverDate ? todayText() : '' } : null,
        numbering: adv && settings.numbering !== 'none' ? { position: settings.numbering } : null,
        template,
        colors: colors ? { hl: colors.hl, ink: colors.ink } : null,
        pageWidth: note.width, pageHeight: note.height,
        pages,
        headings,
        stars: note.pages.filter((p) => p.star && outOf.has(p.index)).map((p) => outOf.get(p.index)),
        starsMode: settings.stars,
        keywords: note.keywords.filter((k) => outOf.has(k.page)).map((k) => ({ page: outOf.get(k.page), text: k.text })),
        links,
        labels: t('pdfLabels'),
        producer: 'Inkdex',
      });
      const blob = new Blob(parts, { type: 'application/pdf' });
      entry.result = { blob, ms: performance.now() - t0, pages: list.length };
      entry.status = 'done';
    } catch (err) {
      entry.status = 'error';
      entry.error = t('errGeneric', err.message || String(err));
    }
    entry.building = false;
    renderFile(entry);
    renderGlobal();
  }


  /* ----------------------------- plantilla propia ----------------------------- */
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/';
  let pdfjsLib = null;
  async function loadPdfJs() {
    if (pdfjsLib) return pdfjsLib;
    const lib = await import(PDFJS + 'pdf.min.mjs');
    // El worker de pdf.js se ejecuta en este hilo (la página no puede crear workers de otro dominio)
    globalThis.pdfjsWorker = await import(PDFJS + 'pdf.worker.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    pdfjsLib = lib;
    return lib;
  }

  async function loadTemplateFile(file) {
    customTplState = 'loading'; customTpl = null; renderSettings();
    try {
      let source;
      const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
      if (isPdf) {
        const lib = await loadPdfJs();
        const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
        const page = await pdf.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 1920 / base.width });
        source = document.createElement('canvas');
        source.width = Math.round(vp.width); source.height = Math.round(vp.height);
        const ctx = source.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, source.width, source.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        pdf.destroy();
      } else {
        source = await createImageBitmap(file);
      }
      const pv = document.createElement('canvas');
      pv.width = 150; pv.height = 200;
      const pctx = pv.getContext('2d');
      pctx.fillStyle = '#fff'; pctx.fillRect(0, 0, 150, 200);
      pctx.drawImage(source, 0, 0, 150, 200);
      customTpl = { name: file.name, source, preview: pv.toDataURL('image/png'), cache: new Map() };
      customTplState = '';
    } catch {
      customTplState = 'error';
    }
    renderSettings();
    files.forEach((f) => { stale(f); if (f.pagesOpen) renderFile(f); else renderActions(f); });
  }

  /** Plantilla propia en gris, al tamaño de página del cuaderno, lista para el PDF. */
  async function customTemplateFor(w, h) {
    const key = `${w}x${h}`;
    if (!customTpl.cache.has(key)) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(customTpl.source, 0, 0, w, h);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      const gray = new Uint8Array(w * h);
      for (let i = 0, p = 0; p < gray.length; i += 4, p++) gray[p] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
      customTpl.cache.set(key, { width: w, height: h, data: await deflate(packbitsJs(gray)), filter: 'rlflate' });
    }
    return customTpl.cache.get(key);
  }

  /* ----------------------------- guardar archivos ----------------------------- */
  let downloadsNs;
  const downloadsReady = (async () => {
    try { if (window.claude && window.claude.use) downloadsNs = await window.claude.use('downloads'); } catch { downloadsNs = null; }
  })();

  async function saveFile(blob, filename) {
    if (window.claude && window.claude.use) {
      await Promise.race([downloadsReady, new Promise((r) => setTimeout(r, 1500))]);
      if (downloadsNs) {
        try { await downloadsNs.save({ filename, data: blob }); return true; } catch (e) {
          if (e && e.code === 'declined') return false;
        }
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }

  // ZIP sin compresión (los PDF ya van comprimidos)
  const CRC = (() => { const tb = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tb[n] = c >>> 0; } return tb; })();
  const crc32 = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  async function makeZip(items) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    const used = new Set();
    for (const it of items) {
      let name = it.name, k = 2;
      while (used.has(name)) name = it.name.replace(/\.pdf$/i, ` (${k++}).pdf`);
      used.add(name);
      const data = new Uint8Array(await it.blob.arrayBuffer());
      const nb = enc.encode(name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nb.length, true);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, offset, true);
      parts.push(new Uint8Array(lh.buffer), nb, data);
      central.push(new Uint8Array(ch.buffer), nb);
      offset += 30 + nb.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, items.length, true); end.setUint16(10, items.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }

  const pdfName = (entry) => entry.name.replace(/\.note$/i, '') + '.pdf';

  /* ---------------------------------- archivos -------------------------------- */
  async function addFiles(list) {
    for (const file of list) {
      const name = file.name.normalize('NFC');
      const entry = { id: nextId++, file, name, title: name.replace(/\.note$/i, ''), note: null, names: new Map(), status: 'reading', pagesOpen: true };
      files.push(entry);
      renderFiles();
      try {
        entry.note = await parseNote(blobReader(file));
        entry.status = 'ready';
        renderHeaderPreview();
      } catch (err) {
        entry.status = 'error';
        entry.error = err instanceof UnsupportedFileError || /note/i.test(String(err.message)) ? t('errNotNote') : t('errGeneric', err.message || String(err));
      }
      renderFile(entry);
      renderGlobal();
    }
    pool.init().then(renderEngine);
  }

  function parseNamesFile(text) {
    text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    let lines = text.split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.filter((l) => l.trim()).length <= 1) {
      const one = lines.find((l) => l.trim()) || '';
      lines = one.split(one.includes(';') && !one.includes(',') ? ';' : ',');
    }
    return lines.map((l) => l.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"'));
  }

  /* --------------------------------- pintado ---------------------------------- */
  function applyStaticText() {
    document.documentElement.lang = lang;
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
    for (const b of document.querySelectorAll('.lang button')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    const code = $('#link-code'), don = $('#link-donate');
    code.hidden = !CONFIG.github; don.hidden = !CONFIG.donate;
    if (CONFIG.github) code.href = CONFIG.github;
    if (CONFIG.donate) don.href = CONFIG.donate;
    $('#support-actions').hidden = !CONFIG.github && !CONFIG.donate;
  }

  const SEGS = [['cover', 'cover'], ['num', 'numbering'], ['numfrom', 'numberFrom'], ['stroke', 'stroke'],
    ['hl', 'highlights'], ['dink', 'darkInk'], ['link', 'lightInk']];

  function renderSettings() {
    document.documentElement.classList.toggle('is-adv', settings.advanced);
    const advBtn = $('#adv');
    advBtn.setAttribute('aria-checked', String(settings.advanced));
    const tpl = eff.template();
    for (const b of document.querySelectorAll('[data-tpl]')) b.setAttribute('aria-pressed', String(b.dataset.tpl === tpl));
    for (const b of document.querySelectorAll('[data-stars]')) b.setAttribute('aria-pressed', String(b.dataset.stars === settings.stars));
    const sheet = $('#sheet');
    sheet.classList.toggle('no-template', tpl !== 'keep');

    // plantilla propia
    const box = $('#tpl-custom');
    box.hidden = !(settings.advanced && settings.template === 'custom');
    const status = customTplState === 'loading' ? t('tplLoading') : customTplState === 'error' ? t('tplError') : (!customTpl ? t('tplNeedFile') : '');
    box.innerHTML = `
      ${customTpl ? `<div class="tpl-file"><img src="${customTpl.preview}" alt=""><span>${esc(customTpl.name)}</span></div>` : ''}
      <div class="row-actions">
        <label class="btn ${customTpl ? 'quiet' : 'primary'} file-btn">${esc(customTpl ? t('tplChange') : t('tplPick'))}<input type="file" id="tpl-file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" hidden></label>
        ${customTpl ? `<button type="button" class="btn quiet" data-tpl-drop>${esc(t('tplDrop'))}</button>` : ''}
      </div>
      ${status ? `<p class="hint strong" role="status">${esc(status)}</p>` : ''}
      <p class="hint">${esc(t('tplNote'))} ${esc(t('tplPdfNet'))}</p>`;

    // portada, numeración, trazo
    for (const [attr, key] of SEGS) for (const b of document.querySelectorAll(`[data-${attr}]`)) b.setAttribute('aria-pressed', String(b.getAttribute(`data-${attr}`) === settings[key]));
    const cbits = [];
    if (settings.highlights !== 'gray') cbits.push(t('hl' + settings.highlights[0].toUpperCase() + settings.highlights.slice(1)));
    if (settings.darkInk !== 'gray') cbits.push(t('ink' + settings.darkInk[0].toUpperCase() + settings.darkInk.slice(1)));
    if (settings.lightInk !== 'gray') cbits.push(t('ink' + settings.lightInk[0].toUpperCase() + settings.lightInk.slice(1)));
    $('#colors-badge').textContent = cbits.length ? '· ' + cbits.join(' · ') : '';
    $('#cover-date').checked = !!settings.coverDate;
    $('#cover-date').closest('label').hidden = settings.cover === 'none';
    for (const b of document.querySelectorAll('[data-numfrom]')) b.disabled = settings.numbering === 'none' && false;

    // cabecera del índice
    const hd = settings.header;
    for (const b of document.querySelectorAll('[data-font]')) b.setAttribute('aria-pressed', String(b.dataset.font === hd.font));
    for (const b of document.querySelectorAll('[data-align]')) b.setAttribute('aria-pressed', String(b.dataset.align === hd.align));
    $('#title-size').value = hd.titleSize; $('#title-size-v').textContent = hd.titleSize;
    $('#sub-size').value = hd.subtitleSize; $('#sub-size-v').textContent = hd.subtitleSize;
    renderHeaderPreview();
    const rows = [...STYLE_KEYS].sort((a, b) => settings.levels[a.key] - settings.levels[b.key] || STYLE_KEYS.indexOf(a) - STYLE_KEYS.indexOf(b));
    $('#ladder').innerHTML = rows.map((s) => {
      const lv = settings.levels[s.key];
      const on = settings.include[s.key];
      return `<li class="rung${on ? '' : ' off'}" style="--lv:${lv - 1}">
        <label class="check"><input type="checkbox" data-inc="${s.key}" ${on ? 'checked' : ''}><span class="sr">${esc(t('include'))}: ${esc(t(s.label))}</span></label>
        <span class="indent"><span class="chip ${s.cls}">${esc(t(s.label))}</span><span class="leader" aria-hidden="true"></span></span>
        <button class="icon" data-move="-1" data-key="${s.key}" aria-label="${esc(t('levelUp'))}: ${esc(t(s.label))}" ${lv <= 1 ? 'disabled' : ''}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5"/></svg></button>
        <button class="icon" data-move="1" data-key="${s.key}" aria-label="${esc(t('levelDown'))}: ${esc(t(s.label))} (${esc(t('level'))} ${lv})" ${lv >= 4 ? 'disabled' : ''}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5"/></svg></button>
      </li>`;
    }).join('');
  }

  const CSS_FONTS = { helvetica: 'Helvetica, Arial, sans-serif', times: '"Times New Roman", Times, serif', courier: '"Courier New", Courier, monospace', latex: '"CMU Serif", serif' };
  function renderHeaderPreview() {
    const hd = settings.header;
    const box = $('#hd-preview');
    const first = files.find((f) => f.note);
    const cover = settings.advanced && settings.cover !== 'none';
    const title = cover ? t('pdfLabels').index : first ? first.title : t('previewTitle');
    const sub = cover ? '' : first && first.subtitle ? first.subtitle : t('previewSub');
    // el recuadro representa el ancho de la página: 1920 px → su ancho en pantalla
    const scale = box.clientWidth ? box.clientWidth / 1920 : 0.2;
    box.style.textAlign = hd.align === 'left' ? 'left' : 'center';
    box.style.fontFamily = CSS_FONTS[hd.font];
    box.innerHTML = `<b style="font-size:${Math.max(9, hd.titleSize * scale)}px">${esc(title)}</b><span style="font-size:${Math.max(7, hd.subtitleSize * scale)}px">${esc(sub)}</span>`;
  }

  function renderEngine() {
    $('#engine').textContent = pool.ready ? (pool.wasm ? t('engineWasm') : t('engineJs')) : '';
  }

  function renderFiles() {
    const list = $('#files');
    list.innerHTML = files.length ? "" : `<li class="empty">${esc(t("filesEmpty"))}</li>`;
    for (const f of files) {
      const li = document.createElement('li');
      li.className = 'file';
      li.id = 'file-' + f.id;
      list.appendChild(li);
      renderFile(f);
    }
    renderGlobal();
  }

  function actionsHtml(entry) {
    let html = '';
    const n = entry.note;
    if (n && entry.status !== 'working' && entry.status !== 'reading') {
      html += `<button class="btn${entry.status === 'done' ? ' quiet' : ' primary'}" data-act="convert">${esc(t('convert'))}</button>`;
    }
    if (entry.status === 'done') {
      html += `<button class="btn primary" data-act="download">${esc(t('download'))}</button>
        <button class="btn quiet" data-act="open">${esc(t('openPdf'))}</button>
        <span class="meta-done">${esc(t('done', (entry.result.ms / 1000).toLocaleString(lang, { maximumFractionDigits: 1 }), (entry.result.blob.size / 1e6).toLocaleString(lang, { maximumFractionDigits: 1 })))}</span>`;
    } else if (entry.staleNote) {
      html += `<span class="meta-done">${esc(t('stale'))}</span>`;
    }
    return html;
  }

  /* ----------------------- selección de páginas y miniaturas ----------------------- */
  const selectedCount = (entry) => (entry.selected ? entry.selected.size : entry.note.pages.length);
  const isSel = (entry, i) => !entry.selected || entry.selected.has(i);

  function formatRanges(entry) {
    if (!entry.note) return '';
    const n = entry.note.pages.length;
    if (!entry.selected) return `1-${n}`;
    const idx = [...entry.selected].sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < idx.length; i++) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
      out.push(i === j ? `${idx[i] + 1}` : `${idx[i] + 1}-${idx[j] + 1}`);
      i = j;
    }
    return out.join(', ');
  }

  /** "1-10, 15, 20-" → conjunto de índices (lo que no se entiende se ignora). */
  function parseRanges(text, n) {
    const set = new Set();
    const clean = text.replace(/\s*[-–]\s*/g, '-');
    for (const tok of clean.split(/[,;\s]+/)) {
      const m = tok.match(/^(\d*)-(\d*)$/) || tok.match(/^(\d+)$/);
      if (!m) continue;
      let a, b;
      if (m.length === 2) { a = b = parseInt(m[1], 10); } else { a = m[1] ? parseInt(m[1], 10) : 1; b = m[2] ? parseInt(m[2], 10) : n; }
      if (a > b) [a, b] = [b, a];
      for (let k = Math.max(1, a); k <= Math.min(n, b); k++) set.add(k - 1);
    }
    return set;
  }

  function applyRange(entry) {
    const input = $('#file-' + entry.id + ' [data-act="range"]');
    if (!input) return;
    const set = parseRanges(input.value, entry.note.pages.length);
    entry.selected = set.size === entry.note.pages.length ? null : set;
    afterSelection(entry);
  }

  function afterSelection(entry) {
    stale(entry);
    const li = $('#file-' + entry.id);
    if (!li) return;
    for (const b of li.querySelectorAll('.pg')) b.setAttribute('aria-pressed', String(isSel(entry, Number(b.dataset.pg))));
    const c = li.querySelector('.pages .count');
    if (c) c.textContent = t('pagesCount', selectedCount(entry), entry.note.pages.length);
    const input = li.querySelector('[data-act="range"]');
    if (input && document.activeElement !== input) input.value = formatRanges(entry);
    renderActions(entry);
  }

  function onThumbClick(btn, e) {
    const li = btn.closest('.file');
    const entry = li && files.find((f) => 'file-' + f.id === li.id);
    if (!entry) return;
    const i = Number(btn.dataset.pg);
    if (e.target.closest('.zoom')) { openViewer(entry, i); return; }
    if (!entry.selected) entry.selected = new Set(entry.note.pages.map((p) => p.index));
    const on = !entry.selected.has(i);
    if (e.shiftKey && entry.lastPg !== undefined) {
      const [a, b] = entry.lastPg < i ? [entry.lastPg, i] : [i, entry.lastPg];
      for (let k = a; k <= b; k++) { if (on) entry.selected.add(k); else entry.selected.delete(k); }
    } else if (on) entry.selected.add(i); else entry.selected.delete(i);
    entry.lastPg = i;
    if (entry.selected.size === entry.note.pages.length) entry.selected = null;
    afterSelection(entry);
  }

  function thumbKey() { const m = eff.template(); return m + (m === 'custom' && customTpl ? customTpl.name : ''); }

  function drawGray(canvas, img) {
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(img.width, img.height);
    for (let i = 0, j = 0; i < img.pixels.length; i++, j += 4) {
      data.data[j] = data.data[j + 1] = data.data[j + 2] = img.pixels[i];
      data.data[j + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    if (eff.template() === 'custom' && customTpl) {
      // la plantilla propia se ve debajo, igual que en el PDF
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(customTpl.source, 0, 0, img.width, img.height);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  async function fillThumbs(entry, det) {
    const grid = det.querySelector('.thumbs');
    const n = entry.note.pages.length;
    grid.innerHTML = entry.note.pages.map((p) => `<button type="button" class="pg" data-pg="${p.index}" aria-pressed="${isSel(entry, p.index)}" aria-label="${esc(t('pageN', p.index + 1))}">
        <span class="ph"></span><span class="num">${p.index + 1}</span>
        <span class="zoom" role="img" aria-label="${esc(t('viewPage', p.index + 1))}"><svg viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5 17 17"/></svg></span>
      </button>`).join('');
    const key = thumbKey();
    if (!entry.thumbs || entry.thumbs.key !== key) entry.thumbs = { key, map: new Map(), running: false };
    const put = (i, img) => {
      const slot = grid.querySelector(`.pg[data-pg="${i}"] .ph`);
      if (!slot) return;
      const c = document.createElement('canvas');
      drawGray(c, img);
      slot.replaceWith(c);
    };
    for (const [i, img] of entry.thumbs.map) put(i, img);
    const missing = entry.note.pages.map((p) => p.index).filter((i) => !entry.thumbs.map.has(i));
    if (!missing.length || entry.thumbs.running) return;
    const th = entry.thumbs;
    th.running = true;
    try {
      await pool.run(entry.file, entry.note, missing, { keep: eff.template() === 'keep', thumb: 150 }, (m) => {
        const img = m.pixels && m.width <= 150 ? { width: m.width, height: m.height, pixels: m.pixels } : null;
        if (!img) return;
        th.map.set(m.index, img);
        if (entry.thumbs === th) {
          const g = $('#file-' + entry.id + ' details.pages[open] .thumbs');
          if (g) { const slot = g.querySelector(`.pg[data-pg="${m.index}"] .ph`); if (slot) { const c = document.createElement('canvas'); drawGray(c, img); slot.replaceWith(c); } }
        }
      });
    } catch { /* miniaturas opcionales */ }
    th.running = false;
    void n;
  }

  let viewerState = null;
  async function openViewer(entry, i) {
    const dlg = $('#viewer');
    viewerState = { entry, i };
    if (!dlg.open) { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } }
    await showViewerPage();
  }
  function viewerStep(d) {
    if (!viewerState) return;
    const n = viewerState.entry.note.pages.length;
    viewerState.i = Math.max(0, Math.min(n - 1, viewerState.i + d));
    showViewerPage();
  }
  async function showViewerPage() {
    const { entry, i } = viewerState;
    const n = entry.note.pages.length;
    $('#viewer-title').textContent = `${t('pageN', i + 1)} / ${n}`;
    $('#v-prev').disabled = i <= 0; $('#v-next').disabled = i >= n - 1;
    $('#v-prev').setAttribute('aria-label', t('prev')); $('#v-next').setAttribute('aria-label', t('next')); $('#v-close').setAttribute('aria-label', t('close'));
    const box = $('#v-img');
    box.innerHTML = '<div class="bar indeterminate" style="width:60%"><span></span></div>';
    const want = i;
    await pool.run(entry.file, entry.note, [i], { keep: eff.template() === 'keep', thumb: 960 }, (m) => {
      if (!viewerState || viewerState.i !== want || !m.pixels) return;
      const c = document.createElement('canvas');
      drawGray(c, { width: m.width, height: m.height, pixels: m.pixels });
      box.innerHTML = ''; box.appendChild(c);
    });
  }
  document.addEventListener('keydown', (e) => {
    if (!$('#viewer').open) return;
    if (e.key === 'ArrowLeft') viewerStep(-1);
    else if (e.key === 'ArrowRight') viewerStep(1);
  });

  function renderActions(entry) {
    const box = $('#file-' + entry.id + ' .actions');
    if (box) box.innerHTML = actionsHtml(entry);
    renderGlobal();
  }

  /** Un PDF ya creado deja de valer si cambian los ajustes, el título o los nombres. */
  function stale(entry) {
    if (entry.status !== 'done') return;
    entry.status = 'ready';
    entry.result = null;
    entry.staleNote = true;
  }

  function renderFile(entry) {
    const li = $('#file-' + entry.id);
    if (!li) return;
    const n = entry.note;
    const heads = n ? includedHeadings(entry) : [];
    const stars = n ? n.pages.filter((p) => p.star).length : 0;
    const actions = actionsHtml(entry);
    li.innerHTML = `
      <div class="file-head">
        <div class="file-name">${esc(entry.name)}</div>
        <button class="icon remove" data-act="remove" aria-label="${esc(t('remove'))}: ${esc(entry.name)}">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15"/></svg></button>
      </div>
      ${n ? `<ul class="stats">
          <li>${esc(t('pages', n.pages.length))}</li>
          <li>${esc(t('headings', n.titles.length))}</li>
          <li>${esc(t('starsCount', stars))}</li>
        </ul>
        <div class="fields">
          <label class="field"><span>${esc(t('titleLabel'))}</span>
            <input type="text" data-act="title" value="${esc(entry.title)}" spellcheck="false"></label>
          <label class="field adv"><span>${esc(t('subtitleLabel'))}</span>
            <input type="text" data-act="subtitle" value="${esc(entry.subtitle || '')}" placeholder="${esc(t('subtitlePh'))}" spellcheck="false"></label>
        </div>
        <details class="pages adv"${entry.pagesOpen ? ' open' : ''}>
          <summary>${esc(t('pagesTitle'))} <span class="count">${esc(t('pagesCount', selectedCount(entry), n.pages.length))}</span></summary>
          <p class="hint">${esc(t('pagesHint'))}</p>
          <div class="range-row">
            <input type="text" data-act="range" value="${esc(formatRanges(entry))}" placeholder="${esc(t('rangePh'))}" aria-label="${esc(t('range'))}" spellcheck="false" inputmode="numeric">
            <button class="btn quiet" data-act="range-apply">${esc(t('apply'))}</button>
            <button class="btn quiet" data-act="sel-all">${esc(t('all'))}</button>
            <button class="btn quiet" data-act="sel-none">${esc(t('none'))}</button>
          </div>
          <div class="thumbs"></div>
        </details>
        ${heads.length ? `<details class="names adv"${entry.namesOpen ? ' open' : ''}>
          <summary>${esc(t('names'))} <span class="count">${entry.names.size ? `${entry.names.size} / ` : ''}${heads.length}</span></summary>
          <div class="howto">
            <p>${esc(t('namesHow'))}</p>
            <p class="ex-label">${esc(t('namesExampleLabel'))}</p>
            <pre class="example">${esc(t('namesExample'))}</pre>
            <p>${esc(t('namesTips'))}</p>
          </div>
          <div class="row-actions">
            <label class="btn primary file-btn">${esc(t('uploadNames'))}<input type="file" accept=".txt,.csv,.tsv,text/plain,text/csv" data-act="import" hidden></label>
            <button class="btn quiet" data-act="export">${esc(t('downloadList'))}</button>
            <button class="btn quiet" data-act="clear">${esc(t('clearNames'))}</button>
          </div>
          <p class="notice" role="status">${esc(entry.namesNotice || '')}</p>
          <ol class="name-list"></ol>
        </details>` : ''}` : ''}
      ${entry.status === 'reading' ? '<div class="bar indeterminate"><span></span></div>' : ''}
      <div class="progress" ${entry.status === 'working' ? '' : 'hidden'}><div class="bar"><span></span></div><span class="ptext"></span></div>
      ${entry.error ? `<p class="error" role="alert">${esc(entry.error)}</p>` : ''}
      <div class="row-actions actions">${actions}</div>`;
    if (entry.status === 'working') updateProgress(entry);
    const pdet = li.querySelector('details.pages');
    if (pdet) {
      pdet.addEventListener('toggle', () => { entry.pagesOpen = pdet.open; if (pdet.open && settings.advanced) fillThumbs(entry, pdet); });
      if (pdet.open && settings.advanced) fillThumbs(entry, pdet); // solo se generan en modo avanzado
    }
    const det = li.querySelector('details.names');
    if (det) {
      det.addEventListener('toggle', () => { entry.namesOpen = det.open; if (det.open) fillNames(entry, det); });
      if (det.open) fillNames(entry, det);
    }
  }

  async function fillNames(entry, det) {
    const ol = det.querySelector('.name-list');
    const heads = includedHeadings(entry);
    const autos = autoLabels(heads);
    ol.innerHTML = heads.map((h, i) => `<li style="--lv:${settings.levels[styleKeyOf(h.style)] - 1}">
        <span class="thumb" data-tid="${h.id}"></span>
        <input type="text" data-tid="${h.id}" placeholder="${esc(autos[i])}" value="${esc(entry.names.get(h.id) || '')}" aria-label="${esc(autos[i])}">
      </li>`).join('');
    for (const h of heads) {
      const px = await titlePixels(entry, h);
      const slot = ol.querySelector(`.thumb[data-tid="${h.id}"]`);
      if (px && slot && !slot.firstChild) slot.appendChild(grayToCanvas(px));
    }
  }

  function updateProgress(entry) {
    const li = $('#file-' + entry.id);
    if (!li) return;
    const box = li.querySelector('.progress');
    if (!box) return;
    box.hidden = false;
    const bar = box.querySelector('.bar span'), txt = box.querySelector('.ptext');
    if (entry.building) { bar.style.width = '100%'; txt.textContent = t('building'); return; }
    const [a, b] = entry.progress || [0, 1];
    bar.style.width = `${(a / b) * 100}%`;
    txt.textContent = t('converting', a, b);
  }

  function renderGlobal() {
    const ok = files.filter((f) => f.note);
    $('#global').hidden = ok.length < 2;
    $('#zip').hidden = files.filter((f) => f.status === 'done').length < 2;
  }

  /* ---------------------------------- eventos --------------------------------- */
  const drop = $('#drop');
  const picker = $('#picker');
  $('#choose').addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => { addFiles([...picker.files]); picker.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer && e.dataTransfer.files.length && !drop.contains(e.target)) addFiles([...e.dataTransfer.files]); });

  document.addEventListener('click', async (e) => {
    const langBtn = e.target.closest('.lang button');
    if (langBtn) { lang = langBtn.dataset.lang; store.set('lang', lang); applyStaticText(); renderSettings(); renderFiles(); renderEngine(); renderInfo(); return; }
    const tpl = e.target.closest('[data-tpl]');
    if (tpl) { settings.template = tpl.dataset.tpl; saveSettings(); renderSettings(); files.forEach((f) => { stale(f); if (f.pagesOpen) renderFile(f); else renderActions(f); }); return; }
    if (e.target.closest('#adv')) { settings.advanced = !settings.advanced; saveSettings(); renderSettings(); files.forEach((f) => { stale(f); renderFile(f); }); return; }
    if (e.target.closest('[data-tpl-drop]')) { customTpl = null; customTplState = ''; renderSettings(); files.forEach((f) => { stale(f); if (f.pagesOpen) renderFile(f); else renderActions(f); }); return; }
    for (const [attr, key] of SEGS) {
      const b = e.target.closest(`[data-${attr}]`);
      if (b) { settings[key] = b.getAttribute(`data-${attr}`); saveSettings(); renderSettings(); files.forEach((f) => { stale(f); renderActions(f); }); return; }
    }
    const pg = e.target.closest('.pg');
    if (pg) { onThumbClick(pg, e); return; }
    if (e.target.closest('#v-close')) { $('#viewer').close(); return; }
    if (e.target.closest('#v-prev')) { viewerStep(-1); return; }
    if (e.target.closest('#v-next')) { viewerStep(1); return; }
    const fontBtn = e.target.closest('[data-font]');
    if (fontBtn) { settings.header.font = fontBtn.dataset.font; saveSettings(); renderSettings(); files.forEach((f) => { stale(f); renderActions(f); }); return; }
    const alBtn = e.target.closest('[data-align]');
    if (alBtn) { settings.header.align = alBtn.dataset.align; saveSettings(); renderSettings(); files.forEach((f) => { stale(f); renderActions(f); }); return; }
    const st = e.target.closest('[data-stars]');
    if (st) { settings.stars = st.dataset.stars; saveSettings(); renderSettings(); files.forEach((f) => { stale(f); renderActions(f); }); return; }
    const mv = e.target.closest('[data-move]');
    if (mv) {
      const k = mv.dataset.key;
      settings.levels[k] = Math.max(1, Math.min(4, settings.levels[k] + Number(mv.dataset.move)));
      saveSettings(); renderSettings(); files.forEach((f) => { stale(f); renderFile(f); });
      const again = document.querySelector(`[data-move="${mv.dataset.move}"][data-key="${k}"]:not([disabled])`) || document.querySelector(`[data-key="${k}"]:not([disabled])`);
      if (again) again.focus();
      return;
    }
    const li = e.target.closest('.file');
    if (!li) return;
    const entry = files.find((f) => 'file-' + f.id === li.id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!entry || !act) return;
    if (act === 'remove') { files.splice(files.indexOf(entry), 1); renderFiles(); }
    else if (act === 'convert') convert(entry);
    else if (act === 'sel-all') { entry.selected = null; afterSelection(entry); }
    else if (act === 'sel-none') { entry.selected = new Set(); afterSelection(entry); }
    else if (act === 'range-apply') { applyRange(entry); }
    else if (act === 'open' && entry.result) {
      const url = URL.createObjectURL(entry.result.blob);
      const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    }
    else if (act === 'download' && entry.result) {
      const ok = await saveFile(entry.result.blob, pdfName(entry));
      if (!ok) { entry.error = t('errSave'); renderFile(entry); }
    } else if (act === 'export') {
      const heads = includedHeadings(entry);
      const autos = autoLabels(heads);
      const text = heads.map((h, i) => (entry.names.get(h.id) || autos[i].replace(/\s+·\s+/, ' · '))).join('\n') + '\n';
      saveFile(new Blob([text], { type: 'text/plain' }), t('listFile', entry.name.replace(/\.note$/i, '')));
    } else if (act === 'clear') {
      entry.names.clear(); entry.namesNotice = ''; stale(entry); renderFile(entry);
    }
  });

  document.addEventListener('change', async (e) => {
    if (e.target.id === 'tpl-file' && e.target.files[0]) { loadTemplateFile(e.target.files[0]); return; }
    if (e.target.id === 'cover-date') { settings.coverDate = e.target.checked; saveSettings(); files.forEach((f) => { stale(f); renderActions(f); }); return; }
    if (e.target.dataset && e.target.dataset.act === 'range') { const li = e.target.closest('.file'); const en = li && files.find((f) => 'file-' + f.id === li.id); if (en) applyRange(en); return; }
    const inc = e.target.closest('[data-inc]');
    if (inc) { settings.include[inc.dataset.inc] = inc.checked; saveSettings(); renderSettings(); files.forEach((f) => { stale(f); renderFile(f); }); $(`[data-inc="${inc.dataset.inc}"]`)?.focus(); return; }
    const li = e.target.closest('.file');
    const entry = li && files.find((f) => 'file-' + f.id === li.id);
    if (!entry) return;
    if (e.target.dataset.act === 'import' && e.target.files[0]) {
      const lines = parseNamesFile(await e.target.files[0].text());
      const heads = includedHeadings(entry);
      // Reparto voraz: línea i → título i, hasta que se acabe uno de los dos. Sin errores.
      entry.names.clear();
      const n = Math.min(lines.length, heads.length);
      let used = 0;
      for (let i = 0; i < n; i++) if (lines[i]) { entry.names.set(heads[i].id, lines[i]); used++; }
      entry.namesNotice = lines.length > heads.length ? t('assignedExtra', used, lines.length - heads.length) : t('assigned', n, heads.length);
      entry.namesOpen = true;
      stale(entry);
      renderFile(entry);
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'title-size' || e.target.id === 'sub-size') {
      const v = Number(e.target.value);
      if (e.target.id === 'title-size') settings.header.titleSize = v; else settings.header.subtitleSize = v;
      $('#title-size-v').textContent = settings.header.titleSize;
      $('#sub-size-v').textContent = settings.header.subtitleSize;
      saveSettings(); renderHeaderPreview();
      files.forEach((f) => { if (f.status === 'done') { stale(f); renderActions(f); } });
      return;
    }
    const li = e.target.closest('.file');
    const entry = li && files.find((f) => 'file-' + f.id === li.id);
    if (!entry) return;
    if (e.target.dataset.act === 'title') { entry.title = e.target.value; renderHeaderPreview(); }
    else if (e.target.dataset.act === 'subtitle') { entry.subtitle = e.target.value; renderHeaderPreview(); }
    else if (e.target.dataset.tid !== undefined && e.target.tagName === 'INPUT') {
      const id = Number(e.target.dataset.tid);
      if (e.target.value.trim()) entry.names.set(id, e.target.value); else entry.names.delete(id);
    } else return;
    if (entry.status === 'done') { stale(entry); renderActions(entry); }
  });

  $('#convert-all').addEventListener('click', async () => {
    for (const f of files) if (f.note && f.status !== 'working') await convert(f);
  });
  $('#zip').addEventListener('click', async () => {
    const done = files.filter((f) => f.status === 'done');
    const zip = await makeZip(done.map((f) => ({ name: pdfName(f), blob: f.result.blob })));
    saveFile(zip, 'Inkdex.zip');
  });

  function renderInfo() {
    const chart = (key, unit, digits) => {
      const rows = PERF[key];
      const max = Math.max(...rows.map((r) => r[1]));
      return rows.map(([label, v, who]) => `<div class="bar-row${who === 'me' ? ' me' : ''}">
          <span class="bl">${esc(t(label))}</span>
          <span class="track"><span class="fill" style="width:${Math.max(1.2, (v / max) * 100)}%"></span></span>
          <span class="bv">${esc(v.toLocaleString(lang, { maximumFractionDigits: digits }))} ${esc(t(unit))}</span>
        </div>`).join('');
    };
    $('#chart-time').innerHTML = chart('time', 'unitS', 1);
    $('#chart-size').innerHTML = chart('size', 'unitMB', 1);
    $('#chart-decode').innerHTML = chart('decode', 'unitMs', 1);
    const speed = Math.round(PERF.time[0][1] / PERF.time[PERF.time.length - 1][1]);
    $('#perf-big').textContent = `×${speed}`;
    $('#faq-list').innerHTML = t('faq').map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('');
  }

  applyStaticText();
  renderSettings();
  renderFiles();
  renderInfo();
  window.addEventListener('resize', renderHeaderPreview);
}
