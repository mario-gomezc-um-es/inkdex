/*
 * calendar.js — calendar pages, as the Inkdex plugin draws them.
 *
 * A calendar of the days the notebook was written on: the date each page was created (its
 * PAGEID starts with P + yyyymmddhhmmss) and the dates Ink Date leaves as keywords
 * («2026-12-15»). Days with notes are black and link to their first page; days in the
 * notebook's span without notes are gray; days outside it are pale. Laid out as months of
 * days, months of the year, or weeks of the year, in one of four looks, centred on the page.
 *
 * This is a line-by-line port of the calendar in the plugin's C core (native/src/inkdex.c),
 * so the web and the tablet make the same pages.
 */

export const CAL_LAYOUTS = ['days', 'months', 'weeks'];
export const CAL_STYLES = ['latex', 'methods', 'dots', 'blocks'];
export const CAL_SIZES = { xs: 0, s: 1, m: 2, l: 3 };

const CL_DAYS = 0, CL_MONTHS = 1, CL_WEEKS = 2;
const CS_LATEX = 0, CS_METHODS = 1, CS_DOTS = 2;

// Measures for a 1920 px wide page (Manta), scaled for other models (same as the index).
const MARGIN_X = 137, HEADER_TOP = 110, BOTTOM_MARGIN = 140;

/* ------------------------------- dates -------------------------------- */

