// The modelling kit.
//
// Everything in the cockpit is a grid patch: nu x nv points with normals, a
// wear weight, and a rectangle in the lightmap atlas that maps to the grid's
// own parameterisation. That one restriction is what lets the same file run in
// the browser and in the offline baker: a lightmap texel is a parameter pair, a
// parameter pair is a bilinear lookup, and so the baker never rasterises a UV
// layout and can never disagree with the renderer about which bit of steel a
// texel belongs to.
//
// No three.js in here, and no DOM. tools/bake_cockpit.mjs and tests import it
// straight into node.
//
// Bevels are explicit geometry. A profile is a polyline whose corners are
// replaced by arcs that are tangent to their neighbours, so the flat's normal
// and the arc's first normal are the same vector and the highlight runs round
// the edge instead of stopping at it.

// --- small vectors ---------------------------------------------------------

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const mad = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.sqrt(dot(a, a));
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const rad = (d) => d * Math.PI / 180;

/** Deterministic hash in [0,1). Both engines must build the same cockpit. */
export function hash(n) {
  let h = Math.imul(Math.round(n * 1000) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// --- frames ----------------------------------------------------------------

/** A frame whose z is `z` and whose y is as close to `up` as it can be. */
export function frame(o, z, up = [0, 1, 0]) {
  const Z = norm(z);
  let X = cross(up, Z);
  if (len(X) < 1e-5) X = cross([0, 0, 1], Z);
  X = norm(X);
  return { o, x: X, y: cross(Z, X), z: Z };
}
export const at = (f, a, b, c = 0) => [
  f.o[0] + f.x[0] * a + f.y[0] * b + f.z[0] * c,
  f.o[1] + f.x[1] * a + f.y[1] * b + f.z[1] * c,
  f.o[2] + f.x[2] * a + f.y[2] * b + f.z[2] * c];
export const dirIn = (f, a, b, c = 0) => [
  f.x[0] * a + f.y[0] * b + f.z[0] * c,
  f.x[1] * a + f.y[1] * b + f.z[1] * c,
  f.x[2] * a + f.y[2] * b + f.z[2] * c];
/** Coordinates of a ship-space point in a frame. */
export const into = (f, p) => { const q = sub(p, f.o); return [dot(q, f.x), dot(q, f.y), dot(q, f.z)]; };
/** Offset, and optionally spin about its own z. */
export function shift(f, a, b, c = 0, spin = 0) {
  const o = at(f, a, b, c), cs = Math.cos(spin), sn = Math.sin(spin);
  return { o, x: add(mul(f.x, cs), mul(f.y, sn)), y: add(mul(f.x, -sn), mul(f.y, cs)), z: f.z };
}
/** Rotate about the frame's own x (pitch) or y (yaw). */
export function tip(f, about, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  if (about === 'x') return { o: f.o, x: f.x, y: add(mul(f.y, c), mul(f.z, s)), z: add(mul(f.y, -s), mul(f.z, c)) };
  return { o: f.o, x: add(mul(f.x, c), mul(f.z, -s)), y: f.y, z: add(mul(f.x, s), mul(f.z, c)) };
}
/** Permute so that the frame's old x or y becomes the new z. */
export const alongX = (f) => ({ o: f.o, x: f.y, y: f.z, z: f.x });
export const alongY = (f) => ({ o: f.o, x: f.z, y: f.x, z: f.y });
export const flipZ = (f) => ({ o: f.o, x: mul(f.x, -1), y: f.y, z: mul(f.z, -1) });

// --- profiles --------------------------------------------------------------

/**
 * Round the corners of a polyline.
 *
 * Points are [a, b, radius]. The normal is the right-hand side of travel, so a
 * counter-clockwise closed polygon gets outward normals and a lathe profile that
 * climbs its outer wall and turns in to the axis gets outward ones too.
 *
 * `w` is wear: 1 on an arc, falling to 0 a few millimetres into the flat. It is
 * what tells the paint where to have been knocked off.
 */
export function fillet(pts, { closed = false, seg = 3, guard = 0.006, sharp = false } = {}) {
  const n = pts.length, out = [];
  const push = (a, b, na, nb, w) => {
    const l = out[out.length - 1];
    if (l && Math.abs(l.a - a) + Math.abs(l.b - b) < 1e-7 && Math.abs(l.na - na) + Math.abs(l.nb - nb) < 1e-5) { l.w = Math.max(l.w, w); return; }
    out.push({ a, b, na, nb, w });
  };
  const seglen = [], dir = [];
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const p = pts[i], q = pts[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-9;
    seglen.push(l); dir.push([(q[0] - p[0]) / l, (q[1] - p[1]) / l]);
  }
  const corner = (i) => {        // emits arc i, returns trimmed distance
    const p = pts[i], d0 = dir[(i - 1 + m) % m], d1 = dir[i % m];
    const cr = d0[0] * d1[1] - d0[1] * d1[0], dt = clamp(d0[0] * d1[0] + d0[1] * d1[1], -1, 1);
    const ang = Math.atan2(cr, dt), r = p[2] || 0;
    if (r <= 0 || Math.abs(ang) < 1e-3) return { t: 0, ang, r: 0, d0, d1, p };
    return { t: Math.min(r * Math.abs(Math.tan(ang / 2)), 0.49 * Math.min(seglen[(i - 1 + m) % m], seglen[i % m])), ang, r, d0, d1, p };
  };
  const cs = [];
  for (let i = 0; i < n; i++) cs.push(!closed && (i === 0 || i === n - 1) ? { t: 0, r: 0, p: pts[i] } : corner(i));
  const flat = (i) => {          // the straight run from corner i to i + 1
    const c0 = cs[i], c1 = cs[(i + 1) % n], d = dir[i], L = seglen[i];
    const na = d[1], nb = -d[0], s0 = c0.t, s1 = L - c1.t, run = s1 - s0;
    const e = (s, w) => push(pts[i][0] + d[0] * s, pts[i][1] + d[1] * s, na, nb, w);
    e(s0, c0.r > 0 ? 1 : 0);
    if (!sharp && run > guard * 2.5) {
      if (c0.r > 0) e(s0 + guard, 0);
      if (c1.r > 0) e(s1 - guard, 0);
    }
    e(s1, c1.r > 0 ? 1 : 0);
  };
  const arc = (i) => {
    const c = cs[i]; if (!c.r) return;
    const d0 = c.d0, d1 = c.d1, k = Math.max(1, typeof seg === 'function' ? seg(c) : seg);
    // True radius after clamping the tangent length.
    const R = c.t / Math.abs(Math.tan(c.ang / 2)), sg = Math.sign(c.ang);
    const sx = c.p[0] - d0[0] * c.t, sy = c.p[1] - d0[1] * c.t;
    const cx = sx - d0[1] * R * sg, cy = sy + d0[0] * R * sg;
    for (let j = 1; j < k; j++) {
      const t = c.ang * j / k, co = Math.cos(t), si = Math.sin(t);
      const dx = d0[0] * co - d0[1] * si, dy = d0[0] * si + d0[1] * co;
      push(cx + dy * R * sg, cy - dx * R * sg, dy, -dx, 1);
    }
    void d1;
  };
  for (let i = 0; i < m; i++) { flat(i); arc((i + 1) % n); }
  if (closed) { const f = out[0]; out.push({ ...f }); }
  return out;
}

/**
 * A section for `mitre`: [a, b, radius] points, a outward from the edge, b
 * toward the viewer, listed from the outside in so the normals face the viewer.
 *
 * Unlike `fillet`, the number of points depends only on which corners have a
 * radius, never on how long anything is. Two beams of different widths then
 * have matching sections, and can be mitred into each other.
 */
export function section(pts, { seg = 2, guard = 0.005 } = {}) {
  const n = pts.length, out = [], L = [], D = [];
  for (let i = 0; i < n - 1; i++) { const x = pts[i + 1][0] - pts[i][0], y = pts[i + 1][1] - pts[i][1], l = Math.hypot(x, y) || 1e-9; L.push(l); D.push([x / l, y / l]); }
  const C = pts.map((p, i) => {
    if (i === 0 || i === n - 1 || !p[2]) return { t: 0, r: 0 };
    const u = D[i - 1], v = D[i], ang = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]), h = Math.abs(Math.tan(ang / 2)) || 1e-6;
    const t = Math.min(p[2] * h, 0.45 * Math.min(L[i - 1], L[i])); return { t, r: t / h, ang };
  });
  for (let i = 0; i < n - 1; i++) {
    const c0 = C[i], c1 = C[i + 1], d = D[i], na = d[1], nb = -d[0], s0 = c0.t, s1 = L[i] - c1.t, g = Math.min(guard, 0.3 * (s1 - s0));
    const e = (s, w) => out.push({ a: pts[i][0] + d[0] * s, b: pts[i][1] + d[1] * s, na, nb, w });
    e(s0, c0.r ? 1 : 0); if (c0.r) e(s0 + g, 0); if (c1.r) e(s1 - g, 0); e(s1, c1.r ? 1 : 0);
    if (!c1.r) continue;
    const sg = Math.sign(c1.ang), R = c1.r, sx = pts[i + 1][0] - d[0] * c1.t, sy = pts[i + 1][1] - d[1] * c1.t, cx = sx - d[1] * R * sg, cy = sy + d[0] * R * sg;
    for (let j = 1; j < seg; j++) { const t = c1.ang * j / seg, co = Math.cos(t), si = Math.sin(t), dx = d[0] * co - d[1] * si, dy = d[0] * si + d[1] * co; out.push({ a: cx + dy * R * sg, b: cy - dx * R * sg, na: dy, nb: -dx, w: 1 }); }
  }
  return out;
}

