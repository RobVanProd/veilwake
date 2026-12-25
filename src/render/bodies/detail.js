// The small scale: hide, growths, veins, wet flesh.
//
// Baked rather than evaluated. The obvious way to put pores on a 240 m animal is
// to stack noise octaves in the fragment shader, and at two kilometres every one
// of those octaves is below a pixel and boiling. A texture has mip levels, so
// distance filters it for nothing. Four tiling layers in one array, each texel
// the slope (rg), the height (b) and a mask (a).

import * as THREE from 'three';

export const DETAIL_SIZE = 512;

const fract = (v) => v - Math.floor(v);
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

/** Integer hash to 0..1. */
export function hash2(x, y, s) {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(s, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const wrap = (a, n) => ((a % n) + n) % n;

/** Tiling value noise, -1..1. u,v in 0..1, fx and fy whole numbers of cells. */
function vnoise(u, v, fx, fy, s) {
  const x = u * fx, y = v * fy, xi = Math.floor(x), yi = Math.floor(y);
  let a = x - xi, b = y - yi; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
  const x0 = wrap(xi, fx), x1 = wrap(xi + 1, fx), y0 = wrap(yi, fy), y1 = wrap(yi + 1, fy);
  const p = hash2(x0, y0, s), q = hash2(x1, y0, s), r = hash2(x0, y1, s), t = hash2(x1, y1, s);
  return (p + (q - p) * a + (r - p + (p - q - r + t) * a) * b) * 2 - 1;
}
const fbm = (u, v, f, s, o = 4) => { let a = 0.5, r = 0; for (let i = 0; i < o; i++) { r += a * vnoise(u, v, f << i, f << i, s + i); a *= 0.5; } return r; };

/** Tiling cellular noise. Writes nearest, second nearest and the nearest cell's id. */
const W = { f1: 0, f2: 0, id: 0 };
function worley(u, v, f, s) {
  const x = u * f, y = v * f, xi = Math.floor(x), yi = Math.floor(y);
  let a = 9, b = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = wrap(xi + i, f), cy = wrap(yi + j, f);
    const dx = xi + i + hash2(cx, cy, s) - x, dy = yi + j + hash2(cx, cy, s + 7) - y;
    const d = dx * dx + dy * dy;
    if (d < a) { b = a; a = d; id = hash2(cx, cy, s + 13); } else if (d < b) b = d;
  }
  W.f1 = Math.sqrt(a); W.f2 = Math.sqrt(b); W.id = id;
  return W;
}

/** Each returns height; the mask goes in M. */
let M = 0;
const LAYERS = [
  // Hide. Crazed plates like an old whale's flank, long creases, pores.
  { depth: 0.020, f(u, v) {
    const wu = u + 0.035 * fbm(u, v, 3, 11), wv = v + 0.035 * fbm(u, v, 3, 12);
    let w = worley(wu, wv, 7, 21); const big = smooth(0.0, 0.16, w.f2 - w.f1);
    w = worley(wu, wv, 19, 22); const mid = smooth(0.0, 0.22, w.f2 - w.f1);
    const crease = Math.pow(1 - Math.abs(vnoise(wu, wv, 5, 17, 31)), 5) + 0.6 * Math.pow(1 - Math.abs(vnoise(wu, wv, 13, 9, 32)), 7);
    w = worley(u, v, 53, 23); const pore = smooth(0.34, 0.12, w.f1) * (w.id > 0.45 ? 1 : 0);
    M = 0.5 + 0.9 * fbm(u, v, 3, 41, 5);
    return 0.5 + 0.34 * big + 0.20 * mid - 0.42 * crease - 0.35 * pore + 0.12 * fbm(u, v, 24, 42, 3);
  } },
  // Growths. Volcano-shaped, crowded in some places, absent in others.
  { depth: 0.045, f(u, v) {
    let h = 0; M = 0;
    for (const [f, s, k] of [[6, 51, 1], [15, 52, 0.42]]) {
      const w = worley(u, v, f, s);
      if (w.id > 0.62) continue;
      const r = 0.24 + 0.22 * w.id / 0.62, d = w.f1 / r;
      if (d > 1.25) continue;
      const cone = smooth(1.25, 0.42, d), hole = smooth(0.36, 0.14, d);
      h = Math.max(h, k * (cone - 0.85 * hole + 0.10 * Math.sin(d * 30)));
      M = Math.max(M, smooth(1.2, 0.85, d));
    }
    return h;
  } },
  // Veins. Fine lines that branch by being three scales of the same thing.
  { depth: 0.014, f(u, v) {
    const wu = u + 0.05 * fbm(u, v, 4, 61), wv = v + 0.05 * fbm(u, v, 4, 62);
    let m = 0;
    for (const [f, k, s] of [[4, 22, 63], [9, 16, 64], [20, 11, 65]]) m = Math.max(m, (1 - f / 40) * Math.pow(1 - Math.abs(vnoise(wu, wv, f, f, s)), k));
    M = Math.min(m, 1);
    return 0.4 + 0.6 * M + 0.10 * fbm(u, v, 32, 66, 2);
  } },
  // Flesh. Papillae and folds, slick between.
  { depth: 0.030, f(u, v) {
    const wu = u + 0.04 * fbm(u, v, 5, 71), wv = v + 0.04 * fbm(u, v, 5, 72);
    let w = worley(wu, wv, 13, 73); const a = 1 - smooth(0.0, 0.75, w.f1);
    w = worley(wu, wv, 31, 74); const b = 1 - smooth(0.0, 0.7, w.f1);
    const fold = 1 - Math.abs(vnoise(wu, wv, 3, 10, 75));
    M = 0.5 + 0.8 * fbm(u, v, 5, 76, 4);
    return 0.55 * a + 0.22 * b + 0.45 * fold * fold;
  } },
];

export function bakeDetail(size = DETAIL_SIZE) {
  const n = size * size, data = new Uint8Array(n * 4 * LAYERS.length);
  const h = new Float32Array(n), m = new Float32Array(n);
  LAYERS.forEach((L, k) => {
    let lo = 1e9, hi = -1e9;
    for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const v = L.f((x + 0.5) / size, (y + 0.5) / size);
      h[i] = v; m[i] = M; if (v < lo) lo = v; if (v > hi) hi = v;
    }
    const slope = L.depth * size * 0.5, inv = 1 / (hi - lo);
    for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const xm = y * size + ((x + size - 1) % size), xp = y * size + ((x + 1) % size);
      const ym = ((y + size - 1) % size) * size + x, yp = ((y + 1) % size) * size + x;
      const o = (k * n + i) * 4;
      const byte = (v) => Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
      data[o] = byte((h[xp] - h[xm]) * slope); data[o + 1] = byte((h[yp] - h[ym]) * slope);
      data[o + 2] = Math.round((h[i] - lo) * inv * 255);
      data[o + 3] = Math.max(0, Math.min(255, Math.round(m[i] * 255)));
    }
  });
  const t = new THREE.DataArrayTexture(data, size, size, LAYERS.length);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

// --- for building geometry ---------------------------------------------------

/** Smooth 3D value noise, -1..1. Aperiodic; for displacing vertices at build time. */
export function noise3(x, y, z, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let a = x - xi, b = y - yi, c = z - zi;
  a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
  const g = (i, j, k) => hash2(xi + i, yi + j, Math.imul(zi + k, 0x5bd1e995) ^ s);
  const l = (p, q, t) => p + (q - p) * t;
  return l(l(l(g(0, 0, 0), g(1, 0, 0), a), l(g(0, 1, 0), g(1, 1, 0), a), b),
    l(l(g(0, 0, 1), g(1, 0, 1), a), l(g(0, 1, 1), g(1, 1, 1), a), b), c) * 2 - 1;
}
export const fbm3 = (x, y, z, s = 0, o = 4) => { let a = 0.5, f = 1, r = 0; for (let i = 0; i < o; i++) { r += a * noise3(x * f, y * f, z * f, s + i * 17); a *= 0.5; f *= 2.03; } return r; };
export { fract, smooth as smoothRange };