export function daysFromCivil(y, m, d) {
  y -= m <= 2 ? 1 : 0;
  const era = Math.trunc((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(z) {
  z += 719468;
  const era = Math.trunc((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  let y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  if (m <= 2) y += 1;
  return [y, m, d];
}

/** 0 = Monday … 6 = Sunday (1970-01-01 was a Thursday). */
const weekdayOf = (z) => (((z + 3) % 7) + 7) % 7;
const monthLen = (y, m) => daysFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - daysFromCivil(y, m, 1);
/** Monday of ISO week 1 of year y. */
const isoWeek1 = (y) => { const j4 = daysFromCivil(y, 1, 4); return j4 - weekdayOf(j4); };

/** "20261215…" (compact, from a page id) or "2026-12-15" (a keyword) → day number, or null. */
export function parseDate(s, compact) {
  let y, m, d;
  if (compact) {
    if (!/^\d{8}/.test(s)) return null;
    y = +s.slice(0, 4); m = +s.slice(4, 6); d = +s.slice(6, 8);
  } else {
    s = s.replace(/^ +/, '').replace(/[ \r\n]+$/, '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    y = +s.slice(0, 4); m = +s.slice(5, 7); d = +s.slice(8, 10);
  }
  if (y < 2000 || y > 2200 || m < 1 || m > 12 || d < 1 || d > monthLen(y, m)) return null;
  return daysFromCivil(y, m, d);
}

/**
 * The days of the notebook: pages [{pageId}] in output order and keywords [{page, text}]
 * (output page). Returns null when there are none, else {d0, d1, page[]}: the first output
 * page of each day from d0 to d1, -1 for days without notes.
 */
export function calendarDays(pages, keywords, from = null, to = null) {
  const dd = [], pp = [];
  pages.forEach((p, i) => {
    const id = p.pageId || '';
    const z = id[0] === 'P' ? parseDate(id.slice(1), true) : null;
    if (z !== null) { dd.push(z); pp.push(i); }
  });
  for (const k of keywords || []) {
    if (k.page < 0 || k.page >= pages.length || !k.text) continue;
    const z = parseDate(k.text, false);
    if (z !== null) { dd.push(z); pp.push(k.page); }
  }
  // Only the days between from and to (day numbers), when given
  for (let i = dd.length - 1; i >= 0; i--) {
    if ((from !== null && dd[i] < from) || (to !== null && dd[i] > to)) { dd.splice(i, 1); pp.splice(i, 1); }
  }
  if (!dd.length) return null;
  const d0 = Math.min(...dd), d1 = Math.max(...dd);
  const page = new Array(d1 - d0 + 1).fill(-1);
  dd.forEach((z, i) => { const k = z - d0; if (page[k] < 0 || pp[i] < page[k]) page[k] = pp[i]; });
  return { d0, d1, page };
}

/** First page with notes between two days (inclusive). state 0/1/2 = outside / no notes / notes. */
function calRange(C, a, b) {
  if (b < C.d0 || a > C.d1) return { state: 0, page: -1 };
  a = Math.max(a, C.d0); b = Math.min(b, C.d1);
  for (let z = a; z <= b; z++) if (C.page[z - C.d0] >= 0) return { state: 2, page: C.page[z - C.d0] };
  return { state: 1, page: -1 };
}

/* -------------------------------- layout ------------------------------- */

const CAL_COLS = [[6, 4, 3, 2], [4, 3, 2, 1], [4, 3, 2, 1]];

/**
 * Lays the calendar out on pages of W x H. o: {layout, style, size (0..3), titleSize}.
 * startY >= 0: the first page is shared with the end of the index and starts there; if not
 * even the title and one row fit, it starts on a new page.
 */
export function planCalendar(C, o, W, H, s, startY) {
  const [y0, m0] = civilFromDays(C.d0);
  const [y1, m1] = civilFromDays(C.d1);
  let layout = CAL_LAYOUTS.indexOf(o.layout);
  if (layout < 0) layout = CL_DAYS;
  const style = Math.max(0, CAL_STYLES.indexOf(o.style));
  const months = (y1 - y0) * 12 + (m1 - m0) + 1;
  // Too long for the chosen layout: quietly use weeks, then months.
  if (layout === CL_DAYS && months > 36) layout = CL_WEEKS;
  if (layout === CL_WEEKS && y1 - y0 + 1 > 12) layout = CL_MONTHS;
  const n = layout === CL_DAYS ? months : y1 - y0 + 1;
  const blocks = [];
  for (let i = 0; i < n; i++) {
    if (layout === CL_DAYS) { const k = (m0 - 1) + i; blocks.push({ y: y0 + Math.floor(k / 12), m: (k % 12) + 1 }); }
    else blocks.push({ y: y0 + i, m: 1 });
  }
  const size = o.size >= 0 && o.size <= 3 ? o.size : 2;
  const cols = CAL_COLS[layout][size];
  const cw = W - 2 * MARGIN_X * s, gx = cw * (cols >= 4 ? 0.035 : 0.06);
  const bw = (cw - (cols - 1) * gx) / cols;
  const square = style !== CS_LATEX;
  let cell, bh;
  if (layout === CL_DAYS) { cell = bw / 7; bh = cell * 1.45 + cell * 0.75 + 6 * cell * (square ? 1.0 : 0.8); }
  else if (layout === CL_MONTHS) { cell = bw / 4; bh = cell * 0.62 + 3 * cell * (square ? 0.8 : 0.55); }
  else { cell = bw / 9; bh = cell * 1.6 + 6 * cell * (square ? 1.0 : 0.8); }
  const gy = Math.max(cell * 0.7, 30 * s);
  const used = n < cols ? n : cols;
  const x0 = (W - (used * bw + (used - 1) * gx)) / 2; // centred on the page
  const titleSize = (o.titleSize || 48) * s;
  const titleH = titleSize * 2.1, top = HEADER_TOP * s, bottom = H - BOTTOM_MARGIN * s;
  let page = 0, y, shared = false;
  if (startY >= 0 && startY + 60 * s + titleH + bh <= bottom) { shared = true; y = startY + 60 * s; }
  else y = top;
  const titleTop = y;
  y += titleH;
  for (let i = 0; i < n; i += cols) {
    if (y + bh > bottom && !(page === 0 && i === 0)) { page++; y = top; }
    const inrow = n - i < cols ? n - i : cols;
    const xr = x0 + ((used - inrow) * (bw + gx)) / 2; // a short last row is centred too
    for (let k = 0; k < cols && i + k < n; k++) Object.assign(blocks[i + k], { x: xr + k * (bw + gx), top: y, page });
    y += bh + gy;
  }
  return { layout, style, blocks, npages: page + 1, cols, shared, bw, bh, cell, titleTop, titleSize, titlePage: 0 };
}

/* -------------------------------- drawing ------------------------------ */

const F = { roman: 'CMU-Roman', bold: 'CMU-Bold', italic: 'CMU-Italic', helv: 'Helvetica', helvBold: 'Helvetica-Bold' };
const CAL_GRAY = [0.68, 0.32, 0]; // outside the notebook, no notes (clearly readable), notes
const utf8Len = (s) => new TextEncoder().encode(s).length;

/**
 * D: { out: string[] (content), text(font, utf8, size, x, yTop, gray, centre), num, H, s,
 *      links: [{x0, y0, x1, y1, page}] (top-down coordinates) }.
 */
function circle(D, cx, cy, r) {
  const n = D.num, k = 0.5523 * r;
  return `${n(cx + r)} ${n(cy)} m ` +
    `${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c ` +
    `${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c ` +
    `${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c ` +
    `${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c h `;
}

function rrect(D, x, y, w, h, r) {
  const n = D.num, k = 0.5523 * r;
  const P = [
    [x + w - r, y, x + w - r + k, y, x + w, y + r - k, x + w, y + r],
    [x + w, y + h - r, x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h],
    [x + r, y + h, x + r - k, y + h, x, y + h - r + k, x, y + h - r],
    [x, y + r, x, y + r - k, x + r - k, y, x + r, y],
  ];
  let c = `${n(x + r)} ${n(y)} m `;
  for (const p of P) {
    c += `${n(p[0])} ${n(p[1])} l `;
    for (let j = 2; j < 8; j += 2) c += `${n(p[j])} ${n(p[j + 1])} `;
    c += 'c ';
  }
  return c + 'h ';
}

/** One cell (a day, a month or a week) in the chosen look. (x, top) is its top-left corner. */
function cell(D, style, x, top, w, h, label, state, page) {
  const { num: n, H, s } = D;
  const m = Math.min(w, h), cx = x + w / 2, cy = top + h / 2;
  if (style === CS_LATEX) {
    const fs = m * 0.5;
    D.text(state === 2 ? F.bold : F.roman, label, fs, cx, cy + fs * 0.34, CAL_GRAY[state], true);
  } else if (style === CS_METHODS) {
    // hairline box, small number top-left; days with notes get a short black bar
    D.out.push(`q ${n(1.2 * s)} w ${state === 0 ? '0.82' : '0.6'} G ${n(x)} ${n(H - top - h)} ${n(w)} ${n(h)} re S Q\n`);
    const fs = m * 0.26;
    D.text(state === 2 ? F.helvBold : F.helv, label, fs, x + m * 0.1, top + m * 0.1 + fs * 0.75, CAL_GRAY[state], false);
    if (state === 2) D.out.push(`q 0 g ${n(x + m * 0.1)} ${n(H - top - h + m * 0.14)} ${n(w * 0.36)} ${n(Math.max(2.5 * s, m * 0.05))} re f Q\n`);
  } else if (style === CS_DOTS) {
    const r = m * 0.36, fs = m * (utf8Len(label) > 2 ? 0.24 : 0.3);
    if (state === 2) {
      D.out.push('q 0 g ' + circle(D, cx, H - cy, r) + 'f Q\n');
      D.text(F.helvBold, label, fs, cx, cy + fs * 0.36, 1, true);
    } else {
      if (state === 1) D.out.push(`q ${n(1.6 * s)} w 0.45 G ` + circle(D, cx, H - cy, r) + 'S Q\n');
      D.text(F.helv, label, fs, cx, cy + fs * 0.36, CAL_GRAY[state], true);
    }
  } else { // blocks
    const pad = m * 0.07, fs = m * (utf8Len(label) > 2 ? 0.26 : 0.32);
    if (state) D.out.push(`q ${state === 2 ? '0' : '0.86'} g ` + rrect(D, x + pad, H - top - h + pad, w - 2 * pad, h - 2 * pad, m * 0.12) + 'f Q\n');
    D.text(state === 2 ? F.helvBold : F.helv, label, fs, cx, cy + fs * 0.36, state === 2 ? 1 : state === 1 ? 0.2 : 0.68, true);
  }
  if (state === 2 && page >= 0) D.links.push({ x0: x, y0: top, x1: x + w, y1: top + h, page });
}

function blockTitle(D, style, text, x, top, w, size) {
  const font = style === CS_LATEX ? F.bold : style === CS_METHODS ? F.helv : F.helvBold;
  D.text(font, text, size, x + (style === CS_METHODS ? 0 : w / 2), top + size * 0.8, 0, style !== CS_METHODS);
  if (style === CS_METHODS) {
    const n = D.num, yy = D.H - (top + size * 1.15);
    D.out.push(`q ${n(1.6 * D.s)} w 0 G ${n(x)} ${n(yy)} m ${n(x + w)} ${n(yy)} l S Q\n`);
  }
}

function drawBlock(D, P, C, labels, B) {
  const c = P.cell, x = B.x, top = B.top, square = P.style !== CS_LATEX;
  const months = labels.months, weekdays = labels.weekdays;
  const monthName = (i) => months[i] || String(i + 1);
  if (P.layout === CL_DAYS) {
    blockTitle(D, P.style, `${monthName(B.m - 1)} ${B.y}`, x, top, P.bw, c * 0.5);
    const hy = top + c * 1.45;
    for (let k = 0; k < 7; k++) {
      const font = P.style === CS_LATEX ? F.italic : F.helv;
      D.text(font, weekdays[k] || '', c * 0.3, x + k * c + (P.style === CS_METHODS ? c * 0.1 : c / 2), hy + c * 0.3, 0.32, P.style !== CS_METHODS);
    }
    const rh = c * (square ? 1.0 : 0.8), gy = hy + c * 0.75;
    const first = daysFromCivil(B.y, B.m, 1);
    const off = weekdayOf(first), len = monthLen(B.y, B.m);
    if (P.style === CS_METHODS) {
      // a Methods month is a full grid: blank boxes before the 1st and after the last day
      const n = D.num, rows = Math.floor((off + len + 6) / 7);
      for (let slot = 0; slot < rows * 7; slot++) {
        if (slot >= off && slot < off + len) continue;
        D.out.push(`q ${n(1.2 * D.s)} w 0.82 G ${n(x + (slot % 7) * c)} ${n(D.H - (gy + Math.floor(slot / 7) * rh) - rh)} ${n(c)} ${n(rh)} re S Q\n`);
      }
    }
    for (let d = 0; d < len; d++) {
      const slot = off + d, r = Math.floor(slot / 7), k = slot % 7;
      const { state, page } = calRange(C, first + d, first + d);
      cell(D, P.style, x + k * c, gy + r * rh, c, rh, String(d + 1), state, page);
    }
  } else if (P.layout === CL_MONTHS) {
    blockTitle(D, P.style, String(B.y), x, top, P.bw, c * 0.36);
    const rh = c * (square ? 0.8 : 0.55), gy = top + c * 0.62;
    for (let mm = 1; mm <= 12; mm++) {
      const r = Math.floor((mm - 1) / 4), k = (mm - 1) % 4;
      const { state, page } = calRange(C, daysFromCivil(B.y, mm, 1), daysFromCivil(B.y, mm, monthLen(B.y, mm)));
      cell(D, P.style, x + k * c, gy + r * rh, c, rh, monthName(mm - 1).slice(0, 3), state, page);
    }
  } else {
    blockTitle(D, P.style, String(B.y), x, top, P.bw, c * 0.8);
    const rh = c * (square ? 1.0 : 0.8), gy = top + c * 1.6;
    const w1 = isoWeek1(B.y), wn = isoWeek1(B.y + 1);
    const weeks = Math.round((wn - w1) / 7);
    for (let wk = 0; wk < weeks; wk++) {
      const r = Math.floor(wk / 9), k = wk % 9;
      const { state, page } = calRange(C, w1 + wk * 7, w1 + wk * 7 + 6);
      cell(D, P.style, x + k * c, gy + r * rh, c, rh, String(wk + 1), state, page);
    }
  }
}

/**
 * Draws calendar page `pg` of the plan (the title on the first). labels: {calendar, months[],
 * weekdays[]}; title: {font, alignLeft, width} for the page title.
 */
export function drawCalendarPage(D, P, C, labels, title, pg) {
  if (pg === P.titlePage) {
    const tw = D.width(title.font, labels.calendar, P.titleSize);
    const x = title.alignLeft ? MARGIN_X * D.s : (title.width - tw) / 2;
    D.text(title.font, labels.calendar, P.titleSize, x, P.titleTop + P.titleSize * 0.85, 0, false);
  }
  for (const b of P.blocks) if (b.page === pg) drawBlock(D, P, C, labels, b);
}
