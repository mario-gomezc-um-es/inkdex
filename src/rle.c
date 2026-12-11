// rle.c — descompresor RATTA_RLE en WebAssembly.
// Compilar: clang --target=wasm32 -O3 -nostdlib -Wl,--no-entry -Wl,--export-dynamic -o rle.wasm rle.c
#include <stdint.h>

#define EXPORT __attribute__((visibility("default")))

static inline void fill(uint8_t *p, uint8_t v, uint32_t n) {
  // __builtin_memset → memory.fill (bulk memory) en wasm
  __builtin_memset(p, v, n);
}

// lut: 256 int16 (gris 0..254, o -1 = transparente)
EXPORT uint32_t decode(const uint8_t *src, uint32_t srclen, uint8_t *dst, uint32_t total,
                       const int16_t *lut, int allBlank, int overlay) {
  uint32_t pos = 0;
  int holdC = -1, holdL = 0;
  const uint32_t special = allBlank ? 0x400 : 0x4000;
  uint32_t n = srclen ? srclen - 1 : 0;

#define EMIT(C, LEN) do { \
    uint32_t _end = pos + (LEN); if (_end > total) _end = total; \
    int _v = lut[(C)]; \
    if (_v >= 0) { if (_end - pos > 16) fill(dst + pos, (uint8_t)_v, _end - pos); \
                   else for (uint32_t _p = pos; _p < _end; _p++) dst[_p] = (uint8_t)_v; } \
    else if (!overlay) { if (_end - pos > 16) fill(dst + pos, 255, _end - pos); \
                   else for (uint32_t _p = pos; _p < _end; _p++) dst[_p] = 255; } \
    pos = _end; } while (0)

  for (uint32_t i = 0; i < n; i += 2) {
    int c = src[i], l = src[i + 1];
    if (holdC >= 0) {
      int pc = holdC, pl = holdL;
      holdC = -1;
      if (c == pc) { EMIT(c, 1 + l + (((pl & 0x7f) + 1) << 7)); continue; }
      EMIT(pc, ((pl & 0x7f) + 1) << 7);
    }
    if (l == 0xff) EMIT(c, special);
    else if (l & 0x80) { holdC = c; holdL = l; }
    else EMIT(c, l + 1);
  }
  if (holdC >= 0) {
    uint32_t gap = total - pos;
    for (int k = 7; k >= 0; k--) {
      uint32_t L = (uint32_t)((holdL & 0x7f) + 1) << k;
      if (L <= gap) { EMIT(holdC, L); break; }
    }
  }
  return pos;
}

// PackBits (filtro RunLengthDecode de PDF). Devuelve bytes escritos en out.
// out debe tener al menos n + n/128 + 2 bytes.
EXPORT uint32_t packbits(const uint8_t *in, uint32_t n, uint8_t *out) {
  uint32_t i = 0, o = 0;
  while (i < n) {
    // ¿racha de bytes iguales?
    uint32_t j = i + 1;
    while (j < n && j - i < 128 && in[j] == in[i]) j++;
    if (j - i >= 2) {
      out[o++] = (uint8_t)(257 - (j - i));
      out[o++] = in[i];
      i = j;
      continue;
    }
    // literal: hasta encontrar una racha de 3 o llegar a 128
    uint32_t start = i;
    i++;
    while (i < n && i - start < 128) {
      if (i + 2 < n && in[i] == in[i + 1] && in[i] == in[i + 2]) break;
      i++;
    }
    uint32_t len = i - start;
    out[o++] = (uint8_t)(len - 1);
    for (uint32_t k = 0; k < len; k++) out[o++] = in[start + k];
  }
  out[o++] = 128; // EOD
  return o;
}

// ---------------------------------------------------------------------------
// Vectorización: clasificación por tonos + seguimiento de contornos.
// ---------------------------------------------------------------------------

// Clasifica cada píxel: 0 papel, 1 gris, 2 gris oscuro, 3 negro. Los píxeles de
// antialiasing pegados a un trazo más oscuro pasan a papel (si no, cada trazo
// negro tendría un halo gris vectorizado alrededor).
EXPORT void classify(const uint8_t *img, uint8_t *cls, int W, int H) {
  for (int i = 0, n = W * H; i < n; i++) {
    uint8_t v = img[i];
    cls[i] = v < 0x80 ? 3 : v < 0xb3 ? 2 : v < 0xe4 ? 1 : 0;
  }
  for (int y = 0; y < H; y++) {
    for (int x = 0; x < W; x++) {
      int i = y * W + x;
      uint8_t c = cls[i];
      if (c == 0 || c == 3) continue;
      uint8_t m = 0;
      if (x > 0 && (cls[i - 1] & 3) > m) m = cls[i - 1] & 3;
      if (x < W - 1 && (cls[i + 1] & 3) > m) m = cls[i + 1] & 3;
      if (y > 0 && (cls[i - W] & 3) > m) m = cls[i - W] & 3;
      if (y < H - 1 && (cls[i + W] & 3) > m) m = cls[i + W] & 3;
      if (m > c && img[i] > 0x60) cls[i] = 4 | c; // marca: borde de un trazo más oscuro
    }
  }
  // Un píxel de borde que toca un relleno más claro (p. ej. el subrayado gris
  // alrededor de la letra) toma ese tono; si solo toca papel, pasa a papel.
  for (int y = 0; y < H; y++) {
    for (int x = 0; x < W; x++) {
      int i = y * W + x;
      if (!(cls[i] & 4)) continue;
      uint8_t best = 0;
      for (int yy = y - 1; yy <= y + 1; yy++) {
        if (yy < 0 || yy >= H) continue;
        for (int xx = x - 1; xx <= x + 1; xx++) {
          if (xx < 0 || xx >= W) continue;
          uint8_t c = cls[yy * W + xx];
          if (!(c & 4) && c < 3 && c > best) best = c;
        }
      }
      cls[i] = 8 | best; // provisional (bit 8) para no influir en los vecinos de este pase
    }
  }
  for (int i = 0, n = W * H; i < n; i++) if (cls[i] & 8) cls[i] &= 3;
}

