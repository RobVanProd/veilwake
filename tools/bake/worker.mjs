// One baking thread. Takes texels off a shared counter until there are none.
//
// Direct sky uses two estimators at once: rays thrown over the cosine lobe, and
// rays aimed at points on the windows, combined with the balance heuristic. The
// first is right next to a frame, where a window fills the sky; the second is
// right at the back of the cabin, where a window is a coin at arm's length.

import { parentPort, workerData } from 'node:worker_threads';
import { tracer } from './bvh.mjs';
import { shBasis } from '../../src/game/cockpit/transfer.js';

const { bvh, part, triUV, triPatch, tex, P, N, PART, out, amb, hits, HN, atlasW, atlasH, S, windows, emit, next, EM, eye } = workerData;
const { trace, hit } = tracer(bvh, part);
const total = tex.length, rows = 512, TAU = Math.PI * 2;
const CH = 9 + EM;

// Windows as triangles with cumulative area, for sampling; as planes, for the reverse question.
const wt = windows.tris, wa = windows.cdf, wn = windows.tris.length;
const planes = windows.planes;

const Y = new Float64Array(9);
const basis = (x, y, z) => shBasis(x, y, z, Y);
/** Which opening a ray leaves through; returns the solid-angle density window sampling would have given it. */
const leaves = (ox, oy, oz, dx, dy, dz) => {
  let pdf = -1;
  for (const w of planes) {
    const dn = dx * w.z[0] + dy * w.z[1] + dz * w.z[2]; if (dn > -1e-5) continue;
    const t = ((w.o[0] - ox) * w.z[0] + (w.o[1] - oy) * w.z[1] + (w.o[2] - oz) * w.z[2]) / dn; if (t < 0) continue;
    const qx = ox + dx * t - w.o[0], qy = oy + dy * t - w.o[1], qz = oz + dz * t - w.o[2];
    const a = qx * w.x[0] + qy * w.x[1] + qz * w.x[2], b = qx * w.y[0] + qy * w.y[1] + qz * w.y[2];
    let inside = true; for (const e of w.e) if (a * e[0] + b * e[1] + e[2] < -0.004) { inside = false; break; }
    if (inside) pdf = Math.max(pdf, 0) + t * t / (-dn * windows.area);
  }
  return pdf;
};
let seed = 1; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 8) / 16777216; };
const acc = new Float64Array(CH);
let leaks = 0, rays = 0, seen = 0;

