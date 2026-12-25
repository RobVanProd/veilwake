// The cockpit itself.
//
// A pressure cabin built by a boatyard: cast window frames bolted through a
// painted skin, quilted lagging where a hand or a head would find cold steel, a
// wraparound dash under a stitched leather coaming, and the rear monitor bolted
// into the middle of it by somebody who wanted it there more than the designer
// did.
//
// Pure geometry, no three.js: this file runs in the browser, in the baker and in
// the tests, and all three have to get the same cabin. Order matters a little -
// near things are built first so the depth buffer can reject what they hide.

import {
  Kit, frame, at, dirIn, into, shift, tip, alongX, alongY, fillet, rrect, circle, curve, transport,
  add, sub, mul, mad, mix, norm, cross, dot, len, lerp, clamp, rad, hash,
} from './kit.js';
import { MAT } from './materials.js';
import {
  E, EYE, OPENINGS, openingWorld, FRONT_FRAME, PORT_FRAME, STAR_FRAME, ROOF_FRAME, FRONT, wallX, roofY, FLOOR_Y, TAIL_D,
  DASH, dashD, wingFrame, wingSpan, CRT,
} from './layout.js';
import { placeUV, aspect } from './placards.js';

/** Instrument-layer surfaces, by shader branch. */
export const INST = {
  SCOPE: 1, SIGNATURE: 2, BEARING: 3, AIR: 4, ENERGY: 5, ATTITUDE: 6, TURB: 7, DENSITY: 8, COMPASS: 9,
  PLATE_BLACK: 10, STENCIL_SAGE: 11, PLATE_ALU: 12, PLATE_YELLOW: 13, CHART: 14, PHOTO: 15, PLATE_RED: 16, TAPE: 17,
  LAMP: 20,            // 20 + index into LAMPS
  ALARM: 30, BULB: 31, FLOOD: 32,
};
/** Jewel lamps, in the order the shader's uLamp array uses. */
export const LAMPS = ['stall', 'boost', 'lights', 'loud', 'power', 'nav', 'pump'];
/** Rigid moving parts. Index 0 is the ship. */
export const PART = { SHIP: 0, YOKE: 1, THROTTLE: 2, BOOST: 3, VENT: 4, PANEL: 5 };
/** Emitter groups, in lightmap channel order. */
export const EMIT = { PORT: 0, STAR: 1, CENTRE: 2, ALARM: 3, MAP: 4, FLOOD: 5 };
export const EMITTERS = 6;

export const ATLAS_W = 1024;

/** Where the moving parts turn. Read by cockpit.js. */
export const PIVOT = {
  yoke: { o: E(0, -0.372, 0.480), axis: norm([0, -0.52, -0.86]), throw: 0.035 },
  lever: { o: E(-0.587, -0.388, 0.540), axis: [1, 0, 0], throw: 0.62 },
  panel: { o: E(-0.245, 0.612, 0.905), axis: [0, 0, 1] },
};

