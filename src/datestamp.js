/*
 * datestamp.js — the fifteen date designs of Ink Date, drawn in the browser.
 *
 * A line-by-line port of the plugin's DateDesigns.kt: the same layouts, sizes and Computer
 * Modern fonts, so a date the website puts on a page looks like the one Ink Date puts there on
 * the tablet. Each design is drawn twice, once to measure and once to draw, into a canvas the
 * size of the date; the PDF gets it as a small picture, like the tablet does.
 */
const DATE_DESIGNS = ['classic', 'theorem', 'smallcaps', 'framed', 'margin', 'title', 'section', 'roman', 'minimal', 'journal', 'block', 'leaf', 'stamp', 'mono', 'heading'];
const DATE_SIZE_SCALE = { XS: 0.65, S: 0.8, M: 1, L: 1.25, XL: 1.55 };
const DATE_FAMILIES = ['serif', 'serifBold', 'serifItalic', 'sans', 'sansBold', 'mono', 'monoBold', 'serifDisplayItalic'];

const DATE_WORDS = {
  en: {
    weekdays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    head: 'Date.', of: '',
  },
  es: {
    weekdays: ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'],
    months: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
    head: 'Fecha.', of: 'de ',
  },
};

let dateFontsReady = null;
/** Loads the eight typefaces once (they are only needed when dates are used). */
function loadDateFonts() {
  if (!dateFontsReady) {
    dateFontsReady = Promise.all(DATE_FAMILIES.map(async (k) => {
      const face = new FontFace(`ID-${k}`, `url(${DATE_FONTS[k]})`);
      document.fonts.add(await face.load());
    })).then(() => true, () => { dateFontsReady = null; return false; });
  }
  return dateFontsReady;
}

const pad2 = (n) => (n < 10 ? '0' : '') + n;
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The strings of one date (y, m 1-12, d), in the order and language chosen. Mirrors dates.ts. */
function dateTextFor(y, m, d, s, language) {
  const W = DATE_WORDS[language] || DATE_WORDS.en;
  const wdi = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const weekday = W.weekdays[wdi];
  const month = W.months[m - 1];
  const mon = month.slice(0, 3);
  const MON = mon.toUpperCase();
  const day = String(d), year = String(y);
  const of = W.of;
  let long = `${day} ${of}${month} ${of}${year}`;
  let short = `${day} ${MON} ${year}`;
  if (s.order === 'mdy') { long = `${language === 'es' ? month : month} ${day}, ${year}`; short = `${MON} ${day} ${year}`; }
  else if (s.order === 'ymd') { long = `${year} ${month} ${day}`; short = `${year} ${MON} ${day}`; }
  const dd = s.zero ? pad2(d) : String(d);
  const mm = s.zero ? pad2(m) : String(m);
  const nyear = s.shortYear ? pad2(y % 100) : year;
  const numeric = (s.order === 'mdy' ? [mm, dd, nyear] : s.order === 'ymd' ? [nyear, mm, dd] : [dd, mm, nyear]).join(s.sep);
  const dm = s.order === 'mdy' || s.order === 'ymd' ? `${mm}${s.sep}${dd}` : `${dd}${s.sep}${mm}`;
  const num = !!s.monthNumber;
  return {
    weekday, wd3: weekday.slice(0, 3), day, month, mon, year,
    long: num ? numeric : long, short: num ? numeric : short, numeric,
    monthFirst: s.order === 'mdy', monthNum: m, yearFirst: s.order === 'ymd',
    numMonth: num, mm, dm, nyear, sep: s.sep, head: W.head,
    monthYear(upper = true) { return num ? mm + s.sep + nyear : (upper ? mon.toUpperCase() : mon) + ' ' + year; },
  };
}

/* ------------------------------ drawing surface ------------------------------ */
const BLACK = '#000000', DARK = '#9d9d9d', WHITE = '#ffffff';

