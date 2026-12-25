// A small bounding volume hierarchy for the cockpit baker.
//
// Binned SAH build into flat typed arrays that live in SharedArrayBuffers, so
// the two workers read one copy. Each inner node stores both children's boxes,
// which halves the memory touched per step; leaves hold triangles as a vertex
// and two edges, already reordered, so a leaf test is a straight run.

const F = Float32Array, I = Int32Array;
const shared = (T, n) => new T(new SharedArrayBuffer(n * T.BYTES_PER_ELEMENT));

/** pos: Float32Array of 9 per triangle. */
export function buildBVH(pos) {
  const n = pos.length / 9, bmin = new F(n * 3), bmax = new F(n * 3), cen = new F(n * 3), ord = new I(n);
  for (let i = 0; i < n; i++) {
    ord[i] = i;
    for (let a = 0; a < 3; a++) {
      const x = pos[i * 9 + a], y = pos[i * 9 + 3 + a], z = pos[i * 9 + 6 + a];
      bmin[i * 3 + a] = Math.min(x, y, z); bmax[i * 3 + a] = Math.max(x, y, z); cen[i * 3 + a] = (bmin[i * 3 + a] + bmax[i * 3 + a]) * 0.5;
    }
  }
  // node: 12 floats of child boxes, 2 ints. child >= 0 inner; < 0 leaf: ~(first << 3 | count)
  const box = shared(F, n * 12 + 12), kid = shared(I, n * 2 + 2); let nodes = 0;
  const BINS = 16, bb = new F(BINS * 6), bc = new I(BINS), rl = new F(BINS * 6);
  const area = (a, o) => { const x = a[o + 3] - a[o], y = a[o + 4] - a[o + 1], z = a[o + 5] - a[o + 2]; return x < 0 ? 0 : x * y + y * z + z * x; };
  const bounds = (s, e, out) => { out.fill(1e9, 0, 3); out.fill(-1e9, 3, 6); for (let k = s; k < e; k++) { const i = ord[k] * 3; for (let a = 0; a < 3; a++) { if (bmin[i + a] < out[a]) out[a] = bmin[i + a]; if (bmax[i + a] > out[3 + a]) out[3 + a] = bmax[i + a]; } } return out; };
  const split = (s, e) => {
    const c0 = [1e9, 1e9, 1e9], c1 = [-1e9, -1e9, -1e9];
    for (let k = s; k < e; k++) for (let a = 0; a < 3; a++) { const c = cen[ord[k] * 3 + a]; if (c < c0[a]) c0[a] = c; if (c > c1[a]) c1[a] = c; }
    let best = 1e18, axis = -1, cut = 0;
    for (let a = 0; a < 3; a++) {
      const w = c1[a] - c0[a]; if (w < 1e-7) continue; const k0 = BINS * 0.99999 / w;
      bc.fill(0); for (let b = 0; b < BINS; b++) { bb.fill(1e9, b * 6, b * 6 + 3); bb.fill(-1e9, b * 6 + 3, b * 6 + 6); }
      for (let k = s; k < e; k++) { const i = ord[k] * 3, b = ((cen[i + a] - c0[a]) * k0) | 0; bc[b]++; for (let q = 0; q < 3; q++) { if (bmin[i + q] < bb[b * 6 + q]) bb[b * 6 + q] = bmin[i + q]; if (bmax[i + q] > bb[b * 6 + 3 + q]) bb[b * 6 + 3 + q] = bmax[i + q]; } }
      const cur = new F(6).fill(1e9, 0, 3).fill(-1e9, 3, 6); const grow = (b) => { for (let q = 0; q < 3; q++) { if (bb[b * 6 + q] < cur[q]) cur[q] = bb[b * 6 + q]; if (bb[b * 6 + 3 + q] > cur[3 + q]) cur[3 + q] = bb[b * 6 + 3 + q]; } };
      let cnt = 0; const right = new F(BINS), rn = new I(BINS); for (let b = BINS - 1; b > 0; b--) { grow(b); cnt += bc[b]; right[b] = area(cur, 0); rn[b] = cnt; }
      cur.fill(1e9, 0, 3).fill(-1e9, 3, 6); cnt = 0;
      for (let b = 0; b < BINS - 1; b++) { grow(b); cnt += bc[b]; const cost = area(cur, 0) * cnt + right[b + 1] * rn[b + 1]; if (cnt && rn[b + 1] && cost < best) { best = cost; axis = a; cut = c0[a] + (b + 1) / k0; } }
    }
    void rl;
    if (axis < 0) return (s + e) >> 1;
    let i = s, j = e - 1; while (i <= j) { if (cen[ord[i] * 3 + axis] < cut) i++; else { const t = ord[i]; ord[i] = ord[j]; ord[j] = t; j--; } }
    return i > s && i < e ? i : (s + e) >> 1;
  };
  const B = new F(6);
  const build = (s, e) => {
    const id = nodes++, m = split(s, e);
    for (const [k, a, b] of [[0, s, m], [1, m, e]]) { bounds(a, b, B); box.set(B, id * 12 + k * 6); kid[id * 2 + k] = b - a <= 4 ? ~((a << 3) | (b - a)) : build(a, b); }
    return id;
  };
  build(0, n);
  const tri = shared(F, n * 9), map = shared(I, n);
  for (let k = 0; k < n; k++) { const i = ord[k] * 9; map[k] = ord[k]; for (let a = 0; a < 3; a++) { tri[k * 9 + a] = pos[i + a]; tri[k * 9 + 3 + a] = pos[i + 3 + a] - pos[i + a]; tri[k * 9 + 6 + a] = pos[i + 6 + a] - pos[i + a]; } }
  return { box, kid, tri, map, nodes };
}