/** Move a polygon's edges outward, by one distance or one per edge. */
export function offset(poly, a) {
  const n = poly.length, A = (i) => (Array.isArray(a) ? a[i] : a);
  const N = poly.map((p, i) => { const q = poly[(i + 1) % n], x = q[0] - p[0], y = q[1] - p[1], l = Math.hypot(x, y); return [y / l, -x / l]; });
  return poly.map((p, j) => { const e = (j - 1 + n) % n, u = N[e], v = N[j], det = u[0] * v[1] - u[1] * v[0]; return [p[0] + (A(e) * v[1] - A(j) * u[1]) / det, p[1] + (u[0] * A(j) - v[0] * A(e)) / det]; });
}

/** A rectangle with its corners cut off, counter-clockwise from the lower right. */
export const cutRect = (hx, hy, c) => [[hx - c, -hy], [hx, -hy + c], [hx, hy - c], [hx - c, hy], [-hx + c, hy], [-hx, hy - c], [-hx, -hy + c], [-hx + c, -hy]];

/** A rounded rectangle, counter-clockwise, as a closed profile. */
export const rrect = (hx, hy, r, seg = 4, guard = 0.006) =>
  fillet([[-hx, -hy, r], [hx, -hy, r], [hx, hy, r], [-hx, hy, r]], { closed: true, seg, guard });