for (;;) {
  const r0 = Atomics.add(next, 0, rows); if (r0 >= total) break;
  for (let k = r0; k < Math.min(total, r0 + rows); k++) {
    seed = Math.imul(k + 1, 2654435761) | 0; rnd(); rnd();
    const px = P[k * 3], py = P[k * 3 + 1], pz = P[k * 3 + 2], nx = N[k * 3], ny = N[k * 3 + 1], nz = N[k * 3 + 2], own = PART[k];
    const ox = px + nx * 4e-4, oy = py + ny * 4e-4, oz = pz + nz * 4e-4;
    const sg = nz >= 0 ? 1 : -1, a = -1 / (sg + nz), b = nx * ny * a;            // Duff et al. basis
    const tx = 1 + sg * nx * nx * a, ty = sg * b, tz = -sg * nx, bx = b, by = sg + ny * ny * a, bz = -ny;
    acc.fill(0); let gone = 0, back = 0, near = 0, stored = 0; const j1 = rnd(), j2 = rnd(), nh = S.hemi, nw = S.window;
    for (let s = 0; s < nh; s++) {
      // Stratified disc -> cosine hemisphere, R2 sequence with a per-texel shift.
      const u1 = (j1 + s * 0.7548776662466927) % 1, u2 = (j2 + s * 0.5698402909980532) % 1, r = Math.sqrt(u1), t = u2 * TAU, c = Math.sqrt(Math.max(1e-6, 1 - u1)), x = r * Math.cos(t), y = r * Math.sin(t);
      const dx = tx * x + bx * y + nx * c, dy = ty * x + by * y + ny * c, dz = tz * x + bz * y + nz * c; rays++;
      if (trace(ox, oy, oz, dx, dy, dz, 1e6, false, own)) {
        if (hit.back) { back++; if (stored < HN) hits[k * HN + stored++] = -1; continue; }
        near += Math.max(0, 1 - hit.t / 0.085);
        if (stored < HN) {
          const q = hit.tri * 6, w = 1 - hit.u - hit.v;
          const uu = triUV[q] * w + triUV[q + 2] * hit.u + triUV[q + 4] * hit.v, vv = triUV[q + 1] * w + triUV[q + 3] * hit.u + triUV[q + 5] * hit.v;
          hits[k * HN + stored++] = Math.min(atlasH - 1, Math.max(0, Math.floor(vv * atlasH))) * atlasW + Math.min(atlasW - 1, Math.max(0, Math.floor(uu * atlasW)));
        }
        continue;
      }
      if (stored < HN) hits[k * HN + stored++] = -1;
      const pw = leaves(ox, oy, oz, dx, dy, dz); if (pw < 0) { gone++; continue; }
      const ph = c / Math.PI, f = (c / Math.PI) / (nh * ph + nw * pw); basis(dx, dy, dz); for (let i = 0; i < 9; i++) acc[i] += Y[i] * f;
    }
    // Only surfaces the pilot can see count toward the leak figure: the outsides of
    // castings look at nothing and nobody looks at them.
    { const ex = eye[0] - ox, ey = eye[1] - oy, ez = eye[2] - oz, l = Math.hypot(ex, ey, ez); if (ex * nx + ey * ny + ez * nz > 0 && !trace(ox, oy, oz, ex / l, ey / l, ez / l, l, true, own)) { seen++; leaks += gone / nh; } }
    for (let s = 0; s < nw; s++) {
      const pick = ((s + rnd()) / nw) * windows.area; let w = 0; while (w < wn - 1 && wa[w] < pick) w++;
      let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const T = wt[w];
      let dx = T[0] + T[3] * u + T[6] * v - ox, dy = T[1] + T[4] * u + T[7] * v - oy, dz = T[2] + T[5] * u + T[8] * v - oz; const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      const c = dx * nx + dy * ny + dz * nz; if (c <= 1e-4) continue; rays++; if (trace(ox, oy, oz, dx, dy, dz, 1e6, true, own)) continue;
      const pw = leaves(ox, oy, oz, dx, dy, dz); if (pw < 0) continue;
      const ph = c / Math.PI, f = ph / (nh * ph + nw * pw); basis(dx, dy, dz); for (let i = 0; i < 9; i++) acc[i] += Y[i] * f;
    }
    for (let g = 0; g < EM; g++) {
      const E = emit[g]; if (!E || !E.n) continue; let sum = 0;
      for (let s = 0; s < S.emit; s++) {
        const q = Math.min(E.n - 1, Math.floor((s + rnd()) / S.emit * E.n)) * 8; const dx0 = E.pts[q] - ox, dy0 = E.pts[q + 1] - oy, dz0 = E.pts[q + 2] - oz, d2 = dx0 * dx0 + dy0 * dy0 + dz0 * dz0, l = Math.sqrt(d2), dx = dx0 / l, dy = dy0 / l, dz = dz0 / l;
        const c = dx * nx + dy * ny + dz * nz, ce = -(dx * E.pts[q + 3] + dy * E.pts[q + 4] + dz * E.pts[q + 5]); if (c <= 0 || ce <= 0) continue; rays++;
        if (trace(ox, oy, oz, dx, dy, dz, l * 0.999 - 6e-4, true, own)) continue;
        // Radiance 1 over the group, as irradiance over pi. Clamped where the texel all but touches the lamp.
        sum += Math.min(c * ce / Math.max(d2, 2.5e-5) * E.pts[q + 6], S.emit * 4);
      }
      acc[9 + g] = sum / (S.emit * Math.PI);
    }
    for (let i = 0; i < CH; i++) out[k * CH + i] = acc[i];
    amb[k * 2] = 1 - near / nh; amb[k * 2 + 1] = back / nh;
    while (stored < HN) hits[k * HN + stored++] = -1;
  }
}
parentPort.postMessage({ rays, leaks, seen });
void triPatch;