/**
 * Tracer over a built hierarchy. `skip[tri]` lets a ray ignore triangles of a
 * given class: static surfaces must not be shadowed by levers that move.
 */
export function tracer({ box, kid, tri, map }, part) {
  const stack = new I(64);
  const hit = { t: 0, tri: -1, u: 0, v: 0, back: false };
  /** Nearest hit, or any hit when `any`. `own` is the part index of the origin: static origins (0) ignore moving parts. */
  const trace = (ox, oy, oz, dx, dy, dz, tmax, any, own) => {
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz; let sp = 0, node = 0, best = tmax; hit.tri = -1;
    for (;;) {
      const o = node * 12;
      let a0 = (box[o] - ox) * ix, a1 = (box[o + 3] - ox) * ix; let n0 = a0 < a1 ? a0 : a1, f0 = a0 < a1 ? a1 : a0;
      a0 = (box[o + 1] - oy) * iy; a1 = (box[o + 4] - oy) * iy; if (a0 > a1) { const t = a0; a0 = a1; a1 = t; } if (a0 > n0) n0 = a0; if (a1 < f0) f0 = a1;
      a0 = (box[o + 2] - oz) * iz; a1 = (box[o + 5] - oz) * iz; if (a0 > a1) { const t = a0; a0 = a1; a1 = t; } if (a0 > n0) n0 = a0; if (a1 < f0) f0 = a1;
      a0 = (box[o + 6] - ox) * ix; a1 = (box[o + 9] - ox) * ix; let n1 = a0 < a1 ? a0 : a1, f1 = a0 < a1 ? a1 : a0;
      a0 = (box[o + 7] - oy) * iy; a1 = (box[o + 10] - oy) * iy; if (a0 > a1) { const t = a0; a0 = a1; a1 = t; } if (a0 > n1) n1 = a0; if (a1 < f1) f1 = a1;
      a0 = (box[o + 8] - oz) * iz; a1 = (box[o + 11] - oz) * iz; if (a0 > a1) { const t = a0; a0 = a1; a1 = t; } if (a0 > n1) n1 = a0; if (a1 < f1) f1 = a1;
      const h0 = n0 <= f0 && f0 > 0 && n0 < best, h1 = n1 <= f1 && f1 > 0 && n1 < best; let c0 = h0 ? kid[node * 2] : 0, c1 = h1 ? kid[node * 2 + 1] : 0, go = -1;
      for (let k = 0; k < 2; k++) {
        const c = k ? c1 : c0; if (!(k ? h1 : h0) || c >= 0) continue;
        const e = ~c, first = e >> 3, cnt = e & 7;
        for (let q = first; q < first + cnt; q++) {
          const m = map[q]; if (own === 0 ? part[m] !== 0 : (part[m] !== 0 && part[m] !== own)) continue;
          const p = q * 9, e1x = tri[p + 3], e1y = tri[p + 4], e1z = tri[p + 5], e2x = tri[p + 6], e2y = tri[p + 7], e2z = tri[p + 8];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
          if (det < 1e-14 && det > -1e-14) continue; const inv = 1 / det, tx = ox - tri[p], ty = oy - tri[p + 1], tz = oz - tri[p + 2];
          const u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue; const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) continue; const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (t > 0 && t < best) { best = t; hit.tri = m; hit.u = u; hit.v = v; hit.back = det < 0; hit.t = t; if (any) return true; }
        }
      }
      const g0 = h0 && c0 >= 0, g1 = h1 && c1 >= 0;
      if (g0 && g1) { if (n0 <= n1) { go = c0; stack[sp++] = c1; } else { go = c1; stack[sp++] = c0; } } else if (g0) go = c0; else if (g1) go = c1;
      if (go < 0) { if (!sp) break; go = stack[--sp]; }
      node = go;
    }
    return hit.tri >= 0;
  };
  return { trace, hit };
}
