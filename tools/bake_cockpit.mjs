#!/usr/bin/env node
// Bake the cockpit's light.
//
//   node tools/bake_cockpit.mjs            final quality
//   node tools/bake_cockpit.mjs --fast     a few seconds, noisy, for iterating
//   options: --workers N (default 2, the box is shared)   --stats
//
// Reads the model straight from src/game/cockpit/model.js, so there is no
// intermediate mesh to forget to export, and writes assets/cockpit/transfer.bin.
// Run it after any change to the model, layout or materials: the file carries a
// hash of the geometry and tests/cockpit.test.js fails when they part company.
//
// What is computed, per lightmap texel, in ship space, in the basis and order of
// env_basis() in frame.glsl.js:
//
//   D0..D8   (1/pi) * integral of V Y_i cos      sky seen directly
//   B0 rgb, B1..B3   the same after one or more bounces off the real materials
//   E0..E5   irradiance over pi per unit radiance of each emitter group, with bounces
//
// so that light = sum(D_i L_i) + ... needs nothing but a dot product at runtime.
// Bounces do not trace again. Every texel keeps the list of texels its rays
// landed on, and each further bounce is a gather over that list.

import { Worker } from 'node:worker_threads';
import { deflateRawSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assemble, EMITTERS } from '../src/game/cockpit/model.js';
import { MATERIALS, bakeAlbedo } from '../src/game/cockpit/materials.js';
import { EYE, OPENINGS, openingUniforms, openingWorld } from '../src/game/cockpit/layout.js';
import { filter, join, LAYERS } from '../src/game/cockpit/transfer.js';
import { buildBVH } from './bake/bvh.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const FAST = process.argv.includes('--fast'), WORKERS = Math.max(1, Math.min(4, +arg('--workers', 2)));
const S = FAST ? { hemi: 16, window: 8, emit: 2 } : { hemi: 144, window: 64, emit: 10 }, HN = FAST ? 14 : 88, BOUNCES = 5;
const OUT = fileURLToPath(new URL('../assets/cockpit/transfer.bin', import.meta.url));
const t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's', ...a);
const shared = (T, n) => new T(new SharedArrayBuffer(n * T.BYTES_PER_ELEMENT));

// --- the scene --------------------------------------------------------------
const A = assemble(), { kit } = A, { w: W, h: H } = kit.atlas, EM = EMITTERS, CH = 9 + EM;
const solid = [A.surf, A.inst], nt = A.surf.triangles + A.inst.triangles;
const pos = new Float32Array(nt * 9), triUV = shared(Float32Array, nt * 6), part = shared(Uint8Array, nt), triPatch = shared(Int32Array, nt);
const patchIndex = new Map(kit.patches.map((p, i) => [p, i])); let o = 0;
for (const L of solid) for (let i = 0; i < L.triangles; i++, o++) {
  const p = L.patches[L.patchOf[i]]; part[o] = p.part; triPatch[o] = patchIndex.get(p);
  for (let k = 0; k < 3; k++) { const v = L.index[i * 3 + k]; for (let a = 0; a < 3; a++) pos[o * 9 + k * 3 + a] = L.position[v * 3 + a]; triUV[o * 6 + k * 2] = L.uv1[v * 2] / 65535; triUV[o * 6 + k * 2 + 1] = L.uv1[v * 2 + 1] / 65535; }
}
log(`${nt} triangles, ${kit.patches.length} charts, atlas ${W}x${H} (${(kit.atlas.used / W / H * 100).toFixed(0)}% used), hash ${kit.hash()}`);
const bvh = buildBVH(pos); log(`bvh ${bvh.nodes} nodes`);