export function buildModel() {
  const K = new Kit();
  const m = (name, o = {}) => ({ mat: MAT[name], ...o });

  // --- small parts ----------------------------------------------------------

  const tiny = { texel: 0.004 };
  const screw = (f, r = 0.0034, mat = 'steel') => {
    K.lathe(f, [[r, -0.001], [r, r * 0.45, r * 0.3], [0, r * 0.72]], 8, m(mat, { cw: 3, ch: 2, fseg: 1 }));
    const s = shift(f, 0, 0, r * 0.74, hash(f.o[0] * 91 + f.o[1] * 37) * 3.1);
    K.plate(s, r * 0.82, r * 0.16, 0, m('void', { cw: 2, ch: 2 }));
  };
  const hex = (f, r = 0.0072, mat = 'steel') => {
    K.lathe(f, [[r * 1.45, 0], [r * 1.45, 0.0016, 0.0006], [0, 0.0017]], 12, m(mat, { cw: 5, ch: 3, fseg: 1 }));
    K.lathe(shift(f, 0, 0, 0.0014, hash(f.o[0] * 53 + f.o[1] * 71 + f.o[2]) * 3), [[r, 0], [r, 0.0052, 0.001], [r * 0.55, 0.0058, 0.0012], [0, 0.0054]], 6, m(mat, { flat: true, fseg: 1, cw: 5, ch: 3 }));
  };
  const knob = (f, r, h, mat = 'bakelite', o = {}) => {
    K.lathe(f, [[r * 1.25, 0], [r * 1.22, h * 0.24, 0.0012], [r * 1.02, h * 0.34, 0.001], [r * 0.94, h, 0.0016], [r * 0.4, h * 0.985, 0.001], [0, h * 0.97]], o.seg || 24, m(mat, { knurl: 0.028, texel: 0.005, fseg: 2 }));
    K.box(shift(f, 0, r * 0.52, h * 0.96), r * 0.09, r * 0.38, 0.0014, 0.0004, m('cream', { ...tiny, seg: 1 }));
  };
  const toggle = (f, up = 1, o = {}) => {
    K.lathe(f, [[0.0088, 0], [0.0088, 0.0026, 0.0007], [0, 0.0026]], 6, m('steel', { flat: true, fseg: 1 }));
    K.lathe(shift(f, 0, 0, 0.0024), [[0.0052, 0], [0.0052, 0.0046, 0.0008], [0, 0.0048]], 10, m('steel', { cw: 5, ch: 3, fseg: 1 }));
    const t = tip(f, 'x', -up * rad(24)), a = at(t, 0, 0, 0.004), L = o.long || 0.021;
    K.tube([a, at(t, 0, 0, L * 0.5), at(t, 0, 0, L)], (u) => 0.0021 + 0.0017 * u * u, 8, m(o.mat || 'chrome', { ends: true, cw: 5, ch: 5 }));
  };
  const guard = (f, open = 0.35, mat = 'red') => {     // the flip-up cover over a switch
    for (const s of [-1, 1]) K.box(alongX(shift(f, s * 0.0125 - 0.0007, 0.020, 0.004)), 0.0035, 0.0035, 0.0014, 0.0004, m('steel', { ...tiny, seg: 1 }));
    const h = tip(shift(f, 0, 0.020, 0.005), 'x', -open);
    K.surface((u, v) => { const x = lerp(-0.0115, 0.0115, u), b = 0.0095 * Math.pow(Math.sin(Math.PI * clamp(v * 0.96 + 0.02, 0, 1)), 0.55); return at(h, x, -0.041 * v, b + 0.003); }, 4, 9, h.z, m(mat, tiny));
    for (const s of [-1, 1]) K.surface((u, v) => { const b = 0.0095 * Math.pow(Math.sin(Math.PI * clamp(v * 0.96 + 0.02, 0, 1)), 0.55); return at(h, s * 0.0115, -0.041 * v, lerp(0, b, u) + 0.003); }, 2, 9, mul(h.x, s), m(mat, tiny));
  };
  const placard = (f, key, h, inst = INST.PLATE_BLACK, o = {}) => {
    const hy = h / 2, hx = hy * aspect(key) * (o.stretch || 1), t = o.t ?? 0.0012;
    if (t > 0.0005) K.box(f, hx + 0.0008, hy + 0.0008, t, 0.0005, m(o.edge || 'alu', { cap: false, seg: 1, texel: 0.006 }));
    const c = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]].map(([a, b]) => at(f, a, b, t + 0.0001));
    K.grid(2, 2, (i, j) => ({ p: j ? c[i ? 2 : 3] : c[i ? 1 : 0], n: f.z, uv: placeUV(key, i, j) }), { mat: MAT[o.mat || 'placard'], inst, layer: 'inst', uvs: true, texel: 0.008 });
    if (o.screws) for (const s of [-1, 1]) screw(shift(f, s * (hx - 0.004), 0, t), 0.0019);
  };
  /** A disc of the instrument layer with uv running -1..1 across it. */
  const disc = (f, r, z, o, seg = 32) => K.grid(seg + 1, 2, (i, j) => {
    const t = i / seg * Math.PI * 2, c = Math.cos(t) * j, s = Math.sin(t) * j;
    return { p: at(f, c * r, s * r, z), n: f.z, uv: [c, s] };
  }, { layer: 'inst', mat: MAT.dial, uvs: true, texel: 0.006, ...o });
  /** Watch-glass. Not solid to the baker: it is glass. */
  const glass = (f, r, z, dome = 0.0022) => K.grid(33, 5, (i, j) => {
    const t = i / 32 * Math.PI * 2, q = j / 4, c = Math.cos(t), s = Math.sin(t);
    return { p: at(f, c * r * q, s * r * q, z + dome * (1 - q * q)), n: dirIn(f, c * q * 2 * dome / r * 1.6, s * q * 2 * dome / r * 1.6, 1), uv: [c * q, s * q] };
  }, { layer: 'glass', block: false, uvs: true, texel: 0.02, cw: 5, ch: 3 });

  /** A round instrument: square flange, four screws, turned bezel, face, glass. */
  const gauge = (f, r, inst, o = {}) => {
    const R = r + (o.rim || 0.0075), H = o.h || 0.014;
    K.box(f, R + 0.001, R + 0.001, 0.0032, 0.0012, m(o.flange || 'crinkle', { texel: 0.004, seg: 2 }));
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(f, a * R * 0.86, b * R * 0.86, 0.0032), 0.0030);
    K.lathe(shift(f, 0, 0, 0.003), [[R, 0], [R, H - 0.003, 0.0026], [r + 0.0012, H - 0.003, 0.0012], [r - 0.0006, H - 0.0062, 0.0008], [r - 0.0006, 0.0008]], 40, m(o.bezel || 'crinkle', { texel: 0.0045, fseg: 3, guard: 0.0015 }));
    disc(f, r, 0.0042, { inst, emit: o.emit ?? -1, emitW: o.emitW ?? 1 }, 36);
    glass(f, r + 0.0008, H - 0.0050);
  };
  /** A jewel lamp in a bezel. */
  const jewel = (f, id, r = 0.0062, emit = -1) => {
    K.lathe(f, [[r * 1.55, 0], [r * 1.5, 0.0035, 0.0012], [r * 1.08, 0.0042, 0.0008], [r * 1.0, 0.002]], 18, m('alu', { cw: 6, ch: 4 }));
    K.grid(13, 4, (i, j) => { const t = i / 12 * Math.PI * 2, q = j / 3 * Math.PI / 2, c = Math.cos(q) * r, z = Math.sin(q) * r * 0.62; const n = dirIn(f, Math.cos(t) * Math.cos(q), Math.sin(t) * Math.cos(q), Math.sin(q) * 1.4); return { p: at(f, Math.cos(t) * c, Math.sin(t) * c, 0.002 + z), n, uv: [Math.cos(t) * Math.cos(q), Math.sin(t) * Math.cos(q)] }; },
      { layer: 'inst', inst: INST.LAMP + LAMPS.indexOf(id), mat: MAT.lens, uvs: true, cw: 5, ch: 3, emit, emitW: 0.4 });
  };
  const clip = (p, T, N, r, mat = 'alu') => {          // P-clip: a strap over a cable, screwed down beside it
    const f = frame(mad(p, N, -r), T, N), n = 9, w = 0.0055;
    K.surface((u, v) => { const t = Math.PI * u; return at(f, Math.cos(t) * (r + 0.0012), r + Math.sin(t) * (r + 0.0012), lerp(-w, w, v)); }, n, 2, N, m(mat, { cw: 5, ch: 2 }));
    const g = frame(at(f, r + 0.0075, 0, 0), N, T);
    K.box(g, 0.0068, w, 0.0016, 0.0005, m(mat, { ...tiny, seg: 1 })); screw(shift(g, 0, 0, 0.0016), 0.0028);
  };
  /** A cable lying on a surface with clips along it. */
  const run = (pts, r, mat, N, every = 0.13, per = 6, seg = 8) => {
    const path = curve(pts, per); K.tube(path, r, seg, m(mat, { up: N, texel: 0.012 }));
    if (!every) return path;
    let acc = every * 0.6;
    for (let i = 1; i < path.length; i++) { const d = sub(path[i], path[i - 1]); acc += len(d); if (acc > every) { acc = 0; const T = norm(d); clip(path[i], T, norm(sub(N, mul(T, dot(N, T)))), r); } }
    return path;
  };
  const handle = (a, b, N, lift, r, mat, o = {}) => {
    const A = mad(a, N, lift), B = mad(b, N, lift), T = norm(sub(b, a)), k = lift * 0.7;
    const path = [a, mad(a, N, lift * 0.55), mad(mad(a, N, lift * 0.93), T, k * 0.32), mad(A, T, k), mix(A, B, 0.5), mad(B, T, -k), mad(mad(b, N, lift * 0.93), T, -k * 0.32), mad(b, N, lift * 0.55), b];
    K.tube(curve(path, 5), r, 12, m(mat, { texel: 0.008, ...o }));
    for (const p of [a, b]) { const f = frame(p, N, T); K.box(f, r * 1.7, r * 2.6, 0.005, 0.0018, m(o.foot || 'alu', tiny)); for (const s of [-1, 1]) screw(shift(f, 0, s * r * 1.9, 0.005), 0.0032); }
  };

  // ==========================================================================
  // The yoke. Nearest thing to the eye, so first.
  // ==========================================================================

  K.using({ part: PART.YOKE, texel: 0.0045 }, () => {
    const P = PIVOT.yoke, f = frame(P.o, mul(P.axis, -1));       // z back along the shaft, at the pilot
    K.lathe(shift(f, 0, 0, -0.30), [[0.0135, 0], [0.0135, 0.285]], 20, m('chrome', { texel: 0.012 }));
    K.lathe(shift(f, 0, 0, -0.045), [[0.022, 0], [0.022, 0.034, 0.003], [0.0135, 0.037]], 20, m('rubber'));
    // Hub: a casting with a cover plate.
    K.box(shift(f, 0, 0, -0.016), 0.040, 0.027, 0.034, 0.008, m('frame', { seg: 4, base: true }));
    K.box(shift(f, 0, 0, 0.0175), 0.029, 0.017, 0.0022, 0.0009, m('alu', { seg: 1 }));
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(f, a * 0.025, b * 0.013, 0.0197), 0.0027);
    for (const s of [-1, 1]) {
      const pts = [[0.026, 0.000, 0], [0.070, -0.010, 0.001], [0.112, -0.004, 0.004], [0.142, 0.022, 0.006], [0.153, 0.062, 0.006], [0.147, 0.112, 0.000]].map(([a, b, c]) => at(f, s * a, b, c));
      const path = curve(pts, 7), n = path.length - 1;
      // Bare casting inboard, leather-bound grip outboard: two tubes that meet in a whipping.
      const cut = Math.floor(n * 0.50);
      K.tube(path.slice(0, cut + 1), (u) => 0.0135 - 0.0012 * Math.sin(u * Math.PI), 14, m('frame', { up: f.z }));
      K.tube(path.slice(cut), (u) => 0.0165 + 0.0012 * Math.sin(u * 14) * (u < 0.86 ? 1 : 0), 18, m('leather', { up: f.z, ends: true, texel: 0.0035, wear: 0.8 }));
      const fr = transport(path, f.z)[cut]; K.lathe(shift(fr, 0, 0, -0.004), [[0.0150, 0], [0.0182, 0.001, 0.0012], [0.0182, 0.0068, 0.0012], [0.0160, 0.008]], 18, m('alu'));
      // Lacing up the inside of the grip.
      for (let i = cut + 3; i < n - 3; i++) { const q = path[i], T = norm(sub(path[i + 1], path[i - 1])), In = norm(cross(T, mul(f.z, s))); const g = frame(mad(q, In, 0.0166), In, T); K.box(shift(g, 0, 0, -0.001, (i & 1 ? 1 : -1) * 0.6), 0.0046, 0.0009, 0.0016, 0.0006, m('thread', { seg: 1, cw: 2, ch: 2 })); }
      const top = frame(path[n], norm(sub(path[n], path[n - 2])), f.z);
      if (s > 0) { K.box(shift(top, 0, 0.001, 0.004), 0.009, 0.010, 0.009, 0.003, m('bakelite')); K.lathe(shift(top, 0, 0.001, 0.012), [[0.0052, 0], [0.0052, 0.004, 0.0014], [0, 0.0045]], 14, m('red', { cw: 6, ch: 3 })); }
      else { K.box(shift(top, 0, 0.001, 0.004), 0.009, 0.010, 0.008, 0.003, m('bakelite')); toggle(shift(top, 0, 0.001, 0.0118), 0.4, { long: 0.012, mat: 'cream' }); }
      // Trigger wire, stapled down the back of the horn.
      K.tube(path.slice(4, n - 2).map((p) => mad(p, f.z, -0.0165)), 0.0022, 6, m('wireRed', { texel: 0.01 }));
    }
  });

  // ==========================================================================
  // Throttle quadrant
  // ==========================================================================
  {
    const P = PIVOT.lever, o = P.o, y = (r, t) => [Math.sin(t) * r, Math.cos(t) * r];   // t from vertical, + forward
    const R = 0.066, half = 0.046, t0 = rad(-62), t1 = rad(62), N = 15;
    const pt = (x, r, t) => { const [f, u] = y(r, t); return add(o, [x, u, -f]); };
    // Drum top in four strips with slots between, then cheeks.
    const strips = [[-half, -0.0315], [-0.0275, -0.0135], [-0.0095, 0.0095], [0.0135, 0.0275], [0.0315, half]];
    for (const [a, b] of strips) K.surface((u, v) => pt(lerp(a, b, u), R, lerp(t0, t1, v)), 2, N, [0, 1, 0], m('crinkle', { texel: 0.004 }));
    K.surface((u, v) => pt(lerp(-half, half, u), R - 0.014, lerp(t0, t1, v)), 2, 7, [0, 1, 0], m('void'));
    for (const s of [-1, 1]) {
      K.grid(N, 4, (i, j) => { const t = lerp(t0, t1, i / (N - 1)); const r = [R - 0.05, R - 0.004, R + 0.002, R + 0.004][j]; return { p: pt(s * (half + [0.004, 0.004, 0.003, 0][j]), r, t), n: j < 2 ? [s, 0, 0] : j === 2 ? norm(add([s, 0, 0], [0, Math.cos(t), -Math.sin(t)])) : [0, Math.cos(t), -Math.sin(t)], w: j ? 1 : 0 }; }, m('frame', { texel: 0.005 }));
    }
    // Detent plate with engraved legends down the middle strip.
    for (const [x, key] of [[-0.0205, 'p_thrust'], [0, 'p_boost'], [0.0205, 'p_vent']]) {
      const t = rad(-50), f = frame(pt(x, R + 0.0002, t), [0, Math.cos(t), -Math.sin(t)], [0, 0.3, -1]); placard(f, key, 0.0056, INST.PLATE_BLACK, { t: 0.0004, stretch: 0.62 });
    }
    for (let i = 0; i < 9; i++) for (const x of [-0.0398, 0.0398]) { const t = lerp(rad(-38), rad(38), i / 8), f = frame(pt(x, R, t), [0, Math.cos(t), -Math.sin(t)], [0, 0, -1]); K.box(f, i % 4 ? 0.0028 : 0.0046, 0.0006, 0.0003, 0.0001, m('cream', { seg: 1, cw: 2, ch: 2 })); }
    const lever = (part, x, L, build) => K.using({ part }, () => {
      const base = add(o, [x, 0, 0]);
      const f = frame(add(base, [0, 0.040, 0]), [0, 1, 0], [0, 0, -1]);
      K.box(f, 0.0017, 0.0075, L - 0.040, 0.0008, m('steel', { seg: 1, texel: 0.006 }));
      build(shift(f, 0, 0, L - 0.044));
    });
    lever(PART.THROTTLE, -0.0205, 0.118, (f) => {           // the big one: a T-bar worn to brass at the ends
      const h = alongX(shift(f, -0.021, 0, 0.010));
      K.lathe(h, [[0, 0], [0.0095, 0, 0.003], [0.0118, 0.010, 0.006], [0.0105, 0.021, 0.02], [0.0118, 0.032, 0.006], [0.0095, 0.042, 0.003], [0, 0.042]], 20, m('bakelite', { texel: 0.004, fseg: 3 }));
      K.lathe(shift(h, 0, 0, 0.0405), [[0.0062, 0], [0.0062, 0.0030, 0.001], [0, 0.0032]], 12, m('brass', { cw: 6, ch: 3 }));
    });
    lever(PART.BOOST, 0, 0.104, (f) => K.lathe(f, [[0.006, 0], [0.0105, 0.004, 0.004], [0.0122, 0.013, 0.007], [0.008, 0.023, 0.006], [0, 0.0235]], 20, m('red', { texel: 0.004, fseg: 3 })));
    lever(PART.VENT, 0.0205, 0.094, (f) => K.box(shift(f, 0, 0, 0), 0.0055, 0.011, 0.016, 0.0035, m('cream', { texel: 0.004 })));
    // The pedestal it sits in.
    const pf = frame(E(-0.730, -0.540, 0.440), [0, 1, 0], [0, 0, -1]);
    K.box(pf, 0.205, 0.180, 0.160, 0.010, m('sage', { texel: 0.007, seg: 4 }));
    const top = shift(pf, 0, 0, 0.160);
    K.box(shift(top, 0.143, 0.060, 0), 0.057, 0.108, 0.006, 0.002, m('panel', { texel: 0.006 }));
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(top, 0.143 + a * 0.050, 0.060 + b * 0.100, 0.006), 0.0036);
    // Outboard of the drum: fuses, a trim wheel let into the top, and a placard.
    K.box(shift(top, -0.075, 0.045, 0), 0.070, 0.105, 0.005, 0.002, m('panel', { texel: 0.007 }));
    for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) { const g = shift(top, -0.115 + i * 0.030, 0.120 - j * 0.034, 0.005); K.lathe(g, [[0.0085, 0], [0.0085, 0.004, 0.001], [0.0058, 0.0045, 0.0008], [0.0052, 0.011, 0.0012], [0, 0.0112]], 14, m(j === 1 && i === 2 ? 'red' : 'bakelite', { cw: 7, ch: 4 })); K.plate(shift(g, 0, -0.0135, 0.0004), 0.0075, 0.0022, 0, m('cream', { cw: 2, ch: 2 })); }
    const wh = alongX(shift(top, 0.040, 0.090, -0.018)); K.lathe(shift(wh, 0, 0, -0.008), [[0.030, 0, 0.002], [0.036, 0.003, 0.002], [0.036, 0.013, 0.002], [0.030, 0.016]], 40, m('bakelite', { knurl: 0.02, texel: 0.005 }));
    placard(shift(top, -0.075, -0.105, 0), 'p_silent', 0.015, INST.PLATE_YELLOW, { screws: true });
  }

  // ==========================================================================
  // Rear monitor
  // ==========================================================================
  {
    const { f, hx, hy } = CRT;
    // The tube face: a shallow pillow, slightly barrelled at the edges.
    const face = (u, v, lift) => {
      const a = u * 2 - 1, b = v * 2 - 1, q = 1 + 0.018 * (1 - a * a) * Math.abs(b) + 0.018 * (1 - b * b) * Math.abs(a);
      return { p: at(f, a * hx * q, b * hy * q, 0.002 + lift + 0.0085 * (1 - 0.5 * (a * a + b * b))), n: dirIn(f, a * 0.085, b * 0.060, 1), uv: [u, v] };
    };
    K.grid(17, 11, (i, j) => face(i / 16, j / 10, 0), { layer: 'inst', inst: INST.SCOPE, mat: MAT.dial, uvs: true, texel: 0.012, emit: EMIT.CENTRE });
    K.grid(17, 11, (i, j) => { const g = face(i / 16, j / 10, 0.0012); return { ...g, uv: [i / 8 - 1, j / 5 - 1] }; }, { layer: 'glass', inst: 2, block: false, uvs: true, texel: 0.05 });
    // Rubber mask, then the cast bezel over it.
    const ring = rrect(hx, hy, 0.013, 6);
    K.trim(f, ring, fillet([[0.010, 0.0135], [0.003, 0.0125, 0.002], [-0.0025, 0.0070, 0.001], [-0.0032, 0.0040]], { seg: 2 }), m('rubber', { texel: 0.005 }));
    K.trim(f, ring, fillet([[0.0215, -0.03], [0.0215, 0.0155, 0.0048], [0.0062, 0.0185, 0.0022], [0.0052, 0.0118]], { seg: 4, guard: 0.003 }), m('housing', { texel: 0.004 }));
    // A control strip under the glass.
    const s = shift(f, 0, -hy - 0.0315, 0);
    K.box(shift(s, 0, 0, -0.03), hx + 0.0215, 0.0135, 0.0445, 0.004, m('housing', { texel: 0.005 }));
    [['p_brt', -0.078], ['p_con', -0.042], ['p_hold', 0.042], ['p_gain', 0.078]].forEach(([k, x], i) => { knob(shift(s, x, 0.0005, 0.0145, 0, [0.4, -0.7, 0.2, 1.1][i]), 0.0062, 0.011, 'bakelite', { seg: 18 }); });
    placard(shift(s, 0, 0, 0.0145), 'p_aft', 0.0098, INST.PLATE_ALU, { screws: true, t: 0.001 });
    for (const [a, b] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) screw(shift(f, a * (hx + 0.0135), b * (hy + 0.0125), 0.0162), 0.0032);
    // Case, and the visor over the top of it.
    K.box(shift(f, 0, -0.010, -0.215), hx + 0.0185, hy + 0.030, 0.200, 0.012, m('housing', { texel: 0.010, cap: false }));
    const V = 13, prof = (u) => { const x = lerp(-1, 1, u); return x; };
    const visor = (z0, z1, lift, o) => K.surface((u, v) => { const x = prof(u); const e = Math.pow(Math.abs(x), 5); return at(f, x * (hx + 0.0245), hy + 0.0245 + lift - e * 0.014, lerp(z0, z1, v) - Math.abs(x) * 0.006 * v); }, V, 5, o.face, o);
    visor(-0.06, 0.043, 0.0030, { ...m('rubber', { texel: 0.007 }), face: f.y });
    visor(-0.00, 0.043, 0.0002, { ...m('rubber', { texel: 0.007 }), face: mul(f.y, -1) });
    K.surface((u, v) => { const x = prof(u), e = Math.pow(Math.abs(x), 5), t = v * Math.PI; return at(f, x * (hx + 0.0245), hy + 0.0245 + 0.0016 - e * 0.014 + Math.cos(t) * 0.0016, 0.043 - Math.abs(x) * 0.006 + Math.sin(t) * 0.0018); }, V, 4, f.z, m('rubber', { texel: 0.007 }));
    // Two hand-cut brackets. It was not here when she was built.
    for (const s2 of [-1, 1]) { const g = shift(f, s2 * (hx + 0.0265), 0.018, -0.030); K.box(g, 0.0070, 0.020, 0.026, 0.0016, m('alu', { texel: 0.006 })); hex(shift(g, 0, 0.009, 0.026), 0.0046); hex(shift(g, 0, -0.009, 0.026), 0.0046); }
  }

  // ==========================================================================
  // Dash wings, instruments, coaming
  // ==========================================================================

  const wings = { [-1]: wingFrame(-1), 1: wingFrame(1) };
  const L = wingSpan + 0.15, DEEP = 0.30;                       // runs on into the wall
  for (const s of [-1, 1]) {
    const f = wings[s], x0 = -0.03, X = (a) => s * a;
    // Three plates with real gaps between them, over a dark void.
    const cuts = [[x0, 0.0755], [0.0785, 0.3920], [0.3950, L]];
    for (const [a, b] of cuts) {
      const c = (a + b) / 2, hw = (b - a) / 2;
      K.box(shift(f, X(c), -DEEP / 2 + 0.012, -0.0045), hw, DEEP / 2, 0.0045, 0.0014, m('panel', { texel: 0.0055 }));
      for (const u of [-1, 1]) for (const v of [-0.012, -0.142]) if (hw > 0.05 || u < 0) screw(shift(f, X(c + u * (hw - 0.0085)), v, 0), 0.0034);
    }
    K.plate(shift(f, X(L / 2 - 0.01), -DEEP / 2, 0), L / 2 + 0.01, DEEP / 2, -0.012, m('void', { texel: 0.04 }));
  }
  {
    const p = wings[-1], q = wings[1];
    gauge(shift(p, -0.150, -0.0600, 0), 0.0520, INST.BEARING, { rim: 0.0095, h: 0.019, bezel: 'housing', flange: 'crinkle', emit: EMIT.PORT });
    gauge(shift(p, -0.267, -0.0560, 0), 0.0450, INST.ATTITUDE, { emit: EMIT.PORT, emitW: 0.12 });
    gauge(shift(p, -0.374, -0.0560, 0), 0.0450, INST.AIR, { emit: EMIT.PORT, emitW: 0.12 });
    gauge(shift(q, 0.329, -0.0560, 0), 0.0450, INST.ENERGY, { emit: EMIT.STAR, emitW: 0.12 });
    gauge(shift(q, 0.418, -0.0275, 0), 0.0225, INST.TURB, { rim: 0.0050, h: 0.011, emit: EMIT.STAR, emitW: 0.12 });
    gauge(shift(q, 0.418, -0.0870, 0), 0.0225, INST.DENSITY, { rim: 0.0050, h: 0.011, emit: EMIT.STAR, emitW: 0.12 });
    // Own-emission display: a small oblong tube in a cast surround.
    const g = shift(q, 0.168, -0.0590, 0), hx = 0.080, hy = 0.0480, ring = rrect(hx, hy, 0.009, 5);
    const face = (u, v, z) => { const a = u * 2 - 1, b = v * 2 - 1; return { p: at(g, a * hx, b * hy, z + 0.0050 * (1 - 0.5 * (a * a + b * b))), n: dirIn(g, a * 0.07, b * 0.05, 1) }; };
    K.grid(13, 9, (i, j) => ({ ...face(i / 12, j / 8, 0.0015), uv: [i / 12, j / 8] }), { layer: 'inst', inst: INST.SIGNATURE, mat: MAT.dial, uvs: true, texel: 0.012, emit: EMIT.STAR });
    K.grid(13, 9, (i, j) => ({ ...face(i / 12, j / 8, 0.0028), uv: [i / 6 - 1, j / 4 - 1] }), { layer: 'glass', block: false, uvs: true, texel: 0.05 });
    K.trim(g, ring, fillet([[0.0125, -0.002], [0.0125, 0.0130, 0.0036], [0.0030, 0.0145, 0.0018], [-0.0030, 0.0030]], { seg: 3, guard: 0.002 }), m('housing', { texel: 0.004 }));
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(g, a * (hx + 0.0070), b * (hy + 0.0070), 0.0132), 0.0026);
    // Jewels between the monitor and the instruments.
    [['stall', 'p_stall', p, -0.026], ['boost', 'p_over', p, -0.026], ['lights', 'p_lamp', p, -0.026]].forEach(([id, k, f, x], i) => { const y = -0.030 - i * 0.038; jewel(shift(f, x, y, 0), id); placard(shift(f, x, y - 0.0155, 0), k, 0.0062, INST.PLATE_BLACK, { t: 0.0006 }); });
    jewel(shift(q, 0.030, -0.042, 0), 'loud', 0.0098, EMIT.STAR); placard(shift(q, 0.030, -0.0640, 0), 'p_loud', 0.0078, INST.PLATE_RED, { t: 0.0008 });
    jewel(shift(q, 0.030, -0.0950, 0), 'power', 0.0050);
    // Legends and the switch row.
    placard(shift(p, -0.150, -0.1310, 0), 'p_hydro', 0.0082, INST.PLATE_BLACK, { t: 0.0008, screws: true });
    placard(shift(p, -0.267, -0.1160, 0), 'p_att', 0.0074); placard(shift(p, -0.374, -0.1160, 0), 'p_air', 0.0074);
    placard(shift(q, 0.168, -0.1275, 0), 'p_emit', 0.0082, INST.PLATE_BLACK, { t: 0.0008, screws: true });
    placard(shift(q, 0.329, -0.1160, 0), 'p_store', 0.0074);
    for (let i = 0; i < 7; i++) { const x = -0.075 - i * 0.058; if (i === 1) { knob(shift(p, x - 0.012, -0.166, 0, 0.6), 0.013, 0.017); continue; } toggle(shift(p, x, -0.163, 0), hash(i + 3) > 0.45 ? 1 : -1); }
    for (let i = 0; i < 8; i++) { const x = 0.070 + i * 0.053; const g2 = shift(q, x, -0.163, 0); if (i === 3) { knob(shift(g2, 0, 0, 0, -0.8), 0.013, 0.017); continue; } toggle(g2, hash(i + 11) > 0.4 ? 1 : -1); if (i === 5 || i === 6) guard(g2, i === 5 ? 0.22 : 1.5); }
    // A strip of tape with a note on it, stuck on crooked.
    placard(shift(q, 0.250, -0.1290, 0, 0.05), 'p_quiet', 0.0098, INST.TAPE, { t: 0.0003, stretch: 0.8, mat: 'paper' });
  }

  // The coaming: padded lip along the whole dash, deck behind it, stitching.
  {
    const slope = DASH.slope, xE = 1.02, dAt = (x) => (Math.abs(x) <= DASH.xW ? dashD(x) : dashD(DASH.xW) - 0.275 * (Math.abs(x) - DASH.xW));
    const plan = fillet([[-xE, dAt(xE)], [-DASH.xC, DASH.dC, 0.16], [DASH.xC, DASH.dC, 0.16], [xE, dAt(xE)]], { seg: 9, sharp: true });
    const pts = [];                                              // resampled finely enough to stitch
    for (let i = 0; i < plan.length - 1; i++) { const a = plan[i], b = plan[i + 1], n = Math.max(1, Math.round(Math.hypot(a.a - b.a, a.b - b.b) / 0.04)); for (let k = 0; k < n; k++) pts.push([lerp(a.a, b.a, k / n), lerp(a.b, b.b, k / n)]); }
    pts.push([xE, dAt(xE)]);
    const P = pts.map(([x, d]) => E(x, slope * d, d));
    const fr = P.map((p, i) => {
      const T = norm(sub(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)])), out = norm(cross(T, [0, 1, 0]));  // toward pilot
      return { o: p, x: out, y: cross(out, mul(T, -1)), z: mul(T, -1), T };
    });
    for (const f of fr) if (f.y[1] < 0) f.y = mul(f.y, -1);
    // a toward the pilot, b up. Fat rolled lip with a seam 14 mm behind the nose.
    const lip = fillet([[-0.012, -0.027], [0.013, -0.030, 0.010], [0.022, -0.012, 0.014], [0.014, 0.000, 0.012], [0.0005, 0.0012, 0.003], [-0.0010, -0.0016, 0.0015], [-0.0028, 0.0012, 0.003], [-0.030, 0.0005, 0.02], [-0.075, -0.006]], { seg: 4, sharp: true });
    K.sweep(fr, lip.map((q) => ({ ...q, w: q.b > -0.012 && q.a > 0.002 ? 0.6 : 0.15 })), m('leather', { texel: 0.0055 }));
    // Saddle stitch either side of the seam.
    let run2 = 0; const pitch = 0.0088;
    for (let i = 0; i < P.length - 1; i++) {
      const l = len(sub(P[i + 1], P[i]));
      while (run2 < l) {
        const t = run2 / l, a = fr[i], p = mix(P[i], P[i + 1], t);
        if (Math.abs(p[0]) < 0.98) for (const s of [0.0072, -0.0078]) {
          const g = frame(add(p, add(mul(a.x, s), mul(a.y, s > 0 ? 0.00045 : 0.0009))), add(a.y, mul(a.x, s > 0 ? 0.16 : 0)), a.T);
          K.box(shift(g, 0, 0, -0.0004), 0.00075, 0.0030, 0.0013, 0.0006, m('thread', { seg: 1, cw: 2, ch: 2, cap: true }));
        }
        run2 += pitch;
      }
      run2 -= l;
    }
    // Deck from the coaming forward to the foot of the windscreen: matt, dark, out of sight.
    K.grid(fr.length, 5, (i, j) => { const f = fr[i], a = at(f, -0.072, -0.0065), b = E(f.o[0] * 1.22, -0.70, FRONT.d0 + FRONT.rake * 0.70); return { p: mix(a, b, j / 4), n: [0, 1, 0.1], w: 0 }; }, m('void', { texel: 0.03 }));
    // Panel floods: hooded lamps tucked under the lip, one to a dial. The one over
    // the signature display has been turned down by somebody who had to read it.
    for (const [s, a, w] of [[-1, 0.150, 0.8], [-1, 0.267, 1], [-1, 0.374, 1], [1, 0.168, 0.16], [1, 0.329, 1.25], [1, 0.418, 0.7]]) {
      const f = shift(wings[s], s * a, -0.0035, 0);
      K.box(f, 0.034, 0.0045, 0.0235, 0.0022, m('housing', { texel: 0.005 }));
      // Lens on the underside, turned in toward the panel.
      const lens = tip(shift(wings[s], s * a, -0.0092, 0.0145), 'x', 1.92);
      K.plate(lens, 0.030, 0.0062, 0, { layer: 'inst', inst: INST.FLOOD, mat: MAT.lens, uvs: true, emit: EMIT.FLOOD, emitW: w, cw: 3, ch: 2 });
    }
    // Under the dash there is a dark shin panel and nothing worth seeing.
    K.quad(E(-1.1, FLOOR_Y, 1.0), E(1.1, FLOOR_Y, 1.0), E(1.05, -0.62, 0.86), E(-1.05, -0.62, 0.86), m('void', { texel: 0.05 }));
  }

  // ==========================================================================
  // Starboard console: switches, chart, map lamp
  // ==========================================================================
  {
    const pf = frame(E(0.730, -0.540, 0.440), [0, 1, 0], [0, 0, -1]);
    K.box(pf, 0.205, 0.180, 0.160, 0.010, m('sage', { texel: 0.007, seg: 4 }));
    const top = shift(pf, 0, 0, 0.160);
    // Chart on a board, propped toward the eye and held by a bulldog clip.
    const b = tip(shift(top, -0.022, 0.106, 0.034, 0.07), 'x', 0.44);
    K.box(shift(b, 0, 0, -0.010), 0.100, 0.090, 0.006, 0.003, m('alu', { texel: 0.006 }));
    K.surface((u, v) => at(b, lerp(-0.093, 0.093, u), lerp(-0.083, 0.076, v), -0.0035 + 0.007 * Math.pow(u, 6) * (1 - v) + 0.0015 * Math.sin(u * 5) * (1 - v)), 13, 7, b.z, m('paper', { texel: 0.0055 }));
    K.grid(13, 9, (i, j) => { const u = i / 12, v = j / 8; return { p: at(b, lerp(-0.090, 0.087, u), lerp(-0.085, 0.072, v), -0.0018 + 0.012 * Math.pow(u, 5) * Math.pow(1 - v, 2) + 0.0010 * Math.sin(u * 7 + v * 2)), n: dirIn(b, -0.12 * Math.pow(u, 4) * (1 - v), 0.10 * Math.pow(u, 5), 1), uv: placeUV('chart', u, v) }; }, { layer: 'inst', inst: INST.CHART, mat: MAT.paper, uvs: true, texel: 0.0045 });
    K.box(shift(b, 0, 0.084, -0.004), 0.032, 0.007, 0.010, 0.003, m('steel', { texel: 0.005 }));
    K.tube(curve([at(b, -0.028, 0.088, 0.006), at(b, -0.020, 0.106, 0.004), at(b, 0, 0.112, 0.003), at(b, 0.020, 0.106, 0.004), at(b, 0.028, 0.088, 0.006)], 4), 0.0018, 6, m('steel', { up: b.z }));
    // A pencil on a string, because there is always one.
    const pc = [at(b, 0.030, -0.042, 0.0050), at(b, 0.074, 0.030, 0.0050)]; K.tube([pc[0], mix(pc[0], pc[1], 0.5), pc[1]], 0.0034, 6, m('yellow', { texel: 0.006 }));
    // Guarded switches along the inboard edge.
    K.box(shift(top, -0.163, 0.050, 0), 0.034, 0.122, 0.006, 0.002, m('panel', { texel: 0.006 }));
    for (let i = 0; i < 4; i++) { const g = shift(top, -0.163, 0.136 - i * 0.052, 0.006); toggle(g, i === 1 ? -1 : 1); guard(g, i === 1 ? 1.35 : 0.24, i === 3 ? 'yellow' : 'red'); }
    placard(shift(top, -0.163, -0.060, 0.006), 'p_jett', 0.012, INST.PLATE_RED);
    // Map lamp: a flexible stalk off the wall, a little spun shade, a warm bulb.
    const foot = E(wallX(-0.27, 0.80) - 0.004, -0.27, 0.80), n = STAR_FRAME.z, ff = frame(foot, n);
    K.lathe(ff, [[0.020, 0], [0.020, 0.005, 0.002], [0.0105, 0.010, 0.003], [0.0085, 0.022, 0.002], [0, 0.022]], 20, m('brass', { texel: 0.005 }));
    const head = E(0.672, -0.190, 0.612), aim = norm(sub(at(b, 0, 0, 0), head));
    const stalk = curve([at(ff, 0, 0, 0.018), at(ff, 0, 0.018, 0.060), at(ff, 0.0, 0.085, 0.090), mad(mad(head, aim, -0.052), [0, 1, 0], 0.012), mad(head, aim, -0.030)], 9);
    K.tube(stalk, (u) => 0.0052 + 0.0006 * Math.sin(u * 190), 10, m('steel', { texel: 0.006 }));
    const hf = frame(head, aim);
    K.lathe(shift(hf, 0, 0, -0.034), [[0, 0], [0.0085, 0.001, 0.003], [0.0100, 0.012, 0.004], [0.0235, 0.034, 0.004], [0.0248, 0.046, 0.0012]], 24, m('sage', { texel: 0.004 }));
    K.lathe(shift(hf, 0, 0, -0.034), [[0.0240, 0.046], [0.0225, 0.034, 0.004], [0.0088, 0.013, 0.003], [0, 0.010]], 24, m('cream', { texel: 0.004 }));
    K.grid(13, 6, (i, j) => { const t = i / 12 * Math.PI * 2, q = lerp(0.12, 1, j / 5) * Math.PI, r = 0.0066; const nn = dirIn(hf, Math.cos(t) * Math.sin(q), Math.sin(t) * Math.sin(q), -Math.cos(q)); return { p: mad(at(hf, 0, 0, -0.006), nn, r), n: nn, uv: [0, 0] }; }, { layer: 'inst', inst: INST.BULB, mat: MAT.lens, uvs: true, emit: EMIT.MAP, cw: 4, ch: 3 });
  }

  // ==========================================================================
  // Openings: cast rings, gaskets, bolts, glass
  // ==========================================================================

  /** Closed ring of an opening, tagged so a skin can be stretched to a rectangle. */
  const ringOf = (o, seg = 8, div = 4) => {
    const pts = [], n = 4, C = [];
    for (let i = 0; i < 4; i++) {
      const p = o.pts[i], a = o.pts[(i + 3) % 4], b = o.pts[(i + 1) % 4];
      const d0 = norm([p[0] - a[0], p[1] - a[1], 0]), d1 = norm([b[0] - p[0], b[1] - p[1], 0]);
      const ang = Math.atan2(d0[0] * d1[1] - d0[1] * d1[0], d0[0] * d1[0] + d0[1] * d1[1]), t = o.r * Math.tan(ang / 2);
      const s = [p[0] - d0[0] * t, p[1] - d0[1] * t], c = [s[0] - d0[1] * o.r, s[1] + d0[0] * o.r];
      const e = [p[0] + d1[0] * t, p[1] + d1[1] * t];
      C.push({ s, c, e, ang, d0, d1, a0: Math.atan2(-d0[0], d0[1]) });
    }
    for (let i = 0; i < n; i++) {
      const q = C[i], r = C[(i + 1) % 4];
      for (let k = 0; k <= seg; k++) { const t = q.a0 + q.ang * k / seg; pts.push({ a: q.c[0] + Math.cos(t) * o.r, b: q.c[1] + Math.sin(t) * o.r, na: Math.cos(t), nb: Math.sin(t), corner: i, t: 0, w: 0 }); }
      for (let k = 1; k < div; k++) { const t = k / div; pts.push({ a: lerp(q.e[0], r.s[0], t), b: lerp(q.e[1], r.s[1], t), na: q.d1[1], nb: -q.d1[0], corner: i, t, w: 0 }); }
    }
    pts.push({ ...pts[0], corner: 3, t: 1 });
    return pts;
  };
  const rings = {};
  for (const o of OPENINGS) {
    const front = o.name === 'front', brow = o.name.startsWith('eye');
    const W = front ? 0.0500 : brow ? 0.036 : 0.0400, H = front ? 0.0230 : 0.0170;
    const ring = rings[o.name] = ringOf(o, front ? 10 : 8, front ? 6 : 4);
    // Casting: chamfered outer foot, flat land for the bolts, a step down to the glass.
    K.trim(o.f, ring, fillet([[W + 0.006, -0.012], [W + 0.0045, 0.006, 0.003], [W - 0.004, H, 0.0042], [0.0135, H, 0.0036], [0.0105, 0.0105, 0.003], [0.0040, 0.0095, 0.002], [0.0036, -0.020]], { seg: 3, guard: 0.004 }), m('frame', { texel: front ? 0.0055 : 0.0065 }));
    // Gasket: a fat rubber bead squeezed out over the pane.
    K.trim(o.f, ring, Array.from({ length: 8 }, (_, i) => { const t = Math.PI * (0.02 + 0.98 * i / 7), c = Math.cos(t), s = Math.sin(t); return { a: 0.0035 + c * 0.0068, b: 0.0035 + s * 0.0052, na: c, nb: s, w: 0 }; }), m('rubber', { texel: 0.008 }));
    // Bolts, evenly spaced by arc length along the land.
    const mid = W * 0.5 + 0.0055, path = ring.map((p) => at(o.f, p.a + p.na * mid, p.b + p.nb * mid, H));
    let total = 0; for (let i = 1; i < path.length; i++) total += len(sub(path[i], path[i - 1]));
    const want = Math.round(total / (front ? 0.086 : brow ? 0.11 : 0.078)), step = total / want; let next = step * 0.5, s = 0;
    for (let i = 1; i < path.length; i++) {
      const l = len(sub(path[i], path[i - 1]));
      while (next <= s + l) {
        const p = mix(path[i - 1], path[i], (next - s) / l), q = into(o.f, p); next += step;
        if (front && q[1] < -0.52) continue;                    // behind the dash
        const f = { ...o.f, o: p }; if (brow) screw(f, 0.0046); else hex(f, front ? 0.0072 : 0.0060);
      }
      s += l;
    }
    // The pane, for reflections only.
    const w = openingWorld(o);
    K.quad(w[0], w[1], w[2], w[3], { layer: 'glass', inst: 1, block: false, uvs: true, cw: 2, ch: 2, nu: 2, nv: 2 });
  }

  // ==========================================================================
  // Skin
  // ==========================================================================

  /** Stretch the area between an opening's ring and a surrounding quad. */
  const skin = (o, outer, mat, off, texel, rows = 4) => {
    const q = outer.map((p) => into(o.f, p)); let a = 0;
    for (let i = 0; i < 4; i++) { const u = q[i], v = q[(i + 1) % 4]; a += u[0] * v[1] - v[0] * u[1]; }
    if (a < 0) q.reverse();
    // Pair the ring's corners with the nearest quad corners.
    let best = 0, bd = 1e9;
    for (let r = 0; r < 4; r++) { let d = 0; for (let i = 0; i < 4; i++) d += Math.hypot(q[(i + r) % 4][0] - o.pts[i][0], q[(i + r) % 4][1] - o.pts[i][1]); if (d < bd) { bd = d; best = r; } }
    const Q = [0, 1, 2, 3].map((i) => q[(i + best) % 4]), ring = rings[o.name];
    K.grid(ring.length, rows, (i, j) => {
      const r = ring[i], c = Q[r.corner], d = Q[(r.corner + 1) % 4], t = j / (rows - 1);
      const ox = lerp(c[0], d[0], r.t), oy = lerp(c[1], d[1], r.t);
      return { p: at(o.f, lerp(r.a + r.na * off, ox, t), lerp(r.b + r.nb * off, oy, t), 0), n: o.f.z };
    }, m(mat, { texel }));
  };
  const side = (s, d, y) => E(s * wallX(y, d), y, d);
  /** A flat sheet of the hull: whichever way round it was typed, it faces the pilot. */
  const wall = (a, b, c, d, o) => { const n = cross(sub(b, a), sub(d, a)), q = sub(EYE, a); if (dot(n, q) >= 0) K.quad(a, b, c, d, o); else K.quad(d, c, b, a, o); };
  // The forward bulkhead stops at the side walls; anything wider is a fin outside the side glass.
  const fb = (s, y) => { const d = FRONT.d0 - FRONT.rake * y; return E(s * (wallX(y, d) + 0.012), y, d); };
  skin(OPENINGS[0], [fb(-1, -0.80), fb(1, -0.80), fb(1, 0.76), fb(-1, 0.76)], 'sage', 0.046, 0.012);
  for (const s of [-1, 1]) {
    skin(OPENINGS[s < 0 ? 1 : 2], [side(s, 1.40, -0.60), side(s, 1.24, 0.74), side(s, TAIL_D - 0.03, 0.74), side(s, TAIL_D - 0.03, -0.60)], 'sage', 0.036, 0.020, 6);
    wall(side(s, 1.42, -0.60), side(s, 1.42, FLOOR_Y - 0.02), side(s, TAIL_D - 0.03, FLOOR_Y - 0.02), side(s, TAIL_D - 0.03, -0.60), m('sage', { texel: 0.05 }));
    const R = (x, d) => E(s * x, roofY(d), d);
    skin(OPENINGS[s < 0 ? 3 : 4], [R(0, 1.12), R(1.06, 1.12), R(0.62, TAIL_D - 0.03), R(0, TAIL_D - 0.03)], 'sage', 0.032, 0.026, 5);
  }
  wall(E(-1.5, -0.795, FRONT.d0 + 0.159), E(1.5, -0.795, FRONT.d0 + 0.159), E(1.5, FLOOR_Y - 0.02, 1.42), E(-1.5, FLOOR_Y - 0.02, 1.42), m('void', { texel: 0.06 }));
  wall(E(-1.5, FLOOR_Y, 1.45), E(1.5, FLOOR_Y, 1.45), E(1.2, FLOOR_Y, TAIL_D - 0.03), E(-1.2, FLOOR_Y, TAIL_D - 0.03), m('deck', { texel: 0.04 }));
  wall(E(-1.0, FLOOR_Y, TAIL_D), E(1.0, FLOOR_Y, TAIL_D), E(1.0, 0.75, TAIL_D), E(-1.0, 0.75, TAIL_D), m('sage', { texel: 0.04 }));
  // The seat back and headrest: they shade the tail and catch the monitor's light.
  K.box(frame(E(0, -0.10, -0.34), [0, 0.12, -1]), 0.24, 0.34, 0.09, 0.03, m('leather', { texel: 0.03 }));
  K.box(frame(E(0, 0.24, -0.33), [0, 0.0, -1]), 0.13, 0.08, 0.08, 0.03, m('leather', { texel: 0.03 }));
  K.box(frame(E(0, -0.62, 0.02), [0, 1, 0.1]), 0.25, 0.26, 0.10, 0.03, m('webbing', { texel: 0.04 }));

  // Quilted lagging. Diamonds stitched every 58 mm, pillowed between the lines.
  const quilt = (P, N, w, h, o = {}) => {
    const c = o.cell || 0.058, nu = Math.max(8, Math.round(w / c * 7)), nv = Math.max(8, Math.round(h / c * 7)), T = o.puff || 0.011;
    K.surface((u, v) => {
      const a = (u * w + v * h) / c, b = (u * w - v * h) / c, s = Math.abs(Math.sin(a * Math.PI / 1.414)) * Math.abs(Math.sin(b * Math.PI / 1.414));
      const e = Math.min(u * w, (1 - u) * w, v * h, (1 - v) * h), rim = clamp(e / 0.016, 0, 1);
      return mad(P(u, v), N(u, v), 0.004 + (T * Math.pow(s, 0.42) + 0.004) * Math.sqrt(rim * (2 - rim)));
    }, nu, nv, N(0.5, 0.5), m(o.mat || 'quilt', { texel: o.texel || 0.0075 }));
  };
  for (const s of [-1, 1]) {
    const n = s < 0 ? PORT_FRAME.z : STAR_FRAME.z;
    // Below the side window, from the pillar back past the console.
    quilt((u, v) => side(s, lerp(1.115, 0.34, u), lerp(-0.52, -0.268, v)), () => n, 0.80, 0.26);
    quilt((u, v) => side(s, lerp(1.060, 0.34, u), lerp(0.462, 0.560, v)), () => n, 0.75, 0.10, { cell: 0.05 });
    // Cove along the roof seam: a padded longeron.
    const nn = norm([-s * 0.75, -0.66, -0.12]);
    quilt((u, v) => { const d = lerp(1.055, 0.10, u), y = lerp(0.548, roofY(d) + 0.004, v); return E(s * (wallX(0.548, d) + 0.004 - 0.105 * v), y, d); }, () => nn, 0.96, 0.145, { cell: 0.05, puff: 0.013 });
    // Batten and screws where the lagging meets the frame.
    const bat = (a, b, k) => { const c = mix(a, b, 0.5), f = frame(c, n, sub(b, a)), h = len(sub(b, a)) / 2; K.box(shift(f, 0, 0, 0.001), 0.0085, h, 0.0062, 0.0022, m('alu', { texel: 0.007 })); for (let i = 0; i < k; i++) screw(shift(f, 0, lerp(-h + 0.02, h - 0.02, i / (k - 1)), 0.0072), 0.0034); };
    bat(side(s, 1.095, -0.262), side(s, 0.40, -0.248), 9);
    bat(side(s, 1.085, 0.456), side(s, 0.40, 0.452), 9);
    // Aft of the seat line: two hull frames, a stringer, and a big worn pad between them.
    const hoop = (d) => { const a = side(s, d, -0.98), b = side(s, d, 0.62), f = frame(mix(a, b, 0.5), n, sub(b, a)), h = len(sub(b, a)) / 2; K.box(shift(f, 0, 0, 0.010), 0.024, h, 0.026, 0.005, m('frame', { texel: 0.016 })); K.box(shift(f, 0, 0, 0.003), 0.046, h, 0.0035, 0.001, m('sage', { texel: 0.018, seg: 1 })); for (let i = 0; i < 20; i++) for (const e of [-1, 1]) screw(shift(f, e * 0.036, lerp(-h + 0.03, h - 0.03, i / 19), 0.0066), 0.0036); };
    hoop(0.255); hoop(-0.235);
    quilt((u, v) => side(s, lerp(0.195, -0.175, u), lerp(-0.42, 0.50, v)), () => n, 0.37, 0.92, { cell: 0.072, puff: 0.014, texel: 0.011 });
    bat(side(s, 0.195, 0.505), side(s, -0.175, 0.505), 5); bat(side(s, 0.195, -0.425), side(s, -0.175, -0.425), 5);
    // Grab handle on the pillar, paint worn through where forty years of hands went.
    handle(side(s, 1.090, -0.090), side(s, 1.050, 0.215), n, 0.040, 0.0085, s < 0 ? 'yellow' : 'yellow', { foot: 'frame', wear: 1 });
    placard({ ...frame(side(s, 1.010, -0.2290), n), }, s < 0 ? 's_frame' : 's_frame8', 0.018, INST.STENCIL_SAGE, { t: 0.0004, mat: 'sage' });
  }
  // Roof pads between the eyebrow windows and the centre line.
  quilt((u, v) => E(lerp(-0.30, 0.30, u), roofY(lerp(0.985, 0.42, v)), lerp(0.985, 0.42, v)), () => [0, -1, 0.05], 0.60, 0.56, { mat: 'leather', texel: 0.012, cell: 0.075 });
  for (const s of [-1, 1]) {
    // Roof rib just behind the windscreen header, with lightening holes' worth of rivets.
    const y = roofY(1.02);
    K.box(frame(E(s * 0.47, y, 1.028), [0, -1, 0], [0, 0, -1]), 0.44, 0.016, 0.020, 0.0035, m('frame', { texel: 0.008 }));
    for (let i = 0; i < 9; i++) screw(frame(E(s * (0.08 + i * 0.095), y - 0.020, 1.028), [0, -1, 0]), 0.0036);
  }

  // --- overhead ---------------------------------------------------------------
  {
    // A switch fascia hung off the header, faced down at the pilot. On its own
    // hinge, so a bad enough day can leave it hanging by its loom.
    const f = frame(E(0, 0.583, 0.905), norm([0, -0.40, 0.92]));
    K.using({ part: PART.PANEL }, () => {
      K.box(shift(f, 0, 0, -0.050), 0.262, 0.0395, 0.050, 0.004, m('housing', { texel: 0.007, base: true }));
      K.box(f, 0.250, 0.0325, 0.0028, 0.0010, m('crinkle', { texel: 0.006 }));
      for (const x of [-0.241, -0.08, 0.08, 0.241]) for (const y of [-0.0255, 0.0255]) screw(shift(f, x, y, 0.0028), 0.0030);
      const g = (x, y = 0) => shift(f, x, y, 0.0028);
      ['p_over1', 'p_over2', 'p_over3', 'p_over4', 'p_over5', 'p_over6'].forEach((k, i) => { const x = -0.205 + i * 0.044; toggle(g(x, 0.004), [1, 1, -1, 1, -1, -1][i]); placard(g(x, -0.0190), k, 0.0072, INST.PLATE_BLACK, { t: 0.0006 }); if (i === 5) guard(g(x, 0.002), 0.25); });
      for (let i = 0; i < 4; i++) K.lathe(g(0.074 + i * 0.026, 0.003), [[0.0082, 0], [0.0082, 0.003, 0.001], [0.0056, 0.0034, 0.0006], [0.0056, i === 2 ? 0.014 : 0.0085, 0.001], [0, i === 2 ? 0.0142 : 0.0087]], 14, m(i === 2 ? 'cream' : 'bakelite', { cw: 7, ch: 4 }));
      jewel(g(0.190, 0.006), 'nav', 0.0058); jewel(g(0.216, 0.006), 'pump', 0.0058);
    });
    placard(frame(E(0.545, 0.6015, 1.0615), FRONT_FRAME.z), 'p_name', 0.018, INST.PLATE_ALU, { screws: true });
  }
  {
    // The emergency lamp: a caged bulkhead fitting, port of centre on the header.
    const f = frame(E(-0.455, 0.590, 0.985), norm([0.10, -0.62, 0.78])); const r = 0.031;
    K.box(shift(f, 0, 0, -0.050), 0.046, 0.046, 0.052, 0.006, m('frame', { texel: 0.007 }));
    K.lathe(shift(f, 0, 0, 0.002), [[0.0415, 0], [0.0415, 0.009, 0.003], [r + 0.0012, 0.010, 0.0015], [r + 0.001, 0.003]], 28, m('alu', { texel: 0.005 }));
    K.grid(21, 7, (i, j) => { const t = i / 20 * Math.PI * 2, q = j / 6 * Math.PI / 2; const c = Math.cos(q), z = Math.sin(q); return { p: at(f, Math.cos(t) * c * r, Math.sin(t) * c * r, 0.006 + z * 0.034), n: dirIn(f, Math.cos(t) * c, Math.sin(t) * c, z), uv: [t / 6.283, q] }; }, { layer: 'inst', inst: INST.ALARM, mat: MAT.lens, uvs: true, emit: EMIT.ALARM, texel: 0.010 });
    for (let k = 0; k < 4; k++) { const t = k / 4 * Math.PI, c = Math.cos(t), s = Math.sin(t); K.tube(Array.from({ length: 11 }, (_, i) => { const q = i / 10 * Math.PI; return at(f, Math.cos(q) * 0.037 * c, Math.cos(q) * 0.037 * s, 0.010 + Math.sin(q) * 0.037); }), 0.0017, 6, m('steel', { texel: 0.009 })); }
    K.tube(circle(0.0338, 24).map((q) => at(f, q.a, q.b, 0.0255)), 0.0017, 6, m('steel', { texel: 0.012 }));
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(f, a * 0.038, b * 0.038, 0.002), 0.0036);
    // Its opposite number: a loudspeaker behind a punched disc.
    const g = frame(E(0.455, 0.590, 0.985), norm([-0.10, -0.62, 0.78]));
    K.box(shift(g, 0, 0, -0.050), 0.048, 0.048, 0.052, 0.006, m('frame', { texel: 0.007 }));
    K.lathe(shift(g, 0, 0, 0.002), [[0.044, 0], [0.044, 0.007, 0.0025], [0.037, 0.008, 0.002], [0.036, 0.004]], 32, m('alu', { texel: 0.005 }));
    K.lathe(g, [[0.037, 0.004], [0, 0.0045]], 24, m('void', { texel: 0.008 }));
    for (let k = 1; k < 6; k++) K.lathe(shift(g, 0, 0, 0.0045), [[k * 0.0068 + 0.0016, 0], [k * 0.0068 + 0.0012, 0.0022, 0.0006], [k * 0.0068 - 0.0016, 0.0022, 0.0006], [k * 0.0068 - 0.0020, 0]], 24, m('housing', { cw: 13, ch: 2, fseg: 1 }));
    for (const t of [0, 1.05, 2.09]) K.box(shift(g, 0, 0, 0.0050, t), 0.0365, 0.0016, 0.0024, 0.0006, m('housing', { seg: 1, texel: 0.012 }));
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(g, a * 0.040, b * 0.040, 0.002), 0.0036);
  }
  {
    // Dome lamp over the pilot's shoulder, on the map lamp's circuit. Never seen;
    // it is why the yoke is not a silhouette on the darkest nights.
    const f = frame(E(0.27, roofY(0.10) - 0.004, 0.10), norm([-0.12, -1, -0.32]), [0, 0, -1]);
    K.box(shift(f, 0, 0, -0.012), 0.036, 0.026, 0.020, 0.004, m('housing', { texel: 0.008 }));
    K.plate(shift(f, 0, 0, 0.0085), 0.027, 0.018, 0, { layer: 'inst', inst: INST.BULB, mat: MAT.lens, uvs: true, emit: EMIT.MAP, emitW: 1.0, cw: 2, ch: 2 });
  }
  {
    // Whisky compass, hung from the header on a stem.
    const c = E(0, 0.5075, 1.035), f = frame(c, [0, 0, 1]);
    K.tube([at(f, 0, 0.115, -0.01), at(f, 0, 0.060, -0.004), at(f, 0, 0.028, 0)], 0.0048, 10, m('steel', { up: [0, 0, 1] }));
    K.lathe(alongY(shift(f, 0, 0.0170, 0)), [[0.0300, 0], [0.0318, 0.002, 0.0012], [0.0318, 0.008, 0.003], [0.0100, 0.0135, 0.004], [0, 0.0135]], 28, m('crinkle', { texel: 0.005 }));
    K.lathe(alongY(shift(f, 0, -0.0275, 0)), [[0, 0], [0.0290, 0.0, 0.004], [0.0318, 0.006, 0.0014], [0.0318, 0.0110, 0.001], [0.0296, 0.0115]], 28, m('crinkle', { texel: 0.005 }));
    K.grid(25, 2, (i, j) => { const t = lerp(-1.75, 1.75, i / 24); return { p: at(f, Math.sin(t) * 0.0285, lerp(-0.0165, 0.0175, j), Math.cos(t) * 0.0285), n: dirIn(f, Math.sin(t), 0, Math.cos(t)), uv: [t, j] }; }, { layer: 'inst', inst: INST.COMPASS, mat: MAT.dial, uvs: true, texel: 0.006 });
    K.grid(25, 2, (i, j) => { const t = lerp(-1.75, 1.75, i / 24); return { p: at(f, Math.sin(t) * 0.0302, lerp(-0.0165, 0.0175, j), Math.cos(t) * 0.0302), n: dirIn(f, Math.sin(t), 0, Math.cos(t)), uv: [t / 1.75, j * 2 - 1] }; }, { layer: 'glass', block: false, uvs: true, cw: 4, ch: 2 });
  }

  // --- cable and pipe ----------------------------------------------------------
  for (const s of [-1, 1]) {
    // A loom out of the roof, along the header, down inside the pillar, under the dash.
    const n = s < 0 ? PORT_FRAME.z : STAR_FRAME.z, W = (y, d, k) => add(side(s, d, y), mul(n, k));
    const fr = (x, y, k) => mad(E(s * x, y, FRONT.d0 - FRONT.rake * y), FRONT_FRAME.z, k);
    const mats = s < 0 ? ['cable', 'wireRed', 'cable'] : ['cable', 'cable', 'wireOchre'];
    // Outboard of the forward ring there is a corner where three planes meet: that is where it runs.
    mats.forEach((mat, i) => {
      const o = i * 0.0115;
      run([E(s * 0.10, 0.640, 0.98), E(s * 0.36, 0.6335 - o * 0.2, 1.000 + o), E(s * 0.66, 0.628 - o * 0.4, 1.000 + o), W(0.575 - o, 1.030 + o * 0.4, 0.020), W(0.40, 1.066 + o * 0.5, 0.010), W(0.12, 1.108 + o * 0.6, 0.010), W(-0.14, 1.146 + o * 0.6, 0.010), W(-0.40, 1.185 + o * 0.6, 0.010), W(-0.60, 1.20 + o * 0.6, 0.010)],
        [0.0052, 0.0036, 0.0044][i], mat, n, i ? 0 : 0.155, 7, 8);
    });
    // Rigid conduit along the sill with a junction box, port side heavier.
    const y0 = -0.300, dA = 1.13, dB = 0.36;
    run([W(y0 - 0.20, dA + 0.02, 0.030), W(y0 - 0.06, dA, 0.030), W(y0 - 0.006, dA - 0.05, 0.030), W(y0, dA - 0.16, 0.030), W(y0, 0.70, 0.030), W(y0, dB, 0.030)], s < 0 ? 0.0110 : 0.0085, s < 0 ? 'steel' : 'frame', n, 0.17, 7, 12);
    if (s < 0) {
      const g = frame(W(-0.372, 0.93, 0.012), n); K.box(g, 0.050, 0.036, 0.034, 0.005, m('housing', { texel: 0.006 }));
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(g, a * 0.041, b * 0.027, 0.034), 0.0036);
      placard(shift(g, 0, 0, 0.034), 'p_over3', 0.012, INST.PLATE_YELLOW, { t: 0.0008 });
    }
  }
  // A photograph tucked into the port gasket.
  {
    const g = shift(frame(add(side(-1, 1.075, -0.128), mul(PORT_FRAME.z, 0.0195)), PORT_FRAME.z), 0, 0, 0, -0.09);
    placard(g, 'photo', 0.074, INST.PHOTO, { t: 0.0004, mat: 'paper' });
  }

  K.pack(ATLAS_W);
  return K;
}

/** Everything the runtime needs, as arrays. */
export function assemble(K = buildModel()) {
  return { kit: K, atlas: K.atlas, surf: K.build('surf'), inst: K.build('inst'), glass: K.build('glass') };
}