export const circle = (r, n) => {
  const o = [];
  for (let i = 0; i <= n; i++) { const t = i / n * Math.PI * 2; o.push({ a: Math.cos(t) * r, b: Math.sin(t) * r, na: Math.cos(t), nb: Math.sin(t), w: 0 }); }
  return o;
};

/** Smooth a polyline of 3D points. Centripetal would be better; this is enough. */
export function curve(pts, per = 6) {
  const o = [], n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      o.push([0, 1, 2].map((c) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  o.push(pts[n - 1].slice(0, 3));
  return o;
}

/** Parallel-transported frames along a path; z is the tangent. */
export function transport(path, up = [0, 1, 0], closed = false) {
  const n = path.length, out = [];
  let X = null;
  for (let i = 0; i < n; i++) {
    const a = path[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const T = norm(sub(b, a));
    if (!X) { X = cross(up, T); if (len(X) < 1e-4) X = cross([1, 0, 0], T); }
    X = norm(sub(X, mul(T, dot(X, T))));
    out.push({ o: path[i], x: X, y: cross(T, X), z: T });
  }
  return out;
}

// --- the accumulator -------------------------------------------------------

export class Kit {
  constructor() {
    this.patches = [];
    /** Defaults every primitive inherits; `using` scopes changes to them. */
    this.cur = { mat: 0, part: 0, texel: 0.010, layer: 'surf', emit: -1, emitW: 1, block: true, inst: 0, wear: 1 };
    this._seed = 1;
  }

  using(o, fn) { const p = this.cur; this.cur = { ...p, ...o }; const r = fn(); this.cur = p; return r; }

  /**
   * The one primitive. `get(i, j)` returns { p, n, w, uv }.
   * Winding is worked out from the normals, so no caller has to think about it.
   */
  grid(nu, nv, get, o = {}) {
    const c = { ...this.cur, ...o };
    const N = nu * nv;
    const P = new Float32Array(N * 3), Nn = new Float32Array(N * 3), W = new Float32Array(N);
    const UV = c.uvs ? new Float32Array(N * 2) : null;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const g = get(i, j), k = j * nu + i;
      P.set(g.p, k * 3); Nn.set(norm(g.n), k * 3); W[k] = (g.w || 0) * c.wear;
      if (UV) { UV[k * 2] = g.uv[0]; UV[k * 2 + 1] = g.uv[1]; }
    }
    const dist = (a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
    // Arc length along each parameter: the texture coordinate, in metres.
    const U = new Float32Array(nu), V = new Float32Array(nv);
    for (let i = 1; i < nu; i++) { let m = 0; for (let j = 0; j < nv; j++) m = Math.max(m, dist(j * nu + i, j * nu + i - 1)); U[i] = U[i - 1] + m; }
    for (let j = 1; j < nv; j++) { let m = 0; for (let i = 0; i < nu; i++) m = Math.max(m, dist(j * nu + i, (j - 1) * nu + i)); V[j] = V[j - 1] + m; }
    // The lightmap parameter gives short segments (bevels) a floor, so a lip
    // three millimetres wide still owns part of a texel.
    const param = (A) => {
      const Q = new Float32Array(A.length); const lo = c.texel * 0.45;
      for (let i = 1; i < A.length; i++) { const d = A[i] - A[i - 1]; Q[i] = Q[i - 1] + (d < 1e-7 ? 0 : Math.max(d, Math.min(lo, d * 3))); }
      const L = Q[A.length - 1] || 1; for (let i = 0; i < Q.length; i++) Q[i] /= L; Q.L = L; return Q;
    };
    const pu = param(U), pv = param(V);
    const cells = (L) => Math.min(1000, Math.max(2, Math.ceil(L / c.texel - 1e-3) + 1));
    this.patches.push({
      nu, nv, P, N: Nn, W, U, V, UV, pu, pv,
      cw: c.cw || cells(pu.L), ch: c.ch || cells(pv.L),
      mat: c.mat, part: c.part, layer: c.layer, emit: c.emit, emitW: c.emitW, block: c.block, inst: c.inst,
      seed: (this._seed = (this._seed * 16807) % 2147483647) % 256, x: 0, y: 0,
    });
    return this;
  }

  /** Any parametric surface; normals come from the grid. `face` points outward. */
  surface(fn, nu, nv, face, o = {}) {
    const pts = [];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) pts.push(fn(i / (nu - 1), j / (nv - 1)));
    const g = (i, j) => pts[clamp(j, 0, nv - 1) * nu + clamp(i, 0, nu - 1)];
    return this.grid(nu, nv, (i, j) => {
      let n = cross(sub(g(i + 1, j), g(i - 1, j)), sub(g(i, j + 1), g(i, j - 1)));
      if (len(n) < 1e-12) n = face;
      if (dot(n, face) < 0) n = mul(n, -1);
      return { p: g(i, j).slice(0, 3), n, w: g(i, j)[3] || 0 };
    }, o);
  }

  /** Flat quad: a b c d around the edge. */
  quad(a, b, c, d, o = {}) {
    const n = norm(cross(sub(b, a), sub(d, a)));
    const nu = o.nu || 2, nv = o.nv || 2;
    return this.grid(nu, nv, (i, j) => {
      const u = i / (nu - 1), v = j / (nv - 1);
      return { p: mix(mix(a, b, u), mix(d, c, u), v), n, w: 0, uv: [u, v] };
    }, o);
  }

  /** A rectangle centred in a frame. */
  plate(f, hx, hy, z = 0, o = {}) {
    return this.quad(at(f, -hx, -hy, z), at(f, hx, -hy, z), at(f, hx, hy, z), at(f, -hx, hy, z), o);
  }

  /**
   * Rounded box standing on the frame's xy plane: half extents hx, hy, height h.
   * One chart for the wall and its top fillet, one for the cap.
   */
  box(f, hx, hy, h, r = 0.003, o = {}) {
    const seg = o.seg || 3;
    r = Math.min(r, hx * 0.98, hy * 0.98, h * 0.98);
    const ring = [];                     // plan outline at zero inset: corner centre + angle
    const corners = [[hx - r, -(hy - r), -Math.PI / 2], [hx - r, hy - r, 0], [-(hx - r), hy - r, Math.PI / 2], [-(hx - r), -(hy - r), Math.PI]];
    const g = 0.006;
    for (let k = 0; k < 4; k++) {
      const [cx, cy, t0] = corners[k];
      for (let i = 0; i <= seg; i++) { const t = t0 + (i / seg) * Math.PI / 2; ring.push([cx, cy, Math.cos(t), Math.sin(t), 1]); }
      const nx = corners[(k + 1) % 4], t = t0 + Math.PI / 2, L = Math.hypot(nx[0] - cx, nx[1] - cy);
      if (L > g * 2.6) {
        const dx = (nx[0] - cx) / L, dy = (nx[1] - cy) / L;
        ring.push([cx + dx * g, cy + dy * g, Math.cos(t), Math.sin(t), 0], [nx[0] - dx * g, nx[1] - dy * g, Math.cos(t), Math.sin(t), 0]);
      }
    }
    ring.push(ring[0].slice());
    const rows = [[1, 0, 0, 0]];         // radial scale, z, normal tilt, wear
    if (h - r > g * 2) rows.push([1, h - r - g, 0, 0]);
    for (let k = 0; k <= seg; k++) { const t = (k / seg) * Math.PI / 2; rows.push([Math.cos(t), h - r + Math.sin(t) * r, t, 1]); }
    this.grid(ring.length, rows.length, (i, j) => {
      const [cx, cy, c, s, w] = ring[i], [k, z, t, wz] = rows[j];
      return { p: at(f, cx + c * r * k, cy + s * r * k, z), n: dirIn(f, c * Math.cos(t), s * Math.cos(t), Math.sin(t)), w: Math.max(w * (j < rows.length - seg - 1 ? 1 : 0), wz) };
    }, o);
    if (o.cap !== false) this._cap(f, hx - r, hy - r, h, g, o);
    if (o.base) this.plate(flipZ(f), hx - r * 0.2, hy - r * 0.2, 0, o);
    return this;
  }

  /** Flat top with a wear margin. */
  _cap(f, hx, hy, z, g, o) {
    const line = (h) => (h > g * 1.3 ? [[-h, 1], [-h + g, 0], [h - g, 0], [h, 1]] : [[-h, 1], [h, 1]]);
    const X = line(hx), Y = line(hy);
    this.grid(X.length, Y.length, (i, j) => ({ p: at(f, X[i][0], Y[j][0], z), n: f.z, w: Math.max(X[i][1], Y[j][1]) }), o);
  }

  /** Extrude an open or closed profile (in the frame's xy) along its z. */
  extrude(f, prof, z0, z1, o = {}) {
    return this.grid(prof.length, 2, (i, j) => ({ p: at(f, prof[i].a, prof[i].b, j ? z1 : z0), n: dirIn(f, prof[i].na, prof[i].nb), w: prof[i].w }), o);
  }

  /** Turned part. Profile is [radius, height, fillet] climbing outward to the axis. */
  lathe(f, pts, seg = 16, o = {}) {
    const pr = o.raw ? pts : fillet(pts, { seg: o.fseg || 2, guard: o.guard || 0.003 });
    const flat = o.flat;                 // hex heads: facet normals
    if (flat) {
      const nu = seg * 2 + 1;
      return this.grid(nu, pr.length, (i, j) => {
        const k = Math.floor((i % (seg * 2)) / 2), e = (i % (seg * 2)) % 2;
        const t = (k + e) / seg * Math.PI * 2, m = (k + 0.5) / seg * Math.PI * 2, q = pr[j];
        return { p: at(f, Math.cos(t) * q.a, Math.sin(t) * q.a, q.b), n: dirIn(f, Math.cos(m) * q.na, Math.sin(m) * q.na, q.nb), w: q.w };
      }, { cw: 4, ch: 3, ...o });
    }
    return this.grid(seg + 1, pr.length, (i, j) => {
      const t = i / seg * Math.PI * 2, q = pr[j], c = Math.cos(t), s = Math.sin(t);
      const kn = o.knurl ? 1 + o.knurl * (i % 2 ? 1 : -1) * (Math.abs(q.nb) < 0.6 ? 1 : 0) : 1;
      return { p: at(f, c * q.a * kn, s * q.a * kn, q.b), n: dirIn(f, c * q.na, s * q.na, q.nb), w: q.w };
    }, o);
  }

  /** Round bar along a path, optionally with a varying radius and domed ends. */
  tube(path, r, seg = 8, o = {}) {
    const fr = transport(path, o.up), n = path.length, R = typeof r === 'function' ? r : () => r;
    const rows = [];
    if (o.ends) { rows.push([0, -R(0) * 0.45, 0, -1], [0, -R(0) * 0.3, 0.75, -0.8]); }
    for (let i = 0; i < n; i++) rows.push([i, 0, 1, 0]);
    if (o.ends) { rows.push([n - 1, R(1) * 0.3, 0.75, 0.8], [n - 1, R(1) * 0.45, 0, 1]); }
    return this.grid(seg + 1, rows.length, (i, j) => {
      const [k, off, sc, nz] = rows[j], f = fr[k], t = i / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      const rr = R(k / (n - 1)) * sc, lat = Math.sqrt(Math.max(0, 1 - nz * nz));
      return { p: at(f, c * rr, s * rr, off), n: dirIn(f, c * lat || (nz ? 0 : c), s * lat || (nz ? 0 : s), nz), w: 0 };
    }, o);
  }

  /**
   * Drag a profile round a planar outline. `ring` is a closed profile in the
   * frame's xy; the section's a runs outward from it and b along the frame's z.
   */
  trim(f, ring, sec, o = {}) {
    return this.grid(ring.length, sec.length, (i, j) => {
      const r = ring[i], s = sec[j];
      return { p: at(f, r.a + r.na * s.a, r.b + r.nb * s.a, s.b), n: dirIn(f, r.na * s.na, r.nb * s.na, s.nb), w: s.w };
    }, o);
  }

  /**
   * Drag a section round a polygon with true mitres: one flat-sided beam per
   * edge. `poly` is [x, y] corners counter-clockwise in the frame, `secs` one
   * section, or one per edge with the same number of points in each.
   */
  mitre(f, poly, secs, o = {}) {
    const n = poly.length, S = (i) => (Array.isArray(secs[0]) ? secs[i] : secs);
    const nrm = poly.map((p, i) => { const q = poly[(i + 1) % n], x = q[0] - p[0], y = q[1] - p[1], l = Math.hypot(x, y); return [y / l, -x / l, l]; });
    const corner = (j, k) => {
      const e = (j - 1 + n) % n, n1 = nrm[e], n2 = nrm[j], s1 = S(e)[k], s2 = S(j)[k], det = n1[0] * n2[1] - n1[1] * n2[0];
      return [poly[j][0] + (s1.a * n2[1] - s2.a * n1[1]) / det, poly[j][1] + (n1[0] * s2.a - n2[0] * s1.a) / det, (s1.b + s2.b) / 2];
    };
    for (let i = 0; i < n; i++) {
      if (o.only && !o.only.includes(i)) continue;
      const s = S(i), N = nrm[i], g = Math.min(0.006, N[2] * 0.2) / N[2], U = [[0, 0.6], [g, 0], [1 - g, 0], [1, 0.6]];
      this.grid(4, s.length, (u, k) => {
        const p = mix(corner(i, k), corner((i + 1) % n, k), U[u][0]), q = s[k];
        return { p: at(f, p[0], p[1], p[2]), n: dirIn(f, N[0] * q.na, N[1] * q.na, q.nb), w: Math.max(q.w, U[u][1] * (o.jointWear ?? 1)) };
      }, o);
    }
    return this;
  }

  /** A slab with a polygon plan, its face at z = 0 and its back at -h, edges bevelled. */
  slab(f, poly, h, bevel = 0.004, o = {}) {
    this.mitre(f, poly, section([[0, -h], [0, 0, bevel], [-Math.max(bevel * 2.2, 0.005), 0]], { seg: o.seg || 2 }), o);
    if (o.cap !== false) this.fan(f, offset(poly, -Math.max(bevel * 2.2, 0.005)), 0, { ...o });
    if (o.base) this.fan(f, poly, -h, { ...o, back: true });
    return this;
  }

  /** Fill a convex outline (a profile or [x, y] list in the frame's xy) at height z. */
  fan(f, ring, z = 0, o = {}) {
    const r = ring.map((q) => (Array.isArray(q) ? q : [q.a, q.b])); r.push(r[0]);
    let x = 0, y = 0; for (let i = 0; i < r.length - 1; i++) { x += r[i][0]; y += r[i][1]; } x /= r.length - 1; y /= r.length - 1;
    return this.grid(r.length, 2, (i, j) => ({ p: at(f, j ? r[i][0] : x, j ? r[i][1] : y, z), n: o.back ? mul(f.z, -1) : f.z, w: 0 }), o);
  }

  /** Drag a profile along arbitrary frames: a on x, b on y. */
  sweep(frames, sec, o = {}) {
    return this.grid(frames.length, sec.length, (i, j) => {
      const f = frames[i], s = sec[j], k = f.s || 1;
      return { p: at(f, s.a * k, s.b * k), n: dirIn(f, s.na, s.nb), w: s.w };
    }, o);
  }

  // --- assembly -------------------------------------------------------------

  /** Shelf-pack the charts. Integer arithmetic only, so every engine agrees. */
  pack(width) {
    const order = this.patches.map((_, i) => i)
      .sort((a, b) => this.patches[b].ch - this.patches[a].ch || this.patches[b].cw - this.patches[a].cw || a - b);
    let x = 1, y = 1, h = 0, used = 0;
    for (const i of order) {
      const p = this.patches[i];
      if (p.cw + 2 > width) throw new Error(`cockpit: chart ${i} is ${p.cw} texels wide`);
      if (x + p.cw + 1 > width) { x = 1; y += h + 1; h = 0; }
      p.x = x; p.y = y; x += p.cw + 1; h = Math.max(h, p.ch); used += p.cw * p.ch;
    }
    this.atlas = { w: width, h: Math.ceil((y + h + 1) / 4) * 4, used };
    return this.atlas;
  }

  /** Vertex and index arrays for one layer. */
  build(layer) {
    // Whatever moves goes last, so that a pass which cannot move it can stop short of it.
    const all = this.patches.filter((p) => p.layer === layer), ps = [...all.filter((p) => p.part === 0), ...all.filter((p) => p.part !== 0)], A = this.atlas;
    let fixed = 0;
    let nv = 0, ni = 0;
    for (const p of ps) { nv += p.nu * p.nv; ni += (p.nu - 1) * (p.nv - 1) * 6; }
    const position = new Float32Array(nv * 3), normal = new Int16Array(nv * 4), tangent = new Int8Array(nv * 4);
    const uv = new Float32Array(nv * 2), uv1 = new Uint16Array(nv * 2), info = new Uint8Array(nv * 4);
    const index = new Uint32Array(ni), patchOf = new Uint16Array(ni / 3);
    let v = 0, k = 0;
    ps.forEach((p, pi) => {
      const { nu, nv: nw } = p, base = v;
      if (p.part === 0) fixed = -1; else if (fixed < 0) fixed = k;
      // Winding: ask the first cell with any area whether it agrees with N.
      let sign = 0;
      const q = (i) => [p.P[i * 3], p.P[i * 3 + 1], p.P[i * 3 + 2]];
      for (let j = 0; j < nw - 1; j++) for (let i = 0; i < nu - 1; i++) {
        const a = j * nu + i, c = cross(sub(q(a + nu + 1), q(a)), sub(q(a + nu), q(a + 1)));
        const n = [0, 1, 2].map((e) => p.N[a * 3 + e] + p.N[(a + nu + 1) * 3 + e]);
        sign += dot(c, n);
      }
      for (let j = 0; j < nw; j++) for (let i = 0; i < nu; i++) {
        const a = j * nu + i;
        position.set(p.P.subarray(a * 3, a * 3 + 3), v * 3);
        for (let e = 0; e < 3; e++) normal[v * 4 + e] = Math.round(p.N[a * 3 + e] * 32767);
        const i0 = Math.max(0, i - 1), i1 = Math.min(nu - 1, i + 1);
        let T = sub(q(j * nu + i1), q(j * nu + i0));
        const nn = [p.N[a * 3], p.N[a * 3 + 1], p.N[a * 3 + 2]];
        T = sub(T, mul(nn, dot(T, nn))); if (len(T) < 1e-9) T = cross(nn, [0.31, 0.9, 0.29]);
        T = norm(T);
        for (let e = 0; e < 3; e++) tangent[v * 4 + e] = Math.round(T[e] * 127);
        // Handedness: does growing v run along N x T or against it?
        const j0 = Math.max(0, j - 1), j1 = Math.min(nw - 1, j + 1);
        tangent[v * 4 + 3] = dot(cross(nn, T), sub(q(j1 * nu + i), q(j0 * nu + i))) < 0 ? -127 : 127;
        uv[v * 2] = p.UV ? p.UV[a * 2] : p.U[i]; uv[v * 2 + 1] = p.UV ? p.UV[a * 2 + 1] : p.V[j];
        uv1[v * 2] = Math.round((p.x + 0.5 + p.pu[i] * (p.cw - 1)) / A.w * 65535);
        uv1[v * 2 + 1] = Math.round((p.y + 0.5 + p.pv[j] * (p.ch - 1)) / A.h * 65535);
        info[v * 4] = layer === 'surf' ? p.mat : p.inst; info[v * 4 + 1] = Math.round(clamp(p.W[a], 0, 1) * 255);
        info[v * 4 + 2] = p.part; info[v * 4 + 3] = p.seed;
        v++;
      }
      for (let j = 0; j < nw - 1; j++) for (let i = 0; i < nu - 1; i++) {
        const a = base + j * nu + i, b = a + 1, c = a + nu + 1, d = a + nu;
        const tri = (x, y, z) => {
          const X = q(x - base), e = cross(sub(q(y - base), X), sub(q(z - base), X));
          if (dot(e, e) < 1e-18) return;
          index[k] = x; index[k + 1] = y; index[k + 2] = z; patchOf[k / 3] = pi; k += 3;
        };
        if (sign >= 0) { tri(a, b, c); tri(a, c, d); } else { tri(a, c, b); tri(a, d, c); }
      }
    });
    return { position, normal, tangent, uv, uv1, info, index: index.slice(0, k), patchOf: patchOf.slice(0, k / 3), patches: ps, vertices: nv, triangles: k / 3, fixed: fixed < 0 ? k : fixed };
  }

  /**
   * One number for the whole model: quantised positions, chart rectangles and
   * materials. The bake carries it and tests/cockpit.test.js compares the two,
   * because a lightmap over geometry that has moved is wrong in a way that looks
   * like art direction.
   */
  hash() {
    let h = 0x811c9dc5 | 0;
    const eat = (n) => { h = Math.imul(h ^ (n & 0xffff), 0x01000193); h = Math.imul(h ^ ((n >> 16) & 0xffff), 0x01000193); };
    eat(this.atlas.w); eat(this.atlas.h);
    for (const p of this.patches) {
      eat(p.x); eat(p.y); eat(p.cw); eat(p.ch); eat(p.mat); eat(p.nu * 4096 + p.nv); eat(p.emit + 1); eat(p.part);
      for (let i = 0; i < p.P.length; i += 7) eat(Math.round(p.P[i] * 2000));
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  /** The atlas alone: cheap enough to check at load, in the browser. */
  layoutHash() {
    let h = 0x811c9dc5 | 0;
    const eat = (n) => { h = Math.imul(h ^ (n & 0xffff), 0x01000193); };
    eat(this.atlas.w); eat(this.atlas.h); eat(this.patches.length);
    for (const p of this.patches) { eat(p.x); eat(p.y); eat(p.cw); eat(p.ch); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
}