// --- texels: every chart is a grid patch, so a texel is a bilinear lookup -----
let n = 0; for (const p of kit.patches) if (p.layer !== 'glass') n += p.cw * p.ch;
const tex = shared(Int32Array, n), P = shared(Float32Array, n * 3), N = shared(Float32Array, n * 3), PT = shared(Uint8Array, n), own = new Int32Array(n), at = new Int32Array(W * H).fill(-1);
{
  let k = 0;
  const find = (A2, x) => { let lo = 0, hi = A2.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (A2[m] <= x) lo = m; else hi = m - 1; } return lo; };
  kit.patches.forEach((p, pi) => {
    if (p.layer === 'glass') return;
    for (let j = 0; j < p.ch; j++) for (let i = 0; i < p.cw; i++) {
      // A hair inside the edge, so a texel on a seam is on one side of it.
      const e = Math.min(p.cw, p.ch) < 4 ? 0.3 : 0.12, u = Math.min(p.cw - 1 - e, Math.max(e, i)) / (p.cw - 1), v = Math.min(p.ch - 1 - e, Math.max(e, j)) / (p.ch - 1);
      const a = find(p.pu, u), b = find(p.pv, v), fu = Math.min(1, (u - p.pu[a]) / Math.max(1e-9, p.pu[a + 1] - p.pu[a])), fv = Math.min(1, (v - p.pv[b]) / Math.max(1e-9, p.pv[b + 1] - p.pv[b]));
      const q = [b * p.nu + a, b * p.nu + a + 1, (b + 1) * p.nu + a, (b + 1) * p.nu + a + 1], w = [(1 - fu) * (1 - fv), fu * (1 - fv), (1 - fu) * fv, fu * fv];
      let nl = 0; for (let c = 0; c < 3; c++) { let x = 0, y = 0; for (let s = 0; s < 4; s++) { x += p.P[q[s] * 3 + c] * w[s]; y += p.N[q[s] * 3 + c] * w[s]; } P[k * 3 + c] = x; N[k * 3 + c] = y; nl += y * y; }
      nl = Math.sqrt(nl) || 1; for (let c = 0; c < 3; c++) N[k * 3 + c] /= nl;
      const id = (p.y + j) * W + p.x + i; tex[k] = id; at[id] = k; PT[k] = p.part; own[k] = pi; k++;
    }
  });
}

// --- windows and lamps --------------------------------------------------------
const windows = { tris: [], cdf: [], area: 0, planes: openingUniforms() };
for (const op of OPENINGS) { const w = openingWorld(op); for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) { const e = [0, 1, 2].map((i) => w[b][i] - w[a][i]), f = [0, 1, 2].map((i) => w[c][i] - w[a][i]); const x = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2; windows.area += x; windows.cdf.push(windows.area); windows.tris.push([...w[a], ...e, ...f]); } }
// The window estimator's density is per unit area over all of them.
const emit = Array.from({ length: EM }, () => ({ list: [], n: 0 }));
{
  const L = A.inst; let s = 77; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const tri = Array.from({ length: EM }, () => []);
  for (let i = 0; i < L.triangles; i++) { const p = L.patches[L.patchOf[i]]; if (p.emit < 0) continue; const v = [0, 1, 2].map((k) => { const q = L.index[i * 3 + k] * 3; return [L.position[q], L.position[q + 1], L.position[q + 2]]; }), e = v[1].map((x, c) => x - v[0][c]), f = v[2].map((x, c) => x - v[0][c]); const c = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...c); if (l < 1e-12) continue; tri[p.emit].push({ v: v[0], e, f, n: c.map((x) => x / l), a: l / 2, w: p.emitW }); }
  tri.forEach((T, g) => {
    const area = T.reduce((x, q) => x + q.a, 0), M = 768; if (!T.length) return; const pts = new Float32Array(M * 8); let acc = 0, i = 0;
    for (let k = 0; k < M; k++) { const pick = (k + rnd()) / M * area; while (i < T.length - 1 && acc + T[i].a < pick) acc += T[i++].a; let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const q = T[i]; for (let c = 0; c < 3; c++) { pts[k * 8 + c] = q.v[c] + q.e[c] * u + q.f[c] * v + q.n[c] * 3e-4; pts[k * 8 + 3 + c] = q.n[c]; } pts[k * 8 + 6] = area * q.w; }
    for (let k = M - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); for (let c = 0; c < 8; c++) { const t = pts[k * 8 + c]; pts[k * 8 + c] = pts[j * 8 + c]; pts[j * 8 + c] = t; } }
    emit[g] = { n: M, pts, area };
  });
  log(`${n} texels, window area ${windows.area.toFixed(2)} m2, emitter areas ${emit.map((e) => (e.area * 1e4).toFixed(1)).join(' ')} cm2`);
}

// --- first hits -----------------------------------------------------------------
const out = shared(Float32Array, n * CH), amb = shared(Float32Array, n * 2), hits = shared(Int32Array, n * HN), next = shared(Int32Array, 1);
const data = { bvh, part, triUV, triPatch, tex, P, N, PART: PT, out, amb, hits, HN, atlasW: W, atlasH: H, S, windows, emit, next, EM, eye: EYE };
const res = await Promise.all(Array.from({ length: WORKERS }, () => new Promise((ok, no) => { const w = new Worker(new URL('./bake/worker.mjs', import.meta.url), { workerData: data }); w.once('message', ok); w.once('error', no); })));
const rays = res.reduce((a, r) => a + r.rays, 0), leak = res.reduce((a, r) => a + r.leaks, 0) / Math.max(1, res.reduce((a, r) => a + r.seen, 0));
log(`${(rays / 1e6).toFixed(1)} M rays; from surfaces the pilot can see, ${(leak * 100).toFixed(3)}% leave the hull anywhere but a window`);