static inline int px(const uint8_t *cls, int W, int H, int x, int y, int level) {
  if (x < 0 || y < 0 || x >= W || y >= H) return 0;
  return cls[y * W + x] >= level;
}

// Sigue los contornos de la máscara "cls >= level". Escribe en out:
// [n, x0, y0, x1, y1, ...] por contorno (solo las esquinas). Devuelve enteros
// escritos o 0xffffffff si no caben. visited: (W+1)*H bytes de trabajo.
EXPORT uint32_t trace(const uint8_t *cls, int W, int H, int level, uint8_t *visited,
                      int32_t *out, uint32_t cap) {
  __builtin_memset(visited, 0, (uint32_t)(W + 1) * H);
  uint32_t o = 0;
  for (int y = 0; y < H; y++) {
    for (int x = 0; x <= W; x++) {
      int L = px(cls, W, H, x - 1, y, level), R = px(cls, W, H, x, y, level);
      if (L == R || visited[y * (W + 1) + x]) continue;
      // tinta a la izquierda del avance (eje y hacia abajo)
      int dx = 0, dy = R ? 1 : -1;
      int sx = x, sy = R ? y : y + 1;
      int cx = sx, cy = sy, sdx = dx, sdy = dy;
      if (o + 3 >= cap) return 0xffffffff;
      uint32_t head = o++;
      int count = 0;
      out[o++] = cx; out[o++] = cy; count++;
      for (;;) {
        if (dy == 1) visited[cy * (W + 1) + cx] = 1;
        else if (dy == -1) visited[(cy - 1) * (W + 1) + cx] = 1;
        cx += dx; cy += dy;
        if (cx == sx && cy == sy && dx == sdx && dy == sdy) break;
        int la, ra;
        if (dy == 1) { la = px(cls, W, H, cx, cy, level); ra = px(cls, W, H, cx - 1, cy, level); }
        else if (dy == -1) { la = px(cls, W, H, cx - 1, cy - 1, level); ra = px(cls, W, H, cx, cy - 1, level); }
        else if (dx == 1) { la = px(cls, W, H, cx, cy - 1, level); ra = px(cls, W, H, cx, cy, level); }
        else { la = px(cls, W, H, cx - 1, cy, level); ra = px(cls, W, H, cx - 1, cy - 1, level); }
        int ndx = dx, ndy = dy;
        if (!la) { ndx = dy; ndy = -dx; }        // izquierda
        else if (ra) { ndx = -dy; ndy = dx; }    // derecha
        if (ndx != dx || ndy != dy) {
          if (cx == sx && cy == sy && ndx == sdx && ndy == sdy) { dx = ndx; dy = ndy; break; }
          if (o + 2 >= cap) return 0xffffffff;
          out[o++] = cx; out[o++] = cy; count++;
          dx = ndx; dy = ndy;
        }
        if (cx == sx && cy == sy && dx == sdx && dy == sdy) break;
      }
      out[head] = count;
    }
  }
  return o;
}

// Máscara de un tono: sus píxeles + los de tonos más oscuros que lo tocan
// (así no quedan rendijas entre tonos y cada trazo negro se dibuja una sola vez).
EXPORT void mask_level(const uint8_t *cls, uint8_t *mask, int W, int H, int level) {
  for (int y = 0; y < H; y++) {
    for (int x = 0; x < W; x++) {
      int i = y * W + x;
      uint8_t c = cls[i], m = 0;
      if (c == level) m = 1;
      else if (c > level) {
        for (int yy = y - 1; yy <= y + 1 && !m; yy++) {
          if (yy < 0 || yy >= H) continue;
          for (int xx = x - 1; xx <= x + 1; xx++) {
            if (xx < 0 || xx >= W) continue;
            if (cls[yy * W + xx] == level) { m = 1; break; }
          }
        }
      }
      mask[i] = m;
    }
  }
}
