// Surface detail, made once at load.
//
// Six tiling layers, 512 square, packed normal.xy / height / extra and mipped by
// the hardware. Procedural noise evaluated per pixel in the shader would be the
// same picture and would shimmer: a mip chain is the only filter that is right
// at every distance and costs one fetch. Nothing finer than about two
// millimetres is worth storing - from the seat, a pixel is one.

import * as THREE from 'three';

export const DETAIL = { HAMMER: 0, SCRATCH: 1, LEATHER: 2, WEAVE: 3, WRINKLE: 4, CHIP: 5 };
const N = 512, LAYERS = 6;

/** Periodic value noise on a precomputed random table. */
const T = new Float32Array(65536);
{ let s = 20240517; for (let i = 0; i < T.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; T[i] = (s >>> 8) / 16777216; } }
const r2 = (x, y, k) => T[(Math.imul(x, 73) + Math.imul(y, 9277) + k * 3301) & 65535];
function vn(x, y, px, py, k) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px, y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const a = r2(x0, y0, k), b = r2(x1, y0, k), c = r2(x0, y1, k), d = r2(x1, y1, k);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y, p, k, o) => { let s = 0, a = 0.5, t = 0; for (let i = 0; i < o; i++) { s += a * vn(x * p, y * p, p, p, k + i); t += a; a *= 0.5; p *= 2; } return s / t; };
/** Distance to the nearest and second nearest feature point on a periodic grid. */
function cell(x, y, p, k, out) {
  const X = x * p, Y = y * p, xi = Math.floor(X), yi = Math.floor(Y); let a = 9, b = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ((xi + i) % p + p) % p, cy = ((yi + j) % p + p) % p;
    const dx = xi + i + r2(cx, cy, k) - X, dy = yi + j + r2(cx, cy, k + 1) - Y, d = dx * dx + dy * dy;
    if (d < a) { b = a; a = d; } else if (d < b) b = d;
  }
  out[0] = Math.sqrt(a); out[1] = Math.sqrt(b);
}
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function detailTexture() {
  const H = new Float32Array(N * N), X = new Float32Array(N * N), D = new Uint8Array(N * N * 4 * LAYERS), c = [0, 0];
  const layer = (z, amp, fn, post) => {
    H.fill(0); X.fill(0);
    for (let j = 0, i = 0; j < N; j++) for (let k = 0; k < N; k++, i++) fn(k / N, j / N, i);
    if (post) post();
    const o = z * N * N * 4;
    for (let j = 0, i = 0; j < N; j++) for (let k = 0; k < N; k++, i++) {
      const dx = H[j * N + ((k + 1) & 511)] - H[j * N + ((k + 511) & 511)], dy = H[((j + 1) & 511) * N + k] - H[((j + 511) & 511) * N + k];
      let nx = -dx * amp, ny = -dy * amp; const l = 1 / Math.sqrt(1 + nx * nx + ny * ny); nx *= l; ny *= l;
      const q = o + i * 4;
      D[q] = 127.5 + nx * 127; D[q + 1] = 127.5 + ny * 127;
      D[q + 2] = Math.min(255, Math.max(0, H[i] * 255)); D[q + 3] = Math.min(255, Math.max(0, X[i] * 255));
    }
  };
  // Brushed-on enamel: a slow orange peel, and blotches of handling in the extra.
  layer(DETAIL.HAMMER, 5, (x, y, i) => { H[i] = 0.62 * fbm(x, y, 34, 3, 2) + 0.38 * fbm(x, y, 7, 5, 2); X[i] = sm(0.30, 0.74, fbm(x, y, 5, 9, 5)); });
  // Scratches: drawn as lines so they are lines, over a brushed grain along u.
  layer(DETAIL.SCRATCH, 3.2, (x, y, i) => {
    X[i] = 0.55 * vn(x * 5, y * 256, 5, 256, 20) + 0.45 * vn(x * 11, y * 128, 11, 128, 22); H[i] = 0.5;
  }, () => {
    let s = 99; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 190; n++) {
      let x = rnd() * N, y = rnd() * N, a = (n % 3 ? rnd() * 0.5 - 0.25 : rnd() * 6.28), L = 14 + rnd() * rnd() * 230, w = 0.14 + 0.36 * rnd() * rnd(); const bend = (rnd() - 0.5) * 0.006;
      for (let t = 0; t < L; t += 0.5) { x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5; a += bend; const e = w * Math.min(1, Math.min(t, L - t) / 8), px = ((Math.floor(x) % N) + N) % N, py = ((Math.floor(y) % N) + N) % N; const q = py * N + px; H[q] = Math.min(H[q], 0.5 - e); }
    }
  });
  // Leather: cells with creases between them and pores in the cells.
  layer(DETAIL.LEATHER, 7, (x, y, i) => {
    const wx = x + 0.012 * (vn(x * 9, y * 9, 9, 9, 30) - 0.5), wy = y + 0.012 * (vn(x * 9, y * 9, 9, 9, 31) - 0.5);
    cell(wx, wy, 44, 32, c); const e = sm(0.02, 0.30, c[1] - c[0]); cell(wx, wy, 15, 36, c); const f = sm(0.0, 0.12, c[1] - c[0]);
    H[i] = 0.55 * e + 0.32 * f + 0.13 * vn(x * 128, y * 128, 128, 128, 34); X[i] = fbm(x, y, 6, 38, 4);
  });
  // Canvas: over, under.
  layer(DETAIL.WEAVE, 4.5, (x, y, i) => {
    const n = 48, a = x * n, b = y * n, u = Math.abs(Math.sin(a * Math.PI)), v = Math.abs(Math.sin(b * Math.PI)), o = (Math.floor(a) + Math.floor(b)) & 1;
    H[i] = 0.22 + 0.62 * (o ? u * (0.45 + 0.55 * v) : v * (0.45 + 0.55 * u)) + 0.16 * vn(a * 2, b * 2, 96, 96, 40); X[i] = fbm(x, y, 5, 44, 5);
  });
  // Wrinkle enamel: worms.
  layer(DETAIL.WRINKLE, 6, (x, y, i) => {
    const wx = x + 0.016 * fbm(x, y, 18, 50, 2), wy = y + 0.016 * fbm(y, x, 18, 52, 2), r = Math.abs(fbm(wx, wy, 46, 54, 2) - 0.5) * 2;
    H[i] = 1 - Math.pow(Math.min(1, r * 1.9), 0.55); X[i] = fbm(x, y, 6, 58, 4);
  });
  // What decides where paint has come off: big flakes with crisp little ones.
  layer(DETAIL.CHIP, 4, (x, y, i) => {
    cell(x + 0.05 * fbm(x, y, 7, 60, 3), y + 0.05 * fbm(y, x, 7, 63, 3), 17, 66, c); const f = 1 - c[0];
    H[i] = 0.42 * f + 0.34 * fbm(x, y, 12, 68, 4) + 0.24 * fbm(x, y, 60, 72, 2);
    X[i] = Math.pow(vn(x * 40, y * 3, 40, 3, 76), 2) * 0.7 + 0.3 * fbm(x, y, 9, 78, 3);
  });
  const t = new THREE.DataArrayTexture(D, N, N, LAYERS);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.unpackAlignment = 4;
  t.needsUpdate = true;
  return t;
}