// --- texels buried in other geometry ------------------------------------------
// They see mostly backs of things. Fill them from their neighbours in the chart,
// or the black under a bezel bleeds a centimetre up its side.
const bad = new Uint8Array(n); let buried = 0; for (let k = 0; k < n; k++) if (amb[k * 2 + 1] > 0.45) { bad[k] = 1; buried++; }
const fill = (arr, c) => {
  let todo = []; for (let k = 0; k < n; k++) if (bad[k]) todo.push(k); const done = new Uint8Array(n);
  for (let pass = 0; pass < 40 && todo.length; pass++) {
    const rest = [], now = [];
    for (const k of todo) { const id = tex[k], s = new Float64Array(c); let w = 0; for (const d of [-1, 1, -W, W]) { const q = at[id + d]; if (q === undefined || q < 0 || own[q] !== own[k] || (bad[q] && !done[q])) continue; w++; for (let i = 0; i < c; i++) s[i] += arr[q * c + i]; } if (!w) { rest.push(k); continue; } for (let i = 0; i < c; i++) arr[k * c + i] = s[i] / w; now.push(k); }
    for (const k of now) done[k] = 1; if (rest.length === todo.length) break; todo = rest;
  }
};
fill(out, CH); fill(amb, 2); log(`${buried} buried texels filled`);

// --- denoise, within a chart, where the surface is flat enough to share ---------
const denoise = (arr, c, passes, scale, guide) => {
  const tmp = new Float32Array(arr.length);
  for (let it = 0; it < passes; it++) {
    const step = 1 << it;
    for (let k = 0; k < n; k++) {
      const id = tex[k], nx = N[k * 3], ny = N[k * 3 + 1], nz = N[k * 3 + 2], g0 = guide[k * 2]; let sum = 0; const o2 = k * c; for (let i = 0; i < c; i++) tmp[o2 + i] = 0;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
        const q = at[id + (y * W + x) * step]; if (q === undefined || q < 0 || own[q] !== own[k]) continue;
        const nn = nx * N[q * 3] + ny * N[q * 3 + 1] + nz * N[q * 3 + 2]; if (nn < 0.90) continue;
        const wn = Math.pow(nn, 48), ga = (guide[q * 2] - g0) / scale, w = KER[x + 2] * KER[y + 2] * wn * Math.exp(-ga * ga); sum += w; for (let i = 0; i < c; i++) tmp[o2 + i] += arr[q * c + i] * w;
      }
      for (let i = 0; i < c; i++) tmp[o2 + i] /= sum;
    }
    arr.set(tmp);
  }
};
const KER = [0.0625, 0.25, 0.375, 0.25, 0.0625];
denoise(out, CH, FAST ? 3 : 2, 0.10, amb); denoise(amb, 2, 1, 0.2, amb.slice()); log('first hit denoised');

// --- bounces -------------------------------------------------------------------
// Transport is linear, so sky (4 coefficients x rgb) and lamps (6 scalars) are
// carried together. `src` is light leaving each texel; one gather is one bounce.
const alb = new Float32Array(n * 3), lum = new Float32Array(n);
for (let k = 0; k < n; k++) { const m = bakeAlbedo(MATERIALS[kit.patches[own[k]].mat]); for (let c = 0; c < 3; c++) alb[k * 3 + c] = m[c]; lum[k] = 0.25 * m[0] + 0.6 * m[1] + 0.15 * m[2]; }
const BC = 12 + EM; let src = new Float32Array(n * BC); const bounce = new Float32Array(n * BC);
const leave = (from) => { const s = new Float32Array(n * BC); for (let k = 0; k < n; k++) { for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) s[k * BC + i * 3 + c] = from(k, i, c) * alb[k * 3 + c]; for (let g = 0; g < EM; g++) s[k * BC + 12 + g] = from(k, -1, g) * lum[k]; } return s; };
src = leave((k, i, c) => (i < 0 ? out[k * CH + 9 + c] : out[k * CH + i]));
for (let b = 0; b < BOUNCES; b++) {
  const got = new Float32Array(n * BC); let e = 0;
  for (let k = 0; k < n; k++) { const o2 = k * BC; for (let s = 0; s < HN; s++) { const h = hits[k * HN + s]; if (h < 0) continue; const q = at[h]; if (q < 0) continue; const j = q * BC; for (let i = 0; i < BC; i++) got[o2 + i] += src[j + i]; } for (let i = 0; i < BC; i++) { got[o2 + i] /= HN; } }
  for (let k = 0; k < n; k++) if (bad[k]) for (let i = 0; i < BC; i++) got[k * BC + i] = 0;
  fill(got, BC); if (b < 2) denoise(got, BC, 2, 0.25, amb);
  for (let i = 0; i < got.length; i++) bounce[i] += got[i]; for (let k = 0; k < n; k++) e += got[k * BC + 1];
  log(`bounce ${b + 1}: mean ${(e / n).toExponential(2)}`); src = leave((k, i, c) => (i < 0 ? got[k * BC + 12 + c] : got[k * BC + i * 3 + c]));
}
denoise(bounce, BC, FAST ? 3 : 2, 0.22, amb);

