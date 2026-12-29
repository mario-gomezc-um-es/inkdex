/*
 * app.js — the interface. Depends on core.js, codec.js, calendar.js and pdf.js (loaded before)
 * and on WORKER_SRC / WASM_B64 / CAL_THUMBS, inserted by build.mjs.
 *
 * The options are the Inkdex plugin's, laid out the same way: four export styles, each keeping
 * every option, and folding groups (Index, Cover, Calendar, Page numbers, Template, Colours,
 * Export). What only makes sense on a computer (several files, page thumbnails, sidebar names)
 * lives on each file's card.
 */
{
  /* ------------------------------- configuration ------------------------------- */
  // Leave a link empty to hide its button.
  const CONFIG = {
    github: 'https://github.com/mario-gomezc-um-es/inkdex',
    donate: 'https://ko-fi.com/mariogc',
  };

  const store = {
    get(k, d) { try { const v = localStorage.getItem('inkdex.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('inkdex.' + k, JSON.stringify(v)); } catch { /* no storage */ } },
  };

  let lang = store.get('lang', (navigator.language || 'en').toLowerCase().startsWith('es') ? 'es' : 'en');
  const t = (key, ...args) => { const v = I18N[lang][key]; return typeof v === 'function' ? v(...args) : v; };
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* --------------------------------- settings --------------------------------- */
  // Same model as the plugin's settings.ts.
  const PALETTE = [
    { hex: '000000', key: 'black' }, { hex: '9d9d9d', key: 'darkgray' }, { hex: 'c9c9c9', key: 'lightgray' }, { hex: 'ffffff', key: 'white' },
    { hex: '3d4f73', key: 'navy' }, { hex: '7b9fd4', key: 'blue' }, { hex: 'b4d0f0', key: 'sky' }, { hex: '6aaba6', key: 'teal' },
    { hex: '86b892', key: 'green' }, { hex: 'bfe3cf', key: 'mint' }, { hex: 'f2f0a1', key: 'highlighter' }, { hex: 'f5d28c', key: 'amber' },
    { hex: 'efb08f', key: 'orange' }, { hex: 'd98580', key: 'red' }, { hex: 'f2c1c8', key: 'pink' }, { hex: '9a8cc9', key: 'violet' },
    { hex: 'd8cfee', key: 'lavender' }, { hex: 'a88a6c', key: 'sepia' },
  ];
  const hexOf = (n) => PALETTE[Math.min(18, Math.max(1, n)) - 1].hex;
  const INK_DEFAULT = [1, 2, 3, 4];
  const HEAD_DEFAULT = [{ box: 4, text: 1, alpha: 1 }, { box: 2, text: 4, alpha: 1 }, { box: 3, text: 1, alpha: 1 }, { box: 1, text: 4, alpha: 1 }];
  const ALPHA = [1, 0.6, 0.3];
  const SECTIONS = ['index', 'cover', 'calendar', 'dates', 'numbers', 'template', 'colours', 'export'];
  const CODES = [TITLE_STYLES.STRIPES, TITLE_STYLES.GRAY_WHITE, TITLE_STYLES.GRAY_BLACK, TITLE_STYLES.BLACK_WHITE];

  /** The box colour laid over white paper at the chosen opacity. */
  function boxHex(h) {
    const hex = hexOf(h.box);
    const a = ALPHA[(h.alpha || 1) - 1] ?? 1;
    if (a >= 1) return hex;
    let out = '';
    for (let i = 0; i < 6; i += 2) out += Math.round(255 - (255 - parseInt(hex.slice(i, i + 2), 16)) * a).toString(16).padStart(2, '0');
    return out;
  }

  /** As the Supernote exports a notebook: template kept, original colours, plus the index. */
  const STANDARD = {
    levels: [1, 2, 3, 4], include: [true, true, true, true],
    template: 'keep', stars: 'bookmarks', cover: 'none', coverDate: false,
    numbering: 'none', numberFrom: 'note', font: 'helvetica', align: 'center', titleSize: 88, subtitleSize: 48,
    strokes: 'image', ink: [...INK_DEFAULT], head: HEAD_DEFAULT.map((h) => ({ ...h })),
    calPlace: 'off', calStart: 'new', calLayout: 'days', calStyle: 'latex', calSize: 'm', calTitleSize: 48, calFrom: '', calTo: '',
    // dates on the pages, as Ink Date draws them
    stampOn: 'off', stampStyle: 'classic', stampWeekday: true, stampMonthNumber: false, stampOrder: 'dmy', stampSep: '/',
    stampShortYear: false, stampZero: true, stampSize: 'M', stampSpot: null, stampFrom: '', stampTo: '',
  };
  const standard = () => JSON.parse(JSON.stringify(STANDARD));
  const ONE_OF = {
    template: ['remove', 'keep', 'custom'], stars: ['bookmarks', 'index', 'none'], cover: ['none', 'minimal', 'latex', 'block'],
    numbering: ['none', 'bottom-center', 'bottom-corner', 'top-corner'], numberFrom: ['note', 'one'],
    font: ['helvetica', 'times', 'courier', 'latex'], align: ['center', 'left'], strokes: ['image', 'vector'],
    calPlace: ['off', 'before', 'after'], calStart: ['new', 'below'], calLayout: ['days', 'months', 'weeks'],
    calStyle: ['latex', 'methods', 'dots', 'blocks'], calSize: ['s', 'm', 'l'],
    stampOn: ['off', 'all', 'first'], stampStyle: DATE_DESIGNS, stampOrder: ['dmy', 'mdy', 'ymd'], stampSep: ['/', '-', '.'],
    stampSize: ['XS', 'S', 'M', 'L', 'XL'],
  };
  const int = (x, lo, hi, d) => (Number.isInteger(x) && x >= lo && x <= hi ? x : d);

  /** Anything missing or out of range falls back to the standard value. */
  function cleanSlot(raw) {
    const s = standard();
    if (!raw || typeof raw !== 'object') return s;
    for (const k of Object.keys(ONE_OF)) if (ONE_OF[k].includes(raw[k])) s[k] = raw[k];
    for (const k of ['coverDate', 'stampWeekday', 'stampMonthNumber', 'stampShortYear', 'stampZero']) if (typeof raw[k] === 'boolean') s[k] = raw[k];
    for (const k of ['calFrom', 'calTo', 'stampFrom', 'stampTo']) if (typeof raw[k] === 'string') s[k] = raw[k].slice(0, 20);
    const sp = raw.stampSpot;
    if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) s.stampSpot = { x: Math.min(1, Math.max(0, sp.x)), y: Math.min(1, Math.max(0, sp.y)) };
    s.titleSize = int(raw.titleSize, 40, 140, s.titleSize);
    s.subtitleSize = int(raw.subtitleSize, 24, 96, s.subtitleSize);
    s.calTitleSize = int(raw.calTitleSize, 24, 120, s.calTitleSize);
    if (Array.isArray(raw.levels) && raw.levels.length === 4) s.levels = raw.levels.map((v, i) => int(v, 1, 4, i + 1));
    if (Array.isArray(raw.include) && raw.include.length === 4) s.include = raw.include.map((v) => v !== false);
    if (Array.isArray(raw.ink) && raw.ink.length === 4) s.ink = raw.ink.map((v, i) => int(v, 1, 18, INK_DEFAULT[i]));
    if (Array.isArray(raw.head) && raw.head.length === 4) {
      s.head = raw.head.map((h, i) => ({ box: int(h && h.box, 1, 18, HEAD_DEFAULT[i].box), text: int(h && h.text, 1, 18, HEAD_DEFAULT[i].text), alpha: int(h && h.alpha, 1, 3, 1) }));
    }
    return s;
  }

  /** Settings of the earlier website (one flat set, with an advanced-mode switch) become style 1. */
  function fromOldWebsite(old) {
    const s = standard();
    const adv = !!old.advanced;
    const keys = ['STRIPES', 'GRAY_WHITE', 'GRAY_BLACK', 'BLACK_WHITE'];
    s.template = old.template === 'keep' || old.keepTemplate ? 'keep' : old.template === 'custom' && adv ? 'custom' : 'remove';
    if (ONE_OF.stars.includes(old.stars)) s.stars = old.stars;
    if (old.levels) s.levels = keys.map((k, i) => int(old.levels[k], 1, 4, i + 1));
    if (old.include) s.include = keys.map((k) => old.include[k] !== false);
    if (adv) { // only what the old switch let through
      if (ONE_OF.cover.includes(old.cover)) s.cover = old.cover;
      s.coverDate = !!old.coverDate;
      if (ONE_OF.numbering.includes(old.numbering)) s.numbering = old.numbering;
      if (ONE_OF.numberFrom.includes(old.numberFrom)) s.numberFrom = old.numberFrom;
      if (old.stroke === 'vector') s.strokes = 'vector';
      const h = old.header || {};
      if (ONE_OF.font.includes(h.font)) s.font = h.font;
      if (ONE_OF.align.includes(h.align)) s.align = h.align;
      s.titleSize = int(h.titleSize, 40, 140, s.titleSize);
      s.subtitleSize = int(h.subtitleSize, 24, 96, s.subtitleSize);
    }
    const dark = { blue: 6, red: 14, green: 9, violet: 16 }[old.darkInk];
    const light = { sky: 7, mint: 10, pink: 15, amber: 12 }[old.lightInk];
    const p = { ocean: [6, 7, 5], forest: [9, 10, 9], coral: [13, 15, 14], violet: [16, 17, 16] }[old.highlights];
    if (dark) s.ink[1] = dark;
    if (light) s.ink[2] = light;
    if (p) { s.head[1].box = p[0]; s.head[2].box = p[1]; s.head[3].box = p[2]; }
    return s;
  }

  function loadSettings() {
    const raw = store.get('styles', null);
    const out = { v: 3, slots: [0, 1, 2, 3].map(() => standard()), active: 0, open: ['index'] };
    if (raw && raw.v === 3 && Array.isArray(raw.slots)) {
      out.slots = [0, 1, 2, 3].map((i) => cleanSlot(raw.slots[i]));
      out.active = int(raw.active, 0, 3, 0);
      out.open = Array.isArray(raw.open) ? raw.open.filter((x, i, a) => SECTIONS.includes(x) && a.indexOf(x) === i) : [];
    } else {
      const old = store.get('settings', null);
      if (old && typeof old === 'object') out.slots[0] = fromOldWebsite(old);
    }
    return out;
  }
  const cfg = loadSettings();
  const saveSettings = () => store.set('styles', cfg);
  const slot = () => cfg.slots[cfg.active];

  // Your own template: kept in memory only, while the page is open
  let customTpl = null; // { name, source, preview, cache: Map }
  let customTplState = ''; // '', 'loading', 'error'
  const effTemplate = () => (slot().template === 'custom' && !customTpl ? 'remove' : slot().template);

  /** What the PDF builder needs to colour: only colours that differ from the Supernote's. */
  function pdfColors(s) {
    return {
      ink: s.ink.map((v, i) => (v === INK_DEFAULT[i] ? null : hexOf(v))),
      box: s.head.map((h, i) => (h.box === HEAD_DEFAULT[i].box && h.alpha === 1 ? null : boxHex(h))),
      text: s.head.map((h, i) => (h.text === HEAD_DEFAULT[i].text ? null : hexOf(h.text))),
    };
  }
  const coloursOriginal = (s) => s.ink.every((v, i) => v === INK_DEFAULT[i]) && s.head.every((h, i) => headOriginal(h, i));
  const headOriginal = (h, i) => h.box === HEAD_DEFAULT[i].box && h.text === HEAD_DEFAULT[i].text && h.alpha === 1;

  const files = []; // { id, file, name, title, subtitle, note, error, names: Map, status, result, selected }
  let nextId = 1;

  /* -------------------------------- engine (workers) ------------------------------- */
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
     * Processes pages `list` of the notebook; onItem(message) for each one.
     * opts: { keep, vector, thumb (thumbnail width), hl (heading style codes to recolour), ink (vector colours) }
     */
    async run(file, note, list, opts, onItem) {
      await this.init();
      if (!this.workers.length || this.failed) {
        // no workers: on the main thread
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
        if (!list.length) { finish(); resolve(); return; }
        this.jobs.set(job.id, job);
        this.pump(job);
      });
    },
  };

  /* ------------------------------ headings and index ------------------------------ */
  function includedHeadings(entry) {
    const s = slot();
    return entry.note.titles
      .filter((tt) => s.include[styleIndex(tt.style)])
      .sort((a, b) => a.page - b.page || a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
  }

  function autoLabels(heads) {
    const s = slot();
    const counters = [0, 0, 0, 0];
    let prev = 0;
    return heads.map((h) => {
      const depth = Math.min(s.levels[styleIndex(h.style)], prev + 1);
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

  /** Days of the notebook the calendar would show (page creation dates and Ink Date keywords). */
  function datesCount(note) {
    const C = calendarDays(note.pages, note.keywords || []);
    return C ? C.page.filter((p) => p >= 0).length : 0;
  }

  /* --------------------------------- conversion --------------------------------- */
  function selectedPages(entry) {
    const all = entry.note.pages.map((p) => p.index);
    return entry.selected ? all.filter((i) => entry.selected.has(i)) : all;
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
      const s = slot();
      const note = entry.note;
      const tplMode = effTemplate();
      const template = tplMode === 'custom' ? await customTemplateFor(note.width, note.height) : null;
      const outOf = new Map(list.map((p, i) => [p, i]));
      const colors = pdfColors(s);
      const hl = customHeadStyles(colors).map((i) => CODES[i]);
      const pages = new Array(list.length);
      let done = 0;
      const runOpts = { keep: tplMode === 'keep', vector: s.strokes === 'vector', hl, ink: vectorInk(colors) };
      await pool.run(entry.file, note, list, runOpts, (m) => {
        const i = outOf.get(m.index);
        const label = String(s.numberFrom === 'one' ? i + 1 : m.index + 1);
        const base = { width: m.width, height: m.height, label, pageId: note.pages[m.index].pageId, overlays: m.overlays || [] };
        pages[i] = m.vector ? { ...base, vector: m.vector } : { ...base, image: { width: m.width, height: m.height, data: m.data, filter: 'rlflate' } };
        entry.progress = [++done, list.length];
        updateProgress(entry);
      });
      entry.progress = null; entry.building = true; updateProgress(entry);
      const stamps = await dateStamps(note, list, pages, s);

      const heads = includedHeadings(entry).filter((h) => outOf.has(h.page));
      const headings = [];
      for (const h of heads) {
        const px = await titlePixels(entry, h);
        const image = px ? { width: px.width, height: px.height, data: await deflate(packbitsJs(px.pixels)), filter: 'rlflate' } : null;
        const custom = entry.names.get(h.id);
        const st = styleIndex(h.style);
        headings.push({ page: outOf.get(h.page), level: s.levels[st], style: st, label: custom && custom.trim() ? custom : null, image });
      }
      const pageIdx = new Map(note.pages.map((p, i) => [p.pageId, i]));
      const links = [];
      for (const l of note.links) {
        if (l.inout === 1 || !outOf.has(l.page)) continue;
        if (l.type === 0 && l.fileId === note.fileId && outOf.has(pageIdx.get(l.pageId))) links.push({ page: outOf.get(l.page), rect: l.rect, kind: 'goto', target: outOf.get(pageIdx.get(l.pageId)) });
        else if (l.type === 4) { try { links.push({ page: outOf.get(l.page), rect: l.rect, kind: 'uri', uri: atob(l.file) }); } catch { /* unreadable link */ } }
      }
      const parts = buildPdf({
        title: entry.title,
        subtitle: entry.subtitle || '',
        header: { font: s.font, titleSize: s.titleSize, subtitleSize: s.subtitleSize, align: s.align },
        cover: s.cover !== 'none' ? { style: s.cover, date: s.coverDate ? t('dateText', new Date()) : '' } : null,
        numbering: s.numbering !== 'none' ? { position: s.numbering } : null,
        calendar: s.calPlace !== 'off' ? { place: s.calPlace, below: s.calStart === 'below', layout: s.calLayout, style: s.calStyle, size: s.calSize, titleSize: s.calTitleSize, from: dayOf(s.calFrom), to: dayOf(s.calTo) } : null,
        stampImages: stamps ? stamps.images : null,
        template,
        colors,
        pageWidth: note.width, pageHeight: note.height,
        pages,
        headings,
        stars: note.pages.filter((p) => p.star && outOf.has(p.index)).map((p) => outOf.get(p.index)),
        starsMode: s.stars,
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

  /**
   * The dates to put on the pages: each page's creation date (its PAGEID), drawn as Ink Date
   * would. Pages Ink Date has dated already (they carry its keyword) are left as they are, and
   * with "first page of each day" so is the rest of that day. Adds `stamps` to the pages.
   */
  async function dateStamps(note, list, pages, s) {
    if (s.stampOn === 'off' || !(await loadDateFonts())) return null;
    const from = dayOf(s.stampFrom), to = dayOf(s.stampTo);
    const inkDated = new Set(note.keywords.filter((k) => parseDate(k.text, false) !== null).map((k) => k.page));
    const seen = new Set(), images = {};
    for (let i = 0; i < list.length; i++) {
      const p = note.pages[list[i]];
      const z = p.pageId && p.pageId[0] === 'P' ? parseDate(p.pageId.slice(1), true) : null;
      if (z === null || (from !== null && z < from) || (to !== null && z > to)) continue;
      if (inkDated.has(list[i])) { seen.add(z); continue; }
      if (s.stampOn === 'first' && seen.has(z)) continue;
      seen.add(z);
      const key = String(z);
      if (!images[key]) {
        const [y, m, d] = civilFromDays(z);
        const dd = drawDateDesign(s.stampStyle, dateTextFor(y, m, d, stampSettings(s), lang), DATE_SIZE_SCALE[s.stampSize], s.stampWeekday);
        const px = dd.canvas.getContext('2d').getImageData(0, 0, dd.width, dd.height).data;
        const gray = new Uint8Array(dd.width * dd.height), alpha = new Uint8Array(dd.width * dd.height);
        for (let j = 0, q = 0; j < gray.length; j++, q += 4) { gray[j] = px[q]; alpha[j] = px[q + 3]; }
        images[key] = { width: dd.width, height: dd.height, gray: await deflate(packbitsJs(gray)), alpha: await deflate(packbitsJs(alpha)) };
      }
      const img = images[key], pg = pages[i];
      const pos = datePlace(img.width, img.height, { width: pg.width, height: pg.height }, s.stampSpot);
      pg.stamps = [{ key, x: pos.x, y: pos.y }];
    }
    return { images };
  }

  /* -------------------------------- your own template ------------------------------ */
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/';
  let pdfjsLib = null;
  async function loadPdfJs() {
    if (pdfjsLib) return pdfjsLib;
    const lib = await import(PDFJS + 'pdf.min.mjs');
    // pdf.js' worker runs on this thread (the page cannot start workers from another origin)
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
    settingsChanged(true);
  }

  /** Your own template in gray, at the notebook's page size, ready for the PDF. */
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

  /* ---------------------------------- saving files --------------------------------- */
  async function saveFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }

  // ZIP without compression (the PDFs are compressed already)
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

  /* ------------------------------------ files ------------------------------------- */
  async function addFiles(list) {
    for (const file of list) {
      const name = file.name.normalize('NFC');
      const entry = { id: nextId++, file, name, title: name.replace(/\.note$/i, ''), subtitle: '', note: null, names: new Map(), status: 'reading', pagesOpen: false };
      files.push(entry);
      renderFiles();
      try {
        entry.note = await parseNote(blobReader(file));
        entry.status = 'ready';
      } catch (err) {
        entry.status = 'error';
        entry.error = err instanceof UnsupportedFileError || /note/i.test(String(err.message)) ? t('errNotNote') : t('errGeneric', err.message || String(err));
      }
      renderFile(entry);
      renderGlobal();
      renderSettings(); // heading counts
    }
    pool.init();
  }

  function parseNamesFile(text) {
    text = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
    let lines = text.split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.filter((l) => l.trim()).length <= 1) {
      const one = lines.find((l) => l.trim()) || '';
      lines = one.split(one.includes(';') && !one.includes(',') ? ';' : ',');
    }
    return lines.map((l) => l.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"'));
  }

  /* --------------------------------- settings panel --------------------------------- */
  const FONT_NAME = { helvetica: 'Sans', times: 'Serif', courier: 'Mono', latex: 'LaTeX' };

  function summary(id, s) {
    switch (id) {
      case 'index': {
        const lv = new Set(s.levels.filter((_, i) => s.include[i])).size;
        return [lv ? t('levelsSum', lv) : t('noHeadings'), t('starsSum')[s.stars], FONT_NAME[s.font]].join(' · ');
      }
      case 'cover': {
        const names = { none: t('coverNone'), minimal: t('coverMinimal'), latex: 'LaTeX', block: t('coverBlock') };
        return s.cover === 'none' ? names.none : [names[s.cover], s.coverDate ? t('withDate') : ''].filter(Boolean).join(' · ');
      }
      case 'calendar':
        return s.calPlace === 'off' ? t('off')
          : [t('layouts')[s.calLayout], t('looks')[s.calStyle], t('calSizes')[s.calSize], t('calSum', s.calPlace)].join(' · ');
      case 'dates':
        return s.stampOn === 'off' ? t('off')
          : [t('designNames')[s.stampStyle], s.stampOn === 'all' ? t('everyPage') : t('firstOfDay'),
            dayOf(s.stampFrom) !== null || dayOf(s.stampTo) !== null ? t('ranged') : ''].filter(Boolean).join(' · ');
      case 'numbers':
        return s.numbering === 'none' ? t('numNone') : `${t('numSum')[s.numbering]} · ${s.numberFrom === 'one' ? t('fromOneSum') : t('fromNoteSum')}`;
      case 'template':
        return s.template === 'remove' ? t('remove') : s.template === 'keep' ? t('keep') : customTpl ? customTpl.name : t('ownMissing');
      case 'colours': {
        if (coloursOriginal(s)) return t('original');
        const ink = s.ink.filter((v, i) => v !== INK_DEFAULT[i]).length;
        const heads = s.head.filter((h, i) => !headOriginal(h, i)).length;
        return t('recoloured', ink, heads);
      }
      default:
        return t('strokesSum')[s.strokes];
    }
  }

  /** A segmented control: one button per option, data-set="key" data-val="value". */
  const seg = (key, value, options, extra = '') => `<div class="seg ${extra}" role="group">${options.map(([v, label, cls]) =>
    `<button type="button" data-set="${key}" data-val="${esc(v)}" aria-pressed="${String(v) === String(value)}"${cls ? ` class="${cls}"` : ''}>${esc(label)}</button>`).join('')}</div>`;
  const opt = (name, ctl, cls = '') => `<div class="opt ${cls}"><span class="name">${esc(name)}</span><div class="ctl">${ctl}</div></div>`;
  const stepper = (key, label, value, min, max, step) => `<div class="stepper"><span>${esc(label)}</span><span class="box">
      <button type="button" data-step="${key}" data-d="${-step}" data-min="${min}" data-max="${max}" aria-label="${esc(label)}: ${esc(t('less'))}" ${value <= min ? 'disabled' : ''}>−</button>
      <output>${value}</output>
      <button type="button" data-step="${key}" data-d="${step}" data-min="${min}" data-max="${max}" aria-label="${esc(label)}: ${esc(t('more'))}" ${value >= max ? 'disabled' : ''}>+</button></span></div>`;
  const hicon = (i, h, off) => `<span class="hicon${i === 0 ? ' stripes' : ''}${off ? ' off' : ''}" style="background-color:#${boxHex(h)};color:#${hexOf(h.text)}" aria-hidden="true">H</span>`;
  /** A colour well: the chosen colour and its name; it opens the 18 colours of the palette. */
  const well = (kind, i, value, label) => {
    const name = t('colourNames')[PALETTE[value - 1].key];
    return `<details class="well" data-well="${kind}:${i}">
      <summary aria-label="${esc(label)}: ${esc(name)}"><span class="dot" style="background:#${hexOf(value)}"></span>${esc(name)}</summary>
      <div class="pop" role="group" aria-label="${esc(label)}">${PALETTE.map((c, k) =>
        `<button type="button" class="sw" data-colour="${kind}" data-i="${i}" data-n="${k + 1}" aria-pressed="${value === k + 1}" style="background:#${c.hex}" title="${esc(t('colourNames')[c.key])}" aria-label="${esc(t('colourNames')[c.key])}"></button>`).join('')}</div>
    </details>`;
  };

  /** A typed date ("15 12 2026", "15/12/2026"…) as a day number, or null: anything else is ignored. */
  function dayOf(text) {
    const d = parseTypedDate(text);
    return d ? daysFromCivil(d.y, d.m, d.d) : null;
  }
  const shortDate = (d) => `${d.d} ${t('pdfLabels').months[d.m - 1].slice(0, 3).toLowerCase()} ${d.y}`;
  const rangeOk = (text) => { const d = parseTypedDate(text); return d ? '✓ ' + shortDate(d) : ''; };
  const rangeInputs = (kFrom, vFrom, kTo, vTo) => `<div class="drange">
      <label><span>${esc(t('from'))}</span><input type="text" data-range="${kFrom}" value="${esc(vFrom)}" placeholder="00 00 0000" inputmode="numeric" spellcheck="false"><small data-ok="${kFrom}">${esc(rangeOk(vFrom))}</small></label>
      <label><span>${esc(t('to'))}</span><input type="text" data-range="${kTo}" value="${esc(vTo)}" placeholder="00 00 0000" inputmode="numeric" spellcheck="false"><small data-ok="${kTo}">${esc(rangeOk(vTo))}</small></label>
    </div>`;

  /* ------------------------------ date previews ------------------------------ */
  const previewCache = new Map();
  const stampSettings = (s) => ({ order: s.stampOrder, sep: s.stampSep, shortYear: s.stampShortYear, zero: s.stampZero, monthNumber: s.stampMonthNumber });
  const firstPageSize = () => { const n = files.find((f) => f.note); return n ? { width: n.note.width, height: n.note.height } : { width: 1920, height: 2560 }; };

  /** Draws the design tiles and the date in the placement box, once the date fonts are in. */
  async function fillDatePreviews() {
    if (!document.querySelector('[data-dprev], [data-dplace]')) return;
    if (!(await loadDateFonts())) return;
    const s = slot();
    const now = new Date();
    const text = dateTextFor(now.getFullYear(), now.getMonth() + 1, now.getDate(), stampSettings(s), lang);
    const base = JSON.stringify([stampSettings(s), s.stampWeekday, lang, now.toDateString()]);
    for (const img of document.querySelectorAll('[data-dprev]')) {
      const k = img.dataset.dprev, key = k + base;
      if (!previewCache.has(key)) previewCache.set(key, drawDateDesign(k, text, 0.6, s.stampWeekday).canvas.toDataURL());
      img.src = previewCache.get(key);
    }
    const pimg = document.querySelector('[data-dplace]');
    const box = document.getElementById('dplace');
    if (pimg && box) {
      const page = firstPageSize();
      const dd = drawDateDesign(s.stampStyle, text, DATE_SIZE_SCALE[s.stampSize], s.stampWeekday);
      box.style.aspectRatio = `${page.width} / ${page.height}`;
      const pos = datePlace(dd.width, dd.height, page, s.stampSpot);
      Object.assign(pimg.style, { left: `${(pos.x / page.width) * 100}%`, top: `${(pos.y / page.height) * 100}%`, width: `${(dd.width / page.width) * 100}%` });
      pimg.dataset.w = dd.width / page.width; pimg.dataset.h = dd.height / page.height;
      pimg.src = dd.canvas.toDataURL();
      pimg.hidden = false;
    }
  }

  // Dragging the date in the placement box sets its spot (its top-left corner, as shares of the page).
  let drag = null;
  document.addEventListener('pointerdown', (e) => {
    const img = e.target.closest('[data-dplace]');
    if (!img) return;
    e.preventDefault();
    const box = img.parentElement.getBoundingClientRect(), r = img.getBoundingClientRect();
    drag = { img, box, dx: e.clientX - r.left, dy: e.clientY - r.top, spot: null };
    img.setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { img, box } = drag;
    const wf = Number(img.dataset.w) || 0, hf = Number(img.dataset.h) || 0;
    const x = Math.min(Math.max(0, (e.clientX - drag.dx - box.left) / box.width), Math.max(0, 1 - wf));
    const y = Math.min(Math.max(0, (e.clientY - drag.dy - box.top) / box.height), Math.max(0, 1 - hf));
    img.style.left = `${x * 100}%`; img.style.top = `${y * 100}%`;
    drag.spot = { x, y };
  });
  document.addEventListener('pointerup', () => {
    if (!drag) return;
    const spot = drag.spot;
    drag = null;
    if (spot) { slot().stampSpot = spot; settingsChanged(false); }
  });

  function headCounts() {
    const counts = [0, 0, 0, 0];
    for (const f of files) if (f.note) for (const tt of f.note.titles) counts[styleIndex(tt.style)]++;
    return files.some((f) => f.note) ? counts : null;
  }

  function sectionBody(id, s) {
    switch (id) {
      case 'index': {
        const counts = headCounts();
        return [0, 1, 2, 3].map((i) => `<div class="head-row">
            <label class="check"><input type="checkbox" data-inc="${i}" ${s.include[i] ? 'checked' : ''} aria-label="${esc(t('include'))}: ${esc(t('stylesShort')[i])}">
              ${hicon(i, s.head[i], !s.include[i])}<span>${esc(t('stylesShort')[i])}</span>${counts ? `<span class="count">${counts[i]}</span>` : ''}</label>
            <span class="mini">${esc(t('level'))}</span>${seg(`level:${i}`, s.levels[i], [1, 2, 3, 4].map((n) => [n, String(n)]))}</div>`).join('') +
          opt(t('stars'), seg('stars', s.stars, [['bookmarks', t('starsBookmarks')], ['index', t('starsIndex')], ['none', t('starsNone')]])) +
          opt(t('font'), seg('font', s.font, [['helvetica', 'Sans'], ['times', 'Serif'], ['courier', 'Mono'], ['latex', 'LaTeX', 'serif']]) +
            seg('align', s.align, [['center', t('centered')], ['left', t('left')]])) +
          opt(t('sizes'), stepper('titleSize', t('titleSize'), s.titleSize, 40, 140, 4) + stepper('subtitleSize', t('subtitleSize'), s.subtitleSize, 24, 96, 4));
      }
      case 'cover':
        return opt('', seg('cover', s.cover, [['none', t('coverNone')], ['minimal', t('coverMinimal')], ['latex', 'LaTeX', 'serif'], ['block', t('coverBlock')]]) +
          `<label class="check"><input type="checkbox" data-flag="coverDate" ${s.coverDate ? 'checked' : ''}><span>${esc(t('date'))}</span></label>`);
      case 'calendar': {
        const off = s.calPlace === 'off';
        const tiles = (key, value, keys, names) => `<div class="tiles">${keys.map((k) =>
          `<button type="button" class="tile" data-set="${key}" data-val="${k}" aria-pressed="${value === k}"><img src="${CAL_THUMBS[k]}" alt="">${esc(names[k])}</button>`).join('')}</div>`;
        return opt(t('place'), seg('calPlace', s.calPlace, [['before', t('before')], ['after', t('after')], ['off', t('off')]])) +
          `<div class="${off ? 'dim' : ''}">` +
          opt(t('layout'), tiles('calLayout', s.calLayout, ['days', 'months', 'weeks'], t('layouts'))) +
          opt(t('look'), tiles('calStyle', s.calStyle, ['latex', 'methods', 'dots', 'blocks'], t('looks'))) +
          opt(t('size'), seg('calSize', s.calSize, ['s', 'm', 'l'].map((k) => [k, t('calSizes')[k]]))) +
          opt(t('calTitle'), stepper('calTitleSize', t('size'), s.calTitleSize, 24, 120, 4)) +
          opt(t('start'), seg('calStart', s.calStart, [['new', t('newPage')], ['below', t('below')]]), s.calPlace !== 'after' && !off ? 'dim' : '') +
          opt(t('dateRange'), rangeInputs('calFrom', s.calFrom, 'calTo', s.calTo)) +
          '</div>' +
          `<p class="hint">${esc(t('calHint'))}</p>`;
      }
      case 'dates': {
        const off = s.stampOn === 'off';
        const ex = t('orderExamples');
        return opt('', seg('stampOn', s.stampOn, [['off', t('off')], ['all', t('everyPage')], ['first', t('firstOfDay')]])) +
          `<div class="${off ? 'dim' : ''}">` +
          opt(t('design'), `<div class="tiles dtiles">${DATE_DESIGNS.map((k) =>
            `<button type="button" class="tile" data-set="stampStyle" data-val="${k}" aria-pressed="${s.stampStyle === k}"><img data-dprev="${k}" alt="">${esc(t('designNames')[k])}</button>`).join('')}</div>`) +
          opt(t('weekdayLabel'), seg('stampWeekday', String(s.stampWeekday), [['true', t('show')], ['false', t('hide')]])) +
          opt(t('monthLabel'), seg('stampMonthNumber', String(s.stampMonthNumber), [['false', t('monthWord')], ['true', t('monthNumber')]])) +
          opt(t('orderLabel'), seg('stampOrder', s.stampOrder, [['dmy', ex[0]], ['mdy', ex[1]], ['ymd', ex[2]]])) +
          opt(t('numbersLabel'), seg('stampSep', s.stampSep, [['/', '/'], ['-', '-'], ['.', '.']]) +
            seg('stampShortYear', String(s.stampShortYear), [['false', '2005'], ['true', '05']]) +
            seg('stampZero', String(s.stampZero), [['true', '04'], ['false', '4']])) +
          opt(t('size'), seg('stampSize', s.stampSize, ['XS', 'S', 'M', 'L', 'XL'].map((k) => [k, k]))) +
          opt(t('placeLabel'), `<div class="dplace-wrap"><div class="dplace" id="dplace"><img class="dpimg" data-dplace alt="" hidden></div>
              <div class="dplace-side"><p class="hint" style="margin:0">${esc(t('dragHint'))}</p>
              <button type="button" class="link" data-stamp-reset ${s.stampSpot ? '' : 'disabled'}>${esc(t('topRight'))}</button></div></div>`) +
          opt(t('dateRange'), rangeInputs('stampFrom', s.stampFrom, 'stampTo', s.stampTo)) +
          '</div>' +
          `<p class="hint">${esc(t('datesHint'))}</p>`;
      }
      case 'numbers':
        return opt('', seg('numbering', s.numbering, [['none', t('numNone')], ['bottom-center', t('numBottom')], ['bottom-corner', t('numCorner')], ['top-corner', t('numTop')]])) +
          opt('', seg('numberFrom', s.numberFrom, [['note', t('fromNote')], ['one', t('fromOne')]]), s.numbering === 'none' ? 'dim' : '') +
          `<p class="hint">${esc(t('numHint'))}</p>`;
      case 'template': {
        let html = opt('', seg('template', s.template, [['remove', t('remove')], ['keep', t('keep')], ['custom', t('own')]]));
        if (s.template === 'custom') {
          const status = customTplState === 'loading' ? t('tplLoading') : customTplState === 'error' ? t('tplError') : (!customTpl ? t('tplNeedFile') : '');
          html += `${customTpl ? `<div class="tpl-file"><img src="${customTpl.preview}" alt=""><span>${esc(customTpl.name)}</span></div>` : ''}
            <div class="row-actions" style="margin-top:8px">
              <label class="btn ${customTpl ? '' : 'primary'} file-btn">${esc(customTpl ? t('tplChange') : t('tplPick'))}<input type="file" id="tpl-file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"></label>
              ${customTpl ? `<button type="button" class="link" data-tpl-drop>${esc(t('tplDrop'))}</button>` : ''}
            </div>
            ${status ? `<p class="hint" role="status"><strong>${esc(status)}</strong></p>` : ''}
            <p class="hint">${esc(t('tplNote'))} ${esc(t('tplPdfNet'))}</p>`;
        }
        return html;
      }
      case 'colours':
        return `<p class="cap" style="margin-top:4px">${esc(t('ink'))}</p>` +
          [0, 1, 2, 3].map((i) => `<div class="crow"><span class="lab"><span class="inksq" style="background:#${hexOf(INK_DEFAULT[i])}"></span>${esc(t('inkNames')[i])}</span>
            ${well('ink', i, s.ink[i], `${t('ink')} · ${t('inkNames')[i]}`)}</div>`).join('') +
          `<p class="cap">${esc(t('headingsCaption'))}</p>` +
          [0, 1, 2, 3].map((i) => `<div class="cgroup">
              <div class="crow"><span class="lab">${hicon(i, s.head[i])}${esc(t('stylesShort')[i])}</span>
                <span class="opacity">${esc(t('opacity'))}${ALPHA.map((_, k) =>
                  `<button type="button" data-alpha="${i}" data-a="${k + 1}" aria-pressed="${s.head[i].alpha === k + 1}" aria-label="${esc(t('opacity'))}: ${esc(t('opacityNames')[k])}"><span style="background:#${boxHex({ ...s.head[i], alpha: k + 1 })}"></span></button>`).join('')}</span></div>
              <div class="crow sub"><span class="mini">${esc(t('box'))}</span>${well('box', i, s.head[i].box, `${t('stylesShort')[i]} · ${t('box')}`)}
                <span class="mini">${esc(t('letters'))}</span>${well('text', i, s.head[i].text, `${t('stylesShort')[i]} · ${t('letters')}`)}</div>
            </div>`).join('') +
          `<p class="hint">${esc(t('coloursHint'))}</p>`;
      default:
        return opt(t('strokes'), seg('strokes', s.strokes, [['image', t('image')], ['vector', t('vector')]])) +
          `<p class="hint">${esc(t('vectorHint'))}</p>`;
    }
  }

  function renderSettings(focusSel) {
    const s = slot();
    $('#slots').innerHTML = [0, 1, 2, 3].map((i) => `<button type="button" data-slot="${i}" aria-pressed="${cfg.active === i}" aria-label="${esc(t('exportStyle'))} ${i + 1}">${i + 1}</button>`).join('');
    $('#sections').innerHTML = SECTIONS.map((id) => {
      const open = cfg.open.includes(id);
      return `<div class="sec">
          <button type="button" class="sec-head" data-sec="${id}" aria-expanded="${open}" aria-controls="sec-${id}">
            <span class="sec-name">${esc(t('sec')[id])}</span><span class="sec-sum">${open ? '' : esc(summary(id, s))}</span><span class="chev" aria-hidden="true"></span></button>
          ${open ? `<div class="sec-body" id="sec-${id}">${sectionBody(id, s)}</div>` : ''}
        </div>`;
    }).join('');
    if (focusSel) { const el = document.querySelector(focusSel); if (el) el.focus({ preventScroll: true }); }
    fillDatePreviews();
  }

  /** After a change: save, redraw the panel and mark every finished PDF as out of date. */
  function settingsChanged(thumbsToo, focusSel) {
    saveSettings();
    renderSettings(focusSel);
    files.forEach((f) => {
      stale(f);
      if (thumbsToo && f.pagesOpen) renderFile(f); else renderActions(f);
    });
  }

  /* ------------------------------------ file cards ----------------------------------- */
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

  function renderFiles() {
    const list = $('#files');
    list.innerHTML = files.length ? '' : `<li class="empty">${esc(t('filesEmpty'))}</li>`;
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
    if (entry.note && entry.status !== 'working' && entry.status !== 'reading') {
      html += `<button type="button" class="btn${entry.status === 'done' ? '' : ' primary'}" data-act="convert">${esc(t('convert'))}</button>`;
    }
    if (entry.status === 'done') {
      html += `<button type="button" class="btn primary" data-act="download">${esc(t('download'))}</button>
        <button type="button" class="btn" data-act="open">${esc(t('openPdf'))}</button>
        <span class="meta-done">${esc(t('done', (entry.result.ms / 1000).toLocaleString(lang, { maximumFractionDigits: 1 }), (entry.result.blob.size / 1e6).toLocaleString(lang, { maximumFractionDigits: 1 })))}</span>`;
    } else if (entry.staleNote) {
      html += `<span class="meta-done">${esc(t('stale'))}</span>`;
    }
    return html;
  }

  /* ----------------------------- page selection and thumbnails ----------------------------- */
  const selectedCount = (entry) => (entry.selected ? entry.selected.size : entry.note.pages.length);
  const isSel = (entry, i) => !entry.selected || entry.selected.has(i);

  function formatRanges(entry) {
    if (!entry.note || !entry.selected) return '';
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

  /** "1-10, 15, 20-" → set of indexes (whatever cannot be read is ignored). Empty = all. */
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
    if (!input.value.trim()) { entry.selected = null; afterSelection(entry); return; }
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

  const thumbKey = () => effTemplate() + (effTemplate() === 'custom' && customTpl ? customTpl.name : '');

  function drawGray(canvas, img) {
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(img.width, img.height);
    for (let i = 0, j = 0; i < img.pixels.length; i++, j += 4) {
      data.data[j] = data.data[j + 1] = data.data[j + 2] = img.pixels[i];
      data.data[j + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    if (effTemplate() === 'custom' && customTpl) {
      // your own template shows underneath, as in the PDF
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(customTpl.source, 0, 0, img.width, img.height);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  async function fillThumbs(entry, det) {
    const grid = det.querySelector('.thumbs');
    grid.innerHTML = entry.note.pages.map((p) => `<button type="button" class="pg" data-pg="${p.index}" aria-pressed="${isSel(entry, p.index)}" aria-label="${esc(t('pageN', p.index + 1))}">
        <span class="ph"></span><span class="num">${p.index + 1}</span>
        <span class="zoom" role="img" aria-label="${esc(t('viewPage', p.index + 1))}"><svg viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5 17 17"/></svg></span>
      </button>`).join('');
    const key = thumbKey();
    if (!entry.thumbs || entry.thumbs.key !== key) entry.thumbs = { key, map: new Map(), running: false };
    const put = (g, i, img) => {
      const slotEl = g.querySelector(`.pg[data-pg="${i}"] .ph`);
      if (!slotEl) return;
      const c = document.createElement('canvas');
      drawGray(c, img);
      slotEl.replaceWith(c);
    };
    for (const [i, img] of entry.thumbs.map) put(grid, i, img);
    const missing = entry.note.pages.map((p) => p.index).filter((i) => !entry.thumbs.map.has(i));
    if (!missing.length || entry.thumbs.running) return;
    const th = entry.thumbs;
    th.running = true;
    try {
      await pool.run(entry.file, entry.note, missing, { keep: effTemplate() === 'keep', thumb: 150 }, (m) => {
        const img = m.pixels && m.width <= 150 ? { width: m.width, height: m.height, pixels: m.pixels } : null;
        if (!img) return;
        th.map.set(m.index, img);
        if (entry.thumbs === th) {
          const g = $('#file-' + entry.id + ' details.pages[open] .thumbs');
          if (g) put(g, m.index, img);
        }
      });
    } catch { /* thumbnails are optional */ }
    th.running = false;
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
    await pool.run(entry.file, entry.note, [i], { keep: effTemplate() === 'keep', thumb: 960 }, (m) => {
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

  /** A finished PDF no longer holds once the settings, the title or the names change. */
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
    const days = n ? datesCount(n) : 0;
    li.innerHTML = `
      <div class="file-head">
        <div>
          <div class="file-name">${esc(entry.name)}</div>
          ${n ? `<p class="stats">${esc([t('pages', n.pages.length), t('headings', n.titles.length), t('starsCount', stars), days ? t('datesCount', days) : ''].filter(Boolean).join(' · '))}</p>` : ''}
        </div>
        <button type="button" class="icon" data-act="remove" aria-label="${esc(t('removeFile'))}: ${esc(entry.name)}">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15"/></svg></button>
      </div>
      ${n ? `<div class="fields">
          <label class="field"><span>${esc(t('titleLabel'))}</span>
            <input type="text" data-act="title" value="${esc(entry.title)}" spellcheck="false"></label>
          <label class="field"><span>${esc(t('subtitleLabel'))}</span>
            <input type="text" data-act="subtitle" value="${esc(entry.subtitle || '')}" placeholder="${esc(t('subtitlePh'))}" spellcheck="false"></label>
        </div>
        <details class="pages"${entry.pagesOpen ? ' open' : ''}>
          <summary>${esc(t('pagesTitle'))} <span class="count">${esc(t('pagesCount', selectedCount(entry), n.pages.length))}</span></summary>
          <div class="body">
            <p class="hint">${esc(t('pagesHint'))}</p>
            <div class="range-row">
              <input type="text" data-act="range" value="${esc(formatRanges(entry))}" placeholder="${esc(t('rangePh'))}" aria-label="${esc(t('range'))}" spellcheck="false" inputmode="numeric">
              <button type="button" class="btn" data-act="range-apply">${esc(t('apply'))}</button>
              <button type="button" class="btn" data-act="sel-all">${esc(t('all'))}</button>
              <button type="button" class="btn" data-act="sel-none">${esc(t('none'))}</button>
            </div>
            <div class="thumbs"></div>
          </div>
        </details>
        ${heads.length ? `<details class="names"${entry.namesOpen ? ' open' : ''}>
          <summary>${esc(t('names'))} <span class="count">${entry.names.size ? `${entry.names.size} / ` : ''}${heads.length}</span></summary>
          <div class="body">
            <div class="howto">
              <p>${esc(t('namesHow'))}</p>
              <p>${esc(t('namesExampleLabel'))}</p>
              <pre class="example">${esc(t('namesExample'))}</pre>
              <p>${esc(t('namesTips'))}</p>
            </div>
            <div class="row-actions">
              <label class="btn primary file-btn">${esc(t('uploadNames'))}<input type="file" accept=".txt,.csv,.tsv,text/plain,text/csv" data-act="import"></label>
              <button type="button" class="btn" data-act="export">${esc(t('downloadList'))}</button>
              <button type="button" class="link" data-act="clear">${esc(t('clearNames'))}</button>
            </div>
            <p class="notice" role="status">${esc(entry.namesNotice || '')}</p>
            <ol class="name-list"></ol>
          </div>
        </details>` : ''}` : ''}
      ${entry.status === 'reading' ? '<div class="progress"><div class="bar indeterminate"><span></span></div></div>' : ''}
      <div class="progress work" ${entry.status === 'working' ? '' : 'hidden'}><div class="bar"><span></span></div><span class="ptext"></span></div>
      ${entry.error ? `<p class="error" role="alert">${esc(entry.error)}</p>` : ''}
      <div class="row-actions actions">${actionsHtml(entry)}</div>`;
    if (entry.status === 'working') updateProgress(entry);
    const pdet = li.querySelector('details.pages');
    if (pdet) {
      pdet.addEventListener('toggle', () => { entry.pagesOpen = pdet.open; if (pdet.open) fillThumbs(entry, pdet); });
      if (pdet.open) fillThumbs(entry, pdet);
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
    const s = slot();
    ol.innerHTML = heads.map((h, i) => `<li style="--lv:${s.levels[styleIndex(h.style)] - 1}">
        <span class="thumb" data-tid="${h.id}"></span>
        <input type="text" data-tid="${h.id}" placeholder="${esc(autos[i])}" value="${esc(entry.names.get(h.id) || '')}" aria-label="${esc(autos[i])}">
      </li>`).join('');
    for (const h of heads) {
      const px = await titlePixels(entry, h);
      const slotEl = ol.querySelector(`.thumb[data-tid="${h.id}"]`);
      if (px && slotEl && !slotEl.firstChild) slotEl.appendChild(grayToCanvas(px));
    }
  }

  function updateProgress(entry) {
    const li = $('#file-' + entry.id);
    if (!li) return;
    const box = li.querySelector('.progress.work');
    if (!box) return;
    box.hidden = false;
    const bar = box.querySelector('.bar span'), txt = box.querySelector('.ptext');
    if (!bar || !txt) return;
    if (entry.building) { bar.style.width = '100%'; txt.textContent = t('building'); return; }
    const [a, b] = entry.progress || [0, 1];
    bar.style.width = `${(a / b) * 100}%`;
    txt.textContent = t('converting', a, b);
  }

  function renderGlobal() {
    $('#global').hidden = files.filter((f) => f.note).length < 2;
    $('#zip').hidden = files.filter((f) => f.status === 'done').length < 2;
  }

  /* ------------------------------------- events ------------------------------------- */
  const drop = $('#drop');
  const picker = $('#picker');
  $('#choose').addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => { addFiles([...picker.files]); picker.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer && e.dataTransfer.files.length && !drop.contains(e.target)) addFiles([...e.dataTransfer.files]); });

  /** Which option a control changes; also how to find it again after the panel is redrawn. */
  const focusOf = (el) => {
    for (const a of ['data-set', 'data-step', 'data-colour', 'data-alpha', 'data-inc', 'data-flag', 'data-sec', 'data-slot']) {
      if (el.hasAttribute(a)) {
        const more = ['data-val', 'data-d', 'data-i', 'data-n', 'data-a'].filter((b) => el.hasAttribute(b)).map((b) => `[${b}="${el.getAttribute(b)}"]`).join('');
        return `[${a}="${el.getAttribute(a)}"]${more}`;
      }
    }
    return null;
  };

  // One colour well open at a time; a click elsewhere or Escape closes it.
  const closeWells = (except) => { for (const d of document.querySelectorAll('details.well[open]')) if (d !== except) d.open = false; };
  document.addEventListener('toggle', (e) => { if (e.target.matches && e.target.matches('details.well') && e.target.open) closeWells(e.target); }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector('details.well[open]');
    if (open) { open.open = false; open.querySelector('summary').focus(); }
  });

  document.addEventListener('click', async (e) => {
    if (!e.target.closest('details.well')) closeWells(null);
    const langBtn = e.target.closest('.lang button');
    if (langBtn) { lang = langBtn.dataset.lang; store.set('lang', lang); applyStaticText(); renderSettings(); renderFiles(); renderInfo(); return; }

    // ---- settings panel ----
    const slotBtn = e.target.closest('[data-slot]');
    if (slotBtn) { cfg.active = Number(slotBtn.dataset.slot); settingsChanged(true, focusOf(slotBtn)); files.forEach(renderFile); return; }
    if (e.target.closest('#reset')) { cfg.slots[cfg.active] = standard(); settingsChanged(true); files.forEach(renderFile); return; }
    const secBtn = e.target.closest('[data-sec]');
    if (secBtn) {
      const id = secBtn.dataset.sec;
      cfg.open = cfg.open.includes(id) ? cfg.open.filter((x) => x !== id) : [...cfg.open, id];
      saveSettings(); renderSettings(focusOf(secBtn)); return;
    }
    const s = slot();
    const setBtn = e.target.closest('[data-set]');
    if (setBtn) {
      const key = setBtn.dataset.set, val = setBtn.dataset.val;
      if (key.startsWith('level:')) s.levels[Number(key.slice(6))] = Number(val);
      else if (key === 'template' && val === 'custom' && !customTpl) { s.template = 'custom'; settingsChanged(true); $('#tpl-file')?.click(); return; }
      else s[key] = typeof STANDARD[key] === 'boolean' ? val === 'true' : val;
      const relist = key.startsWith('level:') || key === 'template';
      settingsChanged(key === 'template', focusOf(setBtn));
      if (relist) files.forEach((f) => { if (f.namesOpen || key === 'template') renderFile(f); });
      return;
    }
    const step = e.target.closest('[data-step]');
    if (step) {
      const k = step.dataset.step;
      s[k] = Math.max(Number(step.dataset.min), Math.min(Number(step.dataset.max), s[k] + Number(step.dataset.d)));
      settingsChanged(false, focusOf(step)); return;
    }
    const sw = e.target.closest('[data-colour]');
    if (sw) {
      const i = Number(sw.dataset.i), n = Number(sw.dataset.n);
      if (sw.dataset.colour === 'ink') s.ink[i] = n;
      else s.head[i] = { ...s.head[i], [sw.dataset.colour]: n };
      settingsChanged(false, `[data-well="${sw.dataset.colour}:${i}"] > summary`); return;
    }
    const al = e.target.closest('[data-alpha]');
    if (al) { const i = Number(al.dataset.alpha); s.head[i] = { ...s.head[i], alpha: Number(al.dataset.a) }; settingsChanged(false, focusOf(al)); return; }
    if (e.target.closest('[data-stamp-reset]')) { s.stampSpot = null; settingsChanged(false); return; }
    if (e.target.closest('[data-tpl-drop]')) { customTpl = null; customTplState = ''; settingsChanged(true); return; }

    // ---- pages and viewer ----
    const pg = e.target.closest('.pg');
    if (pg) { onThumbClick(pg, e); return; }
    if (e.target.closest('#v-close')) { $('#viewer').close(); return; }
    if (e.target.closest('#v-prev')) { viewerStep(-1); return; }
    if (e.target.closest('#v-next')) { viewerStep(1); return; }

    // ---- file cards ----
    const li = e.target.closest('.file');
    if (!li) return;
    const entry = files.find((f) => 'file-' + f.id === li.id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!entry || !act) return;
    if (act === 'remove') { files.splice(files.indexOf(entry), 1); renderFiles(); renderSettings(); }
    else if (act === 'convert') convert(entry);
    else if (act === 'sel-all') { entry.selected = null; afterSelection(entry); }
    else if (act === 'sel-none') { entry.selected = new Set(); afterSelection(entry); }
    else if (act === 'range-apply') applyRange(entry);
    else if (act === 'open' && entry.result) {
      const url = URL.createObjectURL(entry.result.blob);
      const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } else if (act === 'download' && entry.result) {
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
    const s = slot();
    const inc = e.target.closest('[data-inc]');
    if (inc) { s.include[Number(inc.dataset.inc)] = inc.checked; settingsChanged(false, focusOf(inc)); files.forEach(renderFile); return; }
    const flag = e.target.closest('[data-flag]');
    if (flag) { s[flag.dataset.flag] = flag.checked; settingsChanged(false, focusOf(flag)); return; }
    if (e.target.dataset && e.target.dataset.act === 'range') { const li = e.target.closest('.file'); const en = li && files.find((f) => 'file-' + f.id === li.id); if (en) applyRange(en); return; }
    const li = e.target.closest('.file');
    const entry = li && files.find((f) => 'file-' + f.id === li.id);
    if (!entry) return;
    if (e.target.dataset.act === 'import' && e.target.files[0]) {
      const lines = parseNamesFile(await e.target.files[0].text());
      const heads = includedHeadings(entry);
      // Greedy: line i → heading i, until either runs out. No errors.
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.act === 'range') {
      const li = e.target.closest('.file');
      const en = li && files.find((f) => 'file-' + f.id === li.id);
      if (en) applyRange(en);
    }
  });

  document.addEventListener('input', (e) => {
    const rg = e.target.closest && e.target.closest('[data-range]');
    if (rg) {
      slot()[rg.dataset.range] = rg.value.slice(0, 20);
      saveSettings();
      const ok = document.querySelector(`[data-ok="${rg.dataset.range}"]`);
      if (ok) ok.textContent = rangeOk(rg.value);
      files.forEach((f) => { stale(f); renderActions(f); });
      return;
    }
    const li = e.target.closest('.file');
    const entry = li && files.find((f) => 'file-' + f.id === li.id);
    if (!entry) return;
    if (e.target.dataset.act === 'title') entry.title = e.target.value;
    else if (e.target.dataset.act === 'subtitle') entry.subtitle = e.target.value;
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
          <span class="bv">${esc(v.toLocaleString(lang, { maximumFractionDigits: digits }))} ${esc(t(unit))}</span>
          <span class="track"><span class="fill" style="width:${Math.max(1.2, (v / max) * 100)}%"></span></span>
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
}