function canvasGfx(ctx) {
  const set = (font, size) => { ctx.font = `${size}px "ID-${font}"`; };
  return {
    draw: false,
    measure(font, size, text) { set(font, size); return ctx.measureText(text).width; },
    capHeight(font, size) { set(font, size); return ctx.measureText('H').actualBoundingBoxAscent; },
    ascent(font, size) { set(font, size); const m = ctx.measureText('H'); return m.fontBoundingBoxAscent ?? size * 0.9; },
    text(x, y, text, font, size, color) { if (!this.draw) return; set(font, size); ctx.fillStyle = color; ctx.fillText(text, x, y); },
    rect(l, t, r, b, color) { if (!this.draw) return; ctx.fillStyle = color; ctx.fillRect(l, t, r - l, b - t); },
    roundRect(l, t, r, b, radius, fill, stroke, sw) {
      if (!this.draw) return;
      const path = (a, bb, c, d) => { ctx.beginPath(); ctx.roundRect(a, bb, c - a, d - bb, radius); };
      if (fill) { path(l, t, r, b); ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { const h = sw / 2; path(l + h, t + h, r - h, b - h); ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.stroke(); }
    },
  };
}

const tw = (g, f, size, t, track = 0) => (track === 0 ? g.measure(f, size, t)
  : [...t].reduce((a, ch) => a + g.measure(f, size, ch), 0) + track * Math.max(0, [...t].length - 1));
function txt(g, x, y, t, f, size, c, track = 0) {
  if (track === 0) { g.text(x, y, t, f, size, c); return; }
  let cx = x;
  for (const ch of t) { g.text(cx, y, ch, f, size, c); cx += g.measure(f, size, ch) + track; }
}
const sz = (w, h) => ({ width: Math.ceil(w), height: Math.ceil(h) });

function toRoman(n) {
  const vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
  const syms = ['M', 'CM', 'D', 'CD', 'C', 'XC', 'L', 'XL', 'X', 'IX', 'V', 'IV', 'I'];
  let v = Math.min(3999, Math.max(1, n)), out = '';
  vals.forEach((x, i) => { while (v >= x) { out += syms[i]; v -= x; } });
  return out;
}

/* ---------------------------------- designs ---------------------------------- */
const D = {
  classic(g, d, s, wd) {
    const fs = 46 * s, t1 = wd ? d.weekday + ', ' : '';
    const w1 = tw(g, 'serifItalic', fs, t1), w = w1 + tw(g, 'serif', fs, d.long), pad = 6 * s;
    const base = pad + g.ascent('serif', fs);
    if (t1) txt(g, pad, base, t1, 'serifItalic', fs, BLACK);
    txt(g, pad + w1, base, d.long, 'serif', fs, BLACK);
    return sz(w + 2 * pad + 4 * s, fs * 1.35 + 2 * pad);
  },
  theorem(g, d, s, wd) {
    const fs = 40 * s, pad = 6 * s, head = d.head + ' ';
    const body = (wd ? d.weekday + ', ' : '') + d.long + '.';
    const hw = tw(g, 'serifBold', fs, head), base = pad + g.ascent('serif', fs);
    txt(g, pad, base, head, 'serifBold', fs, BLACK);
    txt(g, pad + hw, base, body, 'serifItalic', fs, BLACK);
    return sz(hw + tw(g, 'serifItalic', fs, body) + 2 * pad + 4 * s, fs * 1.35 + 2 * pad);
  },
  smallcaps(g, d, s, wd) {
    const fs = 42 * s, sc = fs * 0.76, tr = 1.6 * s, pad = 6 * s;
    const text = (wd ? d.weekday + ', ' : '') + d.long;
    let w = 0;
    const runs = [];
    for (const ch of text) {
      const small = ch !== ch.toUpperCase() && ch === ch.toLowerCase();
      const t = small ? ch.toUpperCase() : ch, size = small ? sc : fs;
      runs.push([t, size, w]);
      w += g.measure('serif', size, t) + tr;
    }
    const base = pad + g.ascent('serif', fs);
    for (const [t, size, x] of runs) g.text(pad + x, base, t, 'serif', size, BLACK);
    return sz(w + 2 * pad, fs * 1.35 + 2 * pad);
  },
  framed(g, d, s, wd) {
    const fs = 38 * s, pad = 4 * s, px = 18 * s, py = 13 * s, line = 1.6 * s;
    const t1 = wd ? d.weekday + ', ' : '';
    const w1 = tw(g, 'serifItalic', fs, t1), w = w1 + tw(g, 'serif', fs, d.long), ch = g.capHeight('serif', fs);
    const bw = w + 2 * px, bh = ch + 2 * py + fs * 0.22;
    g.rect(pad, pad, pad + bw, pad + line, BLACK);
    g.rect(pad, pad + bh - line, pad + bw, pad + bh, BLACK);
    g.rect(pad, pad, pad + line, pad + bh, BLACK);
    g.rect(pad + bw - line, pad, pad + bw, pad + bh, BLACK);
    const base = pad + py + ch;
    if (t1) txt(g, pad + px, base, t1, 'serifItalic', fs, BLACK);
    txt(g, pad + px + w1, base, d.long, 'serif', fs, BLACK);
    return sz(bw + 2 * pad, bh + 2 * pad);
  },
  margin(g, d, s, wd) {
    const fs = 30 * s, big = 38 * s, pad = 6 * s, gap = 12 * s, rule = 2 * s, ruleGap = 14 * s;
    const lines = [];
    if (wd) lines.push([d.weekday, fs]);
    if (d.numMonth) lines.push([d.numeric, big]);
    else { lines.push([d.monthFirst ? d.month + ' ' + d.day : d.day + ' ' + d.month, big]); lines.push([d.year, fs]); }
    const width = Math.max(...lines.map(([t, size]) => tw(g, 'serifItalic', size, t)));
    let y = pad;
    lines.forEach(([t, size], i) => {
      y += (i === 0 ? 0 : gap) + g.capHeight('serifItalic', size);
      txt(g, pad + width - tw(g, 'serifItalic', size, t), y, t, 'serifItalic', size, size === big ? BLACK : DARK);
    });
    const x = pad + width + ruleGap;
    g.rect(x, pad - 2 * s, x + rule, y + 8 * s, BLACK);
    return sz(x + rule + pad, y + 8 * s + pad);
  },
  title(g, d, s, wd) {
    const big = 42 * s, small = 26 * s, side = 28 * s, pad = 4 * s, rule = 1.4 * s;
    const wBig = tw(g, 'serif', big, d.long), wSmall = wd ? tw(g, 'serifItalic', small, d.weekday) : 0;
    const width = Math.max(wBig, wSmall) + 2 * side;
    let y = pad;
    g.rect(pad, y, pad + width, y + rule, BLACK);
    y += rule + 18 * s + g.capHeight('serif', big);
    txt(g, pad + (width - wBig) / 2, y, d.long, 'serif', big, BLACK);
    if (wd) { y += 12 * s + g.capHeight('serifItalic', small); txt(g, pad + (width - wSmall) / 2, y, d.weekday, 'serifItalic', small, DARK); }
    y += 18 * s;
    g.rect(pad, y, pad + width, y + rule, BLACK);
    return sz(width + 2 * pad, y + rule + pad);
  },
  section(g, d, s, wd) {
    const fs = 42 * s, small = 28 * s, pad = 6 * s, head = '\u00A7 ' + d.long;
    const hw = tw(g, 'serifBold', fs, head), base = pad + g.ascent('serifBold', fs);
    txt(g, pad, base, head, 'serifBold', fs, BLACK);
    let width = hw;
    if (wd) { const gap = 20 * s; txt(g, pad + hw + gap, base, d.weekday, 'serifItalic', small, DARK); width += gap + tw(g, 'serifItalic', small, d.weekday) + 3 * s; }
    return sz(width + 2 * pad, fs * 1.35 + 2 * pad);
  },
  roman(g, d, s, wd) {
    const fs = 42 * s, small = 18 * s, pad = 6 * s, tr = 1.5 * s, gap = 16 * s, dot = 2.6 * s;
    const day = toRoman(+d.day || 1);
    const month = d.numMonth ? toRoman(d.monthNum) : d.month.toUpperCase();
    const year = toRoman(+d.year || 2000);
    const parts = d.yearFirst ? [year, month, day] : d.monthFirst ? [month, day, year] : [day, month, year];
    const widths = parts.map((p) => tw(g, 'serif', fs, p, tr));
    const line = widths.reduce((a, b) => a + b, 0) + (parts.length - 1) * (2 * gap);
    const ch = g.capHeight('serif', fs);
    let base = pad + ch, width = line;
    if (wd) {
      const w = d.weekday.toUpperCase(), wtr = 3 * s, ww = tw(g, 'serif', small, w, wtr);
      width = Math.max(width, ww);
      const sb = pad + g.capHeight('serif', small);
      txt(g, pad + (width - ww) / 2, sb, w, 'serif', small, DARK, wtr);
      base = sb + 16 * s + ch;
    }
    let x = pad + (width - line) / 2;
    parts.forEach((p, i) => {
      txt(g, x, base, p, 'serif', fs, BLACK, tr);
      x += widths[i];
      if (i < parts.length - 1) {
        const cx = x + gap, cy = base - ch * 0.42;
        g.roundRect(cx - dot, cy - dot, cx + dot, cy + dot, dot, BLACK, null, 0);
        x += 2 * gap;
      }
    });
    return sz(width + 2 * pad, base + pad + 4 * s);
  },
  minimal(g, d, s, wd) {
    const big = 46 * s, small = 20 * s, pad = 6 * s, tr = 1.5 * s;
    const yearText = d.numMonth ? d.nyear : d.year;
    const main = d.numMonth && d.yearFirst ? d.sep + d.dm : d.numMonth ? d.dm + d.sep
      : d.monthFirst ? d.mon.toLowerCase() + ' ' + d.day + ' ' : d.day + ' ' + d.mon.toLowerCase() + ' ';
    const mw = tw(g, 'sans', big, main), yw = tw(g, 'sans', big, yearText), wday = d.weekday.toLowerCase();
    let base = pad + g.capHeight('sans', big), width = mw + yw;
    if (wd) {
      const wb = pad + g.capHeight('sans', small);
      txt(g, pad, wb, wday, 'sans', small, DARK, tr);
      base = wb + 14 * s + g.capHeight('sans', big);
      width = Math.max(width, tw(g, 'sans', small, wday, tr));
    }
    if (d.numMonth && d.yearFirst) { txt(g, pad, base, yearText, 'sans', big, DARK); txt(g, pad + yw, base, main, 'sans', big, BLACK); }
    else { txt(g, pad, base, main, 'sans', big, BLACK); txt(g, pad + mw, base, yearText, 'sans', big, DARK); }
    return sz(width + 2 * pad, base + pad + 4 * s);
  },
  block(g, d, s, wd) {
    const big = 88 * s, lab = 15 * s, tr = 3 * s, pad = 6 * s;
    const top = d.wd3.toUpperCase(), bottom = d.monthYear();
    const wTop = wd ? tw(g, 'sansBold', lab, top, tr) : 0, wBig = tw(g, 'sans', big, d.day), wBottom = tw(g, 'sansBold', lab, bottom, tr);
    const col = Math.max(wTop, wBig, wBottom, 60 * s), cx = pad + col / 2;
    let y = pad;
    if (wd) { y += g.capHeight('sansBold', lab); txt(g, cx - wTop / 2, y, top, 'sansBold', lab, DARK, tr); y += 14 * s; }
    y += g.capHeight('sans', big);
    txt(g, cx - wBig / 2, y, d.day, 'sans', big, BLACK);
    y += 14 * s;
    g.rect(cx - 18 * s, y, cx + 18 * s, y + 2 * s, BLACK);
    y += 2 * s + 12 * s + g.capHeight('sansBold', lab);
    txt(g, cx - wBottom / 2, y, bottom, 'sansBold', lab, DARK, tr);
    return sz(col + 2 * pad, y + pad + 2 * s);
  },
  journal(g, d, s, wd) {
    const big = 112 * s, itSize = 40 * s, sc = 26 * s;
    const nw = tw(g, 'serif', big, d.day), ch = g.capHeight('serif', big);
    const top = wd ? d.weekday : d.numMonth ? d.mm + d.sep + d.nyear : d.month;
    const bot = wd ? (d.numMonth ? d.mm + d.sep + d.nyear : d.month.toUpperCase() + ' ' + d.year) : d.numMonth ? '' : d.year;
    const tr = 3 * s, gap = 22 * s, pad = 8 * s;
    const rw = Math.max(tw(g, 'serifItalic', itSize, top), tw(g, 'serif', sc, bot, tr));
    const base = pad + ch;
    txt(g, pad, base, d.day, 'serif', big, BLACK);
    let x = pad + nw + gap;
    g.rect(x, pad + 4 * s, x + 2 * s, base, BLACK);
    x += 2 * s + gap;
    txt(g, x, pad + ch * 0.48, top, 'serifItalic', itSize, BLACK);
    txt(g, x, base, bot, 'serif', sc, DARK, tr);
    return sz(x + rw + pad + 6 * s, base + pad + 4 * s);
  },
  leaf(g, d, s, wd) {
    const w = 150 * s, band = 40 * s, h = (wd ? 178 : 150) * s, pad = 4 * s, x0 = pad, y0 = pad, r = 10 * s;
    g.roundRect(x0, y0, x0 + w, y0 + h, r, WHITE, BLACK, 3 * s);
    g.roundRect(x0, y0, x0 + w, y0 + band, r, BLACK, null, 0);
    g.rect(x0, y0 + band - r, x0 + w, y0 + band, BLACK);
    const m = 22 * s, mt = d.monthYear(), mtr = 2.5 * s;
    txt(g, x0 + (w - tw(g, 'sansBold', m, mt, mtr)) / 2, y0 + band / 2 + g.capHeight('sansBold', m) / 2, mt, 'sansBold', m, WHITE, mtr);
    const big = 84 * s;
    txt(g, x0 + (w - tw(g, 'serif', big, d.day)) / 2, y0 + band + 12 * s + g.capHeight('serif', big), d.day, 'serif', big, BLACK);
    if (wd) {
      const t = d.weekday.toUpperCase(), room = w - 20 * s;
      let f = 17 * s, tr = 3 * s;
      while (tw(g, 'sansBold', f, t, tr) > room && tr > 0.6 * s) tr -= 0.5 * s;
      const tw0 = tw(g, 'sansBold', f, t, tr);
      if (tw0 > room) f *= room / tw0;
      txt(g, x0 + (w - tw(g, 'sansBold', f, t, tr)) / 2, y0 + h - 14 * s, t, 'sansBold', f, DARK, tr);
    }
    return sz(w + 2 * pad, h + 2 * pad);
  },
  stamp(g, d, s, wd) {
    const f = 34 * s, tr = 4 * s, parts = [];
    if (wd) parts.push([d.wd3.toUpperCase() + '  ', DARK]);
    parts.push([d.short, BLACK]);
    const w = parts.reduce((a, [t]) => a + tw(g, 'monoBold', f, t, tr) + tr, 0) - tr;
    const px = 22 * s, py = 14 * s, ch = g.capHeight('monoBold', f), bw = w + 2 * px, bh = ch + 2 * py, pad = 4 * s;
    g.roundRect(pad, pad, pad + bw, pad + bh, 8 * s, null, BLACK, 3 * s);
    let x = pad + px;
    for (const [t, c] of parts) { txt(g, x, pad + py + ch, t, 'monoBold', f, c, tr); x += tw(g, 'monoBold', f, t, tr) + tr; }
    return sz(bw + 2 * pad, bh + 2 * pad);
  },
  mono(g, d, s, wd) {
    const f = 44 * s, gf = 26 * s, ch = g.capHeight('mono', f), pad = 6 * s;
    const main = d.numMonth ? d.numeric : d.short, w = tw(g, 'mono', f, main);
    const tail = '  ' + d.weekday.toLowerCase(), extra = wd ? tw(g, 'mono', gf, tail) : 0;
    const width = w + extra + 2 * pad, base = pad + ch;
    txt(g, pad, base, main, 'mono', f, BLACK);
    if (wd) txt(g, pad + w, base, tail, 'mono', gf, DARK);
    g.rect(pad, base + 12 * s, width - pad, base + 14 * s, BLACK);
    return sz(width, ch + 18 * s + 2 * pad);
  },
  heading(g, d, s, wd) {
    const f = 64 * s, gf = 30 * s;
    const main = d.numMonth && wd ? d.weekday : d.numMonth ? d.dm : wd ? d.weekday + ' ' + d.day : d.monthFirst ? d.month + ' ' + d.day : d.day + ' ' + d.month;
    const sub = d.numMonth && wd ? d.numeric : d.numMonth ? d.nyear : wd ? d.month + ' ' + d.year : d.year;
    const ch = g.capHeight('serifDisplayItalic', f), gap = 18 * s, pad = 6 * s;
    const width = Math.max(560 * s, tw(g, 'serifDisplayItalic', f, main) + gap + tw(g, 'serif', gf, sub)) + 2 * pad;
    const base = pad + ch;
    txt(g, pad, base, main, 'serifDisplayItalic', f, BLACK);
    txt(g, width - pad - tw(g, 'serif', gf, sub), base, sub, 'serif', gf, DARK);
    g.rect(pad, base + 16 * s, width - pad, base + 17.5 * s, BLACK);
    return sz(width, ch + 26 * s + 2 * pad);
  },
};

/** Draws one design into a new canvas: {canvas, width, height}. scale already includes the size. */
function drawDateDesign(design, text, scale, weekday) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const g = canvasGfx(ctx);
  const fn = D[design] || D.classic;
  const size = fn(g, text, scale, weekday);
  c.width = Math.max(1, size.width); c.height = Math.max(1, size.height);
  ctx.textBaseline = 'alphabetic';
  g.draw = true;
  fn(g, text, scale, weekday);
  return { canvas: c, width: c.width, height: c.height };
}

/** Where the date goes on a page of w × h: the chosen spot, else the top right corner (as Ink Date). */
function datePlace(w, h, page, spot) {
  if (spot) {
    const left = Math.round(Math.min(Math.max(0, spot.x * page.width), Math.max(0, page.width - w)));
    const top = Math.round(Math.min(Math.max(0, spot.y * page.height), Math.max(0, page.height - h)));
    return { x: left, y: top };
  }
  const mx = Math.round(page.width * 0.045), my = Math.round(page.height * 0.035);
  return { x: Math.round(mx + Math.max(0, page.width - 2 * mx - w)), y: my };
}

/** dd mm yyyy with spaces, dots, commas, dashes or slashes → {y, m, d}, or null (ignored). */
function parseTypedDate(text) {
  const m = String(text || '').trim().match(/^(\d{1,2})[\s.,\-/]+(\d{1,2})[\s.,\-/]+(\d{4})$/);
  if (!m) return null;
  const d = +m[1], mo = +m[2], y = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || y < 1900 || y > 2200) return null;
  const len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= len ? { y, m: mo, d } : null;
}