// --- encode ---------------------------------------------------------------------
const top = (get, q = 0.9995) => { const v = new Float32Array(n); for (let k = 0; k < n; k++) v[k] = get(k); v.sort(); return Math.max(1e-6, v[Math.floor((n - 1) * q)]); };
const E = (k, g) => out[k * CH + 9 + g] + bounce[k * BC + 12 + g];
const scales = [top((k) => out[k * CH]), top((k) => Math.max(bounce[k * BC], bounce[k * BC + 1], bounce[k * BC + 2])), ...Array.from({ length: EM }, (_, g) => top((k) => E(k, g), 0.998))];
const px = new Uint8Array(W * H * 4 * LAYERS), put = (l, c, id, v) => { px[(l * W * H + id) * 4 + c] = Math.max(0, Math.min(255, Math.round(v * 255))); };
const root = (v, s) => Math.sqrt(Math.max(0, v) / s), ratio = (v, d, s) => (d > 1e-7 ? Math.max(-1, Math.min(1, v / (d * s))) : 0) * 0.5 + 0.5;
for (let id = 0; id < W * H; id++) for (let l = 0; l < LAYERS; l++) for (let c = 0; c < 4; c++) if (at[id] < 0) px[(l * W * H + id) * 4 + c] = 0;
for (let k = 0; k < n; k++) {
  const id = tex[k], d = k * CH, b = k * BC, D0 = out[d], BM = (bounce[b] + bounce[b + 1] + bounce[b + 2]) / 3, bl = (i) => (bounce[b + i * 3] + bounce[b + i * 3 + 1] + bounce[b + i * 3 + 2]) / 3;
  put(0, 0, id, root(D0, scales[0])); for (let i = 1; i < 4; i++) put(0, i, id, ratio(out[d + i], D0, 1.7321));
  [4, 5, 7, 8].forEach((i, c) => put(1, c, id, ratio(out[d + i], D0, 2.0)));
  put(2, 0, id, ratio(out[d + 6], D0, 2.4)); put(2, 1, id, amb[k * 2]); put(2, 2, id, root(E(k, 0), scales[2])); put(2, 3, id, root(E(k, 1), scales[3]));
  for (let c = 0; c < 3; c++) put(3, c, id, root(bounce[b + c], scales[1])); put(3, 3, id, root(E(k, 2), scales[4]));
  for (let i = 1; i < 4; i++) put(4, i - 1, id, ratio(bl(i), BM, 1.7321)); put(4, 3, id, root(E(k, 3), scales[5]));
  put(5, 0, id, root(E(k, 4), scales[6])); put(5, 1, id, root(E(k, 5), scales[7])); put(5, 2, id, 0); put(5, 3, id, 0);
}
const head = { w: W, h: H, layers: LAYERS, hash: kit.hash(), layout: kit.layoutHash(), scales: scales.map((v) => +v.toPrecision(6)), triangles: nt, texels: n, quality: FAST ? 'fast' : 'final', samples: S, leak: +leak.toFixed(6) };
const file = join(head, deflateRawSync(filter(px, W, H), { level: 9 }));
mkdirSync(new URL('../assets/cockpit/', import.meta.url), { recursive: true }); writeFileSync(OUT, file);
log(`${OUT}: ${(file.length / 1048576).toFixed(2)} MB, scales ${head.scales.join(' ')}`);
