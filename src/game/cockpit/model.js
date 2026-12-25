// The cockpit, as geometry.
//
// An armoured cell. Blue-black steel, wet, scratched; one eight-sided window in
// a frame of heavy mitred beams; three displays standing on a desk with the
// weather visible above them and between them; two orange handles to hang on to.
// The daylight is cold and there are a dozen small warm lamps, and that is the
// whole lighting plan: tools/bake_cockpit.mjs works out the rest.
//
// Most things are placed by where they are in the picture (see layout.js), so
// the numbers with three digits and no decimal point are pixels of it.
//
// Runs in node and in the browser and must build exactly the same thing in both:
// no Math.random, no DOM, no three.js.

import {
  Kit, add, sub, mul, mad, dot, cross, len, norm, mix, lerp, clamp, rad, hash,
  frame, at, dirIn, shift, tip, alongX, alongY, fillet, section, cutRect, offset, curve,
} from './kit.js';
import { MAT } from './materials.js';
import { EYE, E, P, FRONT_FRAME, OPENINGS, EDGE, BEAM, HULL, TAIL_D, HULL_LIGHTS, DISPLAYS, PICTURE, FRAME, wall, pictureU, pictureV } from './layout.js';
import { placeUV, aspect } from './placards.js';

/** Emitter groups, in lightmap channel order. */
export const EMIT = { SCREENS: 0, SCREEN_R: 1, ALARM: 2, HOOD_L: 3, HOOD_C: 4, HOOD_R: 5, LAMPS_P: 6, LAMPS_S: 7 };
export const EMITTERS = 8;
/** Instrument-layer surfaces, by shader branch. */
export const INST = {
  SCREEN: 1,           // + index into DISPLAYS
  GLOW: 8,             // + emitter group
  PLATE_BLACK: 20, STENCIL_NAVY: 21, STENCIL_GREEN: 22, PLATE_ALU: 23,
};
/** Rigid moving parts. Index 0 is the ship. */
export const PART = { SHIP: 0, LEVER: 1, TOGGLE_LAMPS: 2, TOGGLE_SCAN: 3, TOGGLE_BOOST: 4, LOOSE: 5 };

export const ATLAS_W = 1024;

/** The picture is symmetrical but for what stands on the desk. */
const mir = (s, px) => (s < 0 ? px : PICTURE.w - px);
/** Where the sight line through a pixel meets a frame's xy plane, in that frame. */
function hit(f, px, py) {
  const d = [pictureU(px), pictureV(py), -1], t = dot(sub(f.o, EYE), f.z) / dot(d, f.z), q = sub(mad(EYE, d, t), f.o);
  return [dot(q, f.x), dot(q, f.y)];
}
const onPix = (f, px, py, z = 0) => { const [a, b] = hit(shift(f, 0, 0, z), px, py); return shift(f, a, b, z); };

/** Three switches down the starboard leg: which way they face, and where. */
const TOGGLES = frame(P(1536, 818, 1.0), [-0.24, 0.62, 0.75]);
const TOGGLE_AT = [[1481, 797, 1.045], [1533, 815, 1.015], [1587, 834, 0.985]];

/** Where the moving parts turn. Read by cockpit.js. */
export const PIVOT = {
  lever: { o: P(181, 908, 0.655), axis: [1, 0, 0], throw: 0.36 },
  // They lean across the pilot's view, so which way a switch is thrown can be seen from the seat.
  toggles: TOGGLE_AT.map(([x, y, d]) => ({ o: P(x, y, d), axis: norm([-0.42, 0.30, 0.86]), throw: 0.36 })),
  loose: { o: P(1556, 602, 1.07), axis: [0, 0, 1] },
};

export function buildModel() {
  const K = new Kit(); K.lamps = [];
  const m = (name, o = {}) => ({ mat: MAT[name], ...o });

  // --- small parts ----------------------------------------------------------

  const tiny = { texel: 0.004 };
  const screw = (f, r = 0.0034, mat = 'gunmetal') => {
    K.lathe(f, [[r, -0.001], [r, r * 0.45, r * 0.3], [0, r * 0.72]], 8, m(mat, { cw: 3, ch: 2, fseg: 1 }));
    K.plate(shift(f, 0, 0, r * 0.74, hash(f.o[0] * 91 + f.o[1] * 37) * 3.1), r * 0.82, r * 0.16, 0, m('void', { cw: 2, ch: 2 }));
  };
  const rivet = (f, r = 0.0030, mat = 'navy') => K.lathe(f, [[r, 0], [r * 0.8, r * 0.42, r * 0.5], [0, r * 0.6]], 7, m(mat, { cw: 3, ch: 2, fseg: 1, wear: 0.8 }));
  /** Socket-head cap screw on a washer: the thing this ship is held together by. */
  const sock = (f, r = 0.012, o = {}) => {
    const h = r * (o.h || 0.85), wr = r * 1.42;
    if (o.washer !== false) K.lathe(f, [[wr, -0.002], [wr, r * 0.20, r * 0.08], [r * 0.9, r * 0.21]], 24, m(o.wmat || 'gunmetal', { cw: 8, ch: 3, fseg: 1 }));
    K.lathe(f, [[r, 0], [r, h, r * 0.16], [r * 0.60, h, r * 0.05], [r * 0.56, h - r * 0.55]], 24, m('gunmetal', { texel: 0.004, fseg: 2, guard: r * 0.1 }));
    const s = shift(f, 0, 0, 0, hash(f.o[0] * 53 + f.o[1] * 71 + f.o[2]) * 3);
    K.lathe(s, [[r * 0.60, h * 0.97], [r * 0.54, h - r * 0.10], [r * 0.52, h - r * 0.62], [0, h - r * 0.66]], 6, m('void', { flat: true, fseg: 1, cw: 5, ch: 3 }));
  };
  const placard = (f, key, h, inst = INST.PLATE_BLACK, o = {}) => {
    const hy = h / 2, hx = hy * aspect(key) * (o.stretch || 1), t = o.t ?? 0.0012;
    if (t > 0.0005) K.box(f, hx + 0.0008, hy + 0.0008, t, 0.0005, m(o.edge || 'alu', { cap: false, seg: 1, texel: 0.006 }));
    const c = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]].map(([a, b]) => at(f, a, b, t + 0.0002));
    K.grid(2, 2, (i, j) => ({ p: j ? c[i ? 2 : 3] : c[i ? 1 : 0], n: f.z, uv: placeUV(key, i, j) }), { mat: MAT[o.mat || 'placard'], inst, layer: 'inst', uvs: true, texel: 0.008 });
    if (o.screws) for (const s of [-1, 1]) screw(shift(f, s * (hx - 0.004), 0, t), 0.0019);
  };
  /** Anything that shines, of emitter group g. uv runs along it and round it. */
  const glow = (g, w = 1) => ({ layer: 'inst', inst: INST.GLOW + g, mat: MAT.lens, emit: g, emitW: w, uvs: true, texel: 0.006 });
  /** A tubular strip lamp between two points. */
  const strip = (a, b, r, g, up, w = 1) => {
    K.lamps.push({ a, b, r, g });
    const T = norm(sub(b, a)), f = frame(a, up, T), L = len(sub(b, a)), n = 9;
    K.grid(2, n, (i, j) => { const t = j / (n - 1) * Math.PI, c = Math.cos(t), s = Math.sin(t); return { p: mad(at(f, 0, 0), add(mul(f.x, c * r), add(mul(f.z, s * r), mul(f.y, i * L))), 1), n: add(mul(f.x, c), mul(f.z, s)), uv: [i, j / (n - 1)] }; }, { ...glow(g, w), ch: 4 });
    for (const [p, s] of [[a, -1], [b, 1]]) K.lathe(frame(mad(p, T, -s * 0.001), mul(T, s)), [[r * 1.5, -0.003], [r * 1.5, 0.004, 0.001], [0, 0.004]], 10, m('gunmetal', { cw: 4, ch: 3, fseg: 1 }));
  };
  /** A lamp let into a surface: bezel and flat lens. */
  const inset = (f, hx, hy, g, w = 1) => {
    K.lamps.push({ a: at(f, -hx, 0, 0.003), b: at(f, hx, 0, 0.003), r: hy, g });
    K.mitre(f, cutRect(hx + 0.0055, hy + 0.0055, 0.003), section([[0, -0.001], [0, 0.0045, 0.0015], [-0.0045, 0.0045, 0.001], [-0.0058, 0.0012]]), m('gunmetal', { ...tiny }));
    K.grid(2, 2, (i, j) => ({ p: at(f, i ? hx : -hx, j ? hy : -hy, 0.0016), n: f.z, uv: [i, j] }), glow(g, w));
  };
  const clip = (p, T, N, r, mat = 'gunmetal') => {     // P-clip: a strap over a cable, screwed down beside it
    const f = frame(mad(p, N, -r), T, N), n = 9, w = 0.0055;
    K.surface((u, v) => { const t = Math.PI * u; return at(f, Math.cos(t) * (r + 0.0012), r + Math.sin(t) * (r + 0.0012), lerp(-w, w, v)); }, n, 2, N, m(mat, { cw: 5, ch: 2 }));
    const g = frame(at(f, r + 0.0075, 0, 0), N, T);
    K.box(g, 0.0068, w, 0.0016, 0.0005, m(mat, { ...tiny, seg: 1 })); screw(shift(g, 0, 0, 0.0016), 0.0028);
  };
  /** A cable lying on a surface with clips along it. */
  const run = (pts, r, mat, N, every = 0.13, per = 6) => {
    const path = curve(pts, per); K.tube(path, r, 8, m(mat, { up: N, texel: 0.012 }));
    if (!every) return;
    let acc = every * 0.6;
    for (let i = 1; i < path.length; i++) { const d = sub(path[i], path[i - 1]); acc += len(d); if (acc > every) { acc = 0; const T = norm(d); clip(path[i], T, norm(sub(N, mul(T, dot(N, T)))), r); } }
  };

  // ==========================================================================
  // The window frame: a beam per edge, stepped down to the glass
  // ==========================================================================

  const F = FRONT_FRAME, CAN = OPENINGS[0].pts;
  /**
   * Widths outward from the glass, one set per kind of beam: rubber lip, end of
   * the trough beside it, the flat band, the rail's far side, the foot of the
   * beam, the top of its chamfer.
   */
  const cut = (lip, trough, band, rail, foot, cham, i) => ({ lip, trough, band, rail, foot, cham, face: BEAM[i] });
  const low = cut(0.007, 0.012, 0.038, 0.006, 0.050, 0.078, 0), sid = cut(0.005, 0.009, 0.021, 0.006, 0.034, 0.041, 1), high = cut(0.009, 0.034, 0.080, 0.011, 0.102, 0.136, 2), top = cut(0.004, 0.019, 0.023, 0.004, 0.031, 0.037, 3);
  const W = [low, sid, high, top, high, sid, low, low], beams = { only: [0, 1, 2, 3, 4, 5, 6] };
  const each = (fn, o) => W.map((w) => section(fn(w), o));
  K.using({ texel: 0.0085 }, () => {
    K.mitre(F, FRAME, each((w) => [[w.face, -0.030], [w.face, 0.034, 0.005], [w.cham, 0.032, 0.005], [w.foot, 0.015, 0.003], [w.foot - 0.0005, 0.002]]), m('navy', { ...beams, jointWear: 0.9 }));
    K.mitre(F, FRAME, each((w) => [[w.foot - 0.0005, 0.002], [w.band + w.rail + 0.0005, 0.002]]), m('navyDeep', beams));
    K.mitre(F, FRAME, each((w) => [[w.band + w.rail + 0.0005, 0.002], [w.band + w.rail, 0.019, 0.0022], [w.band, 0.019, 0.0022], [w.band - 0.001, 0.011]]), m('navy', { ...beams, wear: 1.1, texel: 0.007 }));
    K.mitre(F, FRAME, each((w) => [[w.band - 0.001, 0.011], [w.trough, 0.011, 0.002], [w.trough - 0.001, 0.000]]), m('navy', beams));
    K.mitre(F, FRAME, each((w) => [[w.trough - 0.001, 0.000], [w.lip + 0.001, 0.000]]), m('navyDeep', beams));
    K.mitre(F, FRAME, each((w) => [[w.lip + 0.001, 0.000], [w.lip, 0.010, 0.0022], [0, 0.010, 0.0022], [0, -0.012]]), m('black', { ...beams, wear: 1.1, texel: 0.006 }));
    // The sill runs across between the two legs, a little below their faces.
    const only = { only: [EDGE.SILL], jointWear: 0 };
    K.mitre(F, CAN, section([[0.32, -0.004], [0.086, -0.004]]), m('navyDeep', { ...only, texel: 0.014 }));
    K.mitre(F, CAN, section([[0.086, -0.004], [0.085, 0.009, 0.0025], [0.031, 0.009, 0.0025], [0.030, -0.003]]), m('navy', only));
    K.mitre(F, CAN, section([[0.030, -0.003], [0.006, -0.003]]), m('navyDeep', only));
    K.mitre(F, CAN, section([[0.006, -0.003], [0.005, 0.0085, 0.002], [0, 0.0085, 0.002], [0, -0.012]]), m('black', only));
  });
  /** A frame on edge i of the canopy: t of the way along, a out from the glass, b proud of it. */
  const on = (i, t, a, b = 0) => {
    const p = CAN[i], q = CAN[(i + 1) % 8], l = Math.hypot(q[0] - p[0], q[1] - p[1]), x = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    return { o: at(F, lerp(p[0], q[0], t) + x[1] * a, lerp(p[1], q[1], t) - x[0] * a, b), x: dirIn(F, x[0], x[1]), y: dirIn(F, x[1], -x[0]), z: mul(F.z, 1) };
  };
  // `on` has y outward, so its x runs the other way round to stay right-handed.
  const onR = (...a) => { const f = on(...a); return { o: f.o, x: mul(f.x, -1), y: f.y, z: f.z }; };

  for (const s of [-1, 1]) {
    const lowE = s < 0 ? EDGE.LOW_P : EDGE.LOW_S, sideE = s < 0 ? EDGE.SIDE_P : EDGE.SIDE_S, highE = s < 0 ? EDGE.HIGH_P : EDGE.HIGH_S;
    // Bolts, where the drawing has them. Two sizes.
    for (const [x, y, r] of [[22, 167, 0.0150], [170, 22, 0.0130], [17, 612, 0.0140], [112, 768, 0.0125]]) sock(onPix(F, mir(s, x), y, 0.033), r);
    for (const [x, y] of [[92, 634], [52, 574]]) { const f = onPix(F, mir(s, x), y, 0.0245), t = s < 0 ? 1 : -1; void t; sock(f, 0.0085, { h: 1.1 }); }
    // The upright: a plate let into the beam with a small bolt at each end.
    {
      const f = onR(sideE, 0.5, 0.0815, 0.0345), hl = 0.128;
      K.slab(shift(f, 0, 0, 0.0035), cutRect(hl, 0.0335, 0.006), 0.004, 0.0014, m('navy', { texel: 0.007 }));
      for (const q of [-1, 1]) sock(shift(f, q * (hl - 0.020), -0.012, 0.0035), 0.0068, { h: 0.9 });
    }
    // Clamps bridging the trough, rail to lip, on the long diagonal.
    for (const t of [0.45]) {
      const a = onR(highE, s < 0 ? t : 1 - t, 0, 0.0), g = shift(a, 0, 0.045, 0.0215);
      K.slab(g, cutRect(0.0085, 0.042, 0.003), 0.017, 0.0020, m('navy', { ...tiny, wear: 1.0 }));
      K.box(shift(a, 0, 0.006, 0.004), 0.0105, 0.0085, 0.0225, 0.003, m('gunmetal', tiny));
    }
    // Corner castings where the top beam lands on the diagonals.
    {
      const x = pictureU(266) * 0.985 * -s, c = shift(F, x, CAN[3][1] + 0.0335, 0.047);
      K.slab(c, [[0.040, -0.0355], [0.054, -0.020], [0.054, 0.060], [-0.054, 0.060], [-0.054, -0.020], [-0.040, -0.0355]].map(([a, b]) => [a * 0.92, b]), 0.045, 0.006, m('navy', { texel: 0.006, wear: 1.2 }));
      for (const q of [-1, 1]) sock(shift(c, q * 0.030, 0.004, 0), 0.0075);
      const k = onPix(F, mir(s, 212), 26, 0.022); K.slab(k, cutRect(0.030, 0.021, 0.008), 0.022, 0.003, m('navy', { texel: 0.006 }));
      const j = shift(k, 0.004 * s, 0, 0.0005); K.lathe(j, [[0.0062, 0], [0.0060, 0.0040, 0.001], [0.0042, 0.0042, 0.0006], [0.0040, 0.002]], 14, m('gunmetal', { cw: 5, ch: 3 }));
      K.grid(11, 3, (i, q) => { const t = i / 10 * Math.PI * 2, e = q / 2 * 1.2, c0 = Math.cos(e) * 0.0040, z = 0.0015 + Math.sin(e) * 0.0030; return { p: at(j, Math.cos(t) * c0, Math.sin(t) * c0, z), n: dirIn(j, Math.cos(t) * Math.cos(e), Math.sin(t) * Math.cos(e), Math.sin(e) + 0.3), uv: [0.5, 0.5] }; }, { ...glow(s < 0 ? EMIT.LAMPS_P : EMIT.LAMPS_S, 0.5), cw: 4, ch: 2 });
    }
    // Lamps in the trough of the top beam, and bolts between them.
    { const e = onPix(F, mir(s, 327), 31, 0.0065); inset(tip(e, 'x', rad(26)), 0.0140, 0.0045, s < 0 ? EMIT.LAMPS_P : EMIT.LAMPS_S, 1.6); }
    for (const t of [0.24, 0.40]) screw(onR(EDGE.TOP, s > 0 ? t - 0.08 : 1.08 - t, 0.0255, 0.019), 0.0038);
    // Fasteners down the flat band of the diagonals.
    for (let i = 0; i < 5; i++) { const t = 0.12 + i * 0.19; screw(onR(highE, s < 0 ? t : 1 - t, 0.057, 0.011), 0.0034); }
    for (let i = 0; i < 3; i++) { const t = 0.22 + i * 0.28; screw(onR(lowE, s < 0 ? t : 1 - t, 0.026, 0.011), 0.0036); }

    // ------------------------------------------------------------------------
    // Grab handle, and the bump sleeve behind it
    // ------------------------------------------------------------------------
    const h = (x, y, d) => P(mir(s, x), y, d);
    K.tube(curve([h(116, 354, 1.030), h(103, 337, 0.990), h(88, 334, 0.958), h(82, 356, 0.945), h(82, 400, 0.942), h(82, 486, 0.942), h(82, 530, 0.945), h(88, 552, 0.958), h(103, 549, 0.990), h(116, 532, 1.030)], 6), 0.0136, 20, m('orange', { ends: true, texel: 0.006, up: [0, 0, 1] }));
    for (const y of [398, 484]) { const f = frame(h(56, y, 0.990), [0, 0, 1]); K.box(shift(f, 0, 0, -0.034), 0.0105, 0.0090, 0.040, 0.003, m('black', { ...tiny, wear: 1.2 })); screw(shift(f, 0, 0, 0.006), 0.0036); }
    {
      const a = h(102, 507, 0.990), b = h(102, 382, 0.990), L = b[1] - a[1], f = alongY({ o: a, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
      const pr = [[0.0078, 0], [0.0112, 0.0015, 0.001]]; const n = 9;
      for (let i = 0; i < n; i++) { const y0 = 0.004 + (L - 0.008) * i / n, y1 = 0.004 + (L - 0.008) * (i + 1) / n; pr.push([0.0110, y0], [0.0110, y1 - 0.0052], [0.0132, y1 - 0.0044, 0.0008], [0.0132, y1 - 0.0010, 0.0008], [0.0110, y1 - 0.0004]); }
      pr.push([0.0112, L - 0.0015, 0.001], [0, L]);
      K.lathe(f, pr, 20, m('rubber', { texel: 0.005, fseg: 1, guard: 0.001 }));
      for (const y of [0.022, L - 0.022]) K.box(shift({ o: a, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, s * 0.020, y, -0.012), 0.016, 0.007, 0.016, 0.002, m('gunmetal', tiny));
    }
  }

  // The alarm: a long dark lens under the lip of the top beam, off centre. It
  // looks like nothing until it is lit.
  {
    const a = onPix(F, 415, 42, 0.012), L = pictureU(720) - pictureU(415), hx = L * 0.985 / 2, f = shift(a, hx, 0, 0);
    K.slab(shift(f, 0, 0.0055, 0.0045), cutRect(hx + 0.008, 0.0085, 0.003), 0.016, 0.0015, m('black', { texel: 0.006 }));
    K.grid(9, 5, (i, j) => { const t = (j / 4 - 0.75) * 2.0, u = i / 8; return { p: at(f, (u * 2 - 1) * hx, 0.0010 - Math.cos(t) * 0.0050 + 0.001, 0.0010 - Math.sin(t) * 0.0070), n: dirIn(f, 0, -Math.cos(t), -Math.sin(t) + 0.1), uv: [u, j / 4] }; }, glow(EMIT.ALARM));
  }

  // Lamps along the sill, half hidden behind the outer displays.
  for (const s of [-1, 1]) {
    const g = s < 0 ? EMIT.LAMPS_P : EMIT.LAMPS_S, p = (x, y, z) => onPix(F, mir(s, x), y, z).o;
    strip(p(170, 722, 0.0045), p(246, 722, 0.0045), 0.0034, g, norm([0, 0.55, 0.8]), 1);
    inset(onPix(F, mir(s, 218), 760, 0.0092), 0.0052, 0.0052, g, 1.6); inset(onPix(F, mir(s, 300), 768, 0.0092), 0.0052, 0.0052, g, 1.6);
  }

  // ==========================================================================
  // The hull aft of the frame: plates, ribs, three lights
  // ==========================================================================

  const RIBS = [0.945, 0.600, -0.262, -0.480];
  K.using({ texel: 0.016 }, () => {
    for (let i = 0; i < 8; i++) {
      const w = wall(i), f = w.f, quad = (x0, x1, a0, a1, b0, b1, o) => K.quad(at(f, x0, a0), at(f, x1, a1), at(f, x1, b1), at(f, x0, b0), o);
      const o = m('navy'), end = TAIL_D, L = w.w, q = HULL_LIGHTS[i];
      if (!q) quad(0, L, end, end, w.d0 + 0.02, w.d1 + 0.02, o);
      else {
        quad(0, L, q.d1, q.d1, w.d0 + 0.02, w.d1 + 0.02, o); quad(0, L, end, end, q.d0, q.d0, o);
        quad(0, q.x0, q.d0, q.d0, q.d1, q.d1, o); quad(q.x1, L, q.d0, q.d0, q.d1, q.d1, o);
        const pl = [[q.x0, q.d0], [q.x1, q.d0], [q.x1, q.d1], [q.x0, q.d1]];
        K.mitre(f, pl, section([[0.034, 0], [0.034, 0.012, 0.004], [0.010, 0.012, 0.003], [0, 0.002, 0.002], [0, -0.03]]), m('navy', { texel: 0.010 }));
        for (const [x, y] of [[q.x0, q.d0], [q.x1, q.d0], [q.x1, q.d1], [q.x0, q.d1]]) sock(shift(f, x + (x === q.x0 ? -0.021 : 0.021), y + (y === q.d0 ? -0.021 : 0.021), 0.012), 0.007);
      }
    }
    const V = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, poly = HULL.map((p) => [p[0], p[1]]);
    for (const d of RIBS) {
      const f = { ...V, o: [0, 0, EYE[2] - d] }, t = 0.024, b = 0.021;
      K.mitre(f, poly, section([[0, b], [-t, b, 0.004], [-t, -b, 0.004], [0, -b]]), m('navy', { texel: 0.011 }));
      for (let i = 0; i < 8; i++) { const w = wall(i); for (let k = 0; k < 5; k++) rivet({ ...shift(w.f, w.w * (0.1 + 0.2 * k), d, t) }, 0.0042); }
    }
    K.fan({ ...V, o: [0, 0, EYE[2] - TAIL_D] , z: [0, 0, -1], x: [-1, 0, 0] }, poly.map(([x, y]) => [-x, y]).reverse(), 0, m('navy', { texel: 0.03 }));
    // The way in. Nobody has ever looked round at it.
    const H = { o: E(0, 0.02, TAIL_D + 0.004), x: [-1, 0, 0], y: [0, 1, 0], z: [0, 0, -1] };
    K.mitre(H, cutRect(0.34, 0.44, 0.13), section([[0.05, 0], [0.05, 0.02, 0.006], [0, 0.02, 0.006], [0, 0.002]]), m('navy', { texel: 0.02 })); K.fan(H, cutRect(0.34, 0.44, 0.13), 0.002, m('navyDeep', { texel: 0.03 }));
  });

  // What of the side walls shows: raised plates, seams, a strip lamp, a cable.
  for (const s of [-1, 1]) {
    const g = s < 0 ? EMIT.LAMPS_P : EMIT.LAMPS_S;
    for (const [e, split] of [[s < 0 ? EDGE.LOW_P : EDGE.LOW_S, 0.56], [s < 0 ? EDGE.HIGH_P : EDGE.HIGH_S, 0.5]]) {
      const w = wall(e), L = w.w, k = s < 0 ? split : 1 - split, bays = [[RIBS[0] + 0.027, Math.min(w.d0, w.d1) + 0.004], [RIBS[1] + 0.028, RIBS[0] - 0.028]];
      for (const [d0, d1] of bays) for (const [x0, x1] of [[0.022, L * k - 0.0035], [L * k + 0.0035, L - 0.022]]) {
        const f = shift(w.f, (x0 + x1) / 2, (d0 + d1) / 2, 0.0050), hx = (x1 - x0) / 2, hy = (d1 - d0) / 2;
        K.slab(f, cutRect(hx, hy, 0.007), 0.0055, 0.0018, m('navy', { texel: 0.009 }));
        const n = Math.max(2, Math.round(hx * 2 / 0.05)); for (let i = 0; i <= n; i++) for (const q of [-1, 1]) rivet(shift(f, lerp(-hx + 0.012, hx - 0.012, i / n), q * (hy - 0.011), 0), 0.0024);
      }
    }
    const lo = wall(s < 0 ? EDGE.LOW_P : EDGE.LOW_S).f;
    // The strips run aft, so they point at the middle of the picture.
    for (const [x, y, hl] of [[10, 883, 0.036], [-8, 712, 0.030]]) { const c = onPix(lo, mir(s, x), y, 0.0052); inset({ o: c.o, x: c.y, y: mul(c.x, -1), z: c.z }, hl, 0.0052, g, 1); }
    const hi = wall(s < 0 ? EDGE.HIGH_P : EDGE.HIGH_S);
    for (const [k, r] of [[0.70, 0.0062], [0.76, 0.0045]]) run([1.0, 0.8, 0.62, 0.40, 0.05, -0.3, TAIL_D].map((d, i) => at(hi.f, hi.w * (s < 0 ? 1 - k : k) + (i % 2) * 0.004, d, (d > 0.5 ? 0.026 : 0.026) + r)), r, 'cable', hi.f.z, 0.20);
  }

  // ==========================================================================
  // The displays
  // ==========================================================================

  DISPLAYS.forEach((D, di) => {
    const f = D.f, { hx, hy } = D, out = cutRect(hx, hy, 0.021), g = [EMIT.HOOD_L, EMIT.HOOD_C, EMIT.HOOD_R][di];
    K.using({ texel: 0.0058 }, () => {
      K.mitre(f, out, section([[0, -0.062], [0, 0, 0.0045], [-0.0145, 0, 0.0022], [-0.0150, -0.004]]), m('housing', { wear: 1.15 }));
      K.mitre(f, out, section([[-0.0150, -0.004], [-0.0195, -0.0042, 0.0010], [-0.0242, -0.0115]]), m('gasket'));
      K.fan(f, out, -0.062, m('navyDeep', { back: true, texel: 0.02 }));
      // The case behind is deeper and smaller, with a fin block for the heat.
      const back = { o: at(f, 0, 0, -0.062), x: mul(f.x, -1), y: f.y, z: mul(f.z, -1) }; K.slab(shift(back, 0, 0, 0.040), cutRect(hx * 0.8, hy * 0.72, 0.015), 0.045, 0.005, m('housing', { texel: 0.014 }));
    });
    // Corner lugs and their bolts.
    for (const a of [-1, 1]) for (const b of [-1, 1]) { const c = shift(f, a * (hx - 0.0125), b * (hy - 0.0125), 0.0024, a * b * Math.PI / 4); K.slab(c, cutRect(0.0150, 0.0092, 0.004), 0.004, 0.0012, m('housing', { ...tiny, wear: 0.9 })); sock(c, 0.0056, { h: 0.6, washer: false }); }
    // A few screws down the sides, a data plate, a cooling slot row underneath.
    for (const a of [-1, 1]) for (const v of [-0.45, 0.05, 0.5]) screw({ o: at(f, a * hx, v * hy, -0.026), x: mul(f.z, -a), y: f.y, z: mul(f.x, a) }, 0.0030);

    // The tube, then the glass in front of it.
    const uv = (i, j) => [i, j], face = (z, layer, o) => K.grid(2, 2, (i, j) => ({ p: at(f, i ? D.gx : -D.gx, j ? D.gy : -D.gy, z), n: f.z, uv: uv(i, j) }), { layer, uvs: true, ...o });
    face(-D.sink, 'inst', { inst: INST.SCREEN + di, mat: MAT.screen, emit: di === 2 ? EMIT.SCREEN_R : EMIT.SCREENS, texel: 0.012 });
    face(-D.sink + 0.0016, 'glass', { inst: 2 + di, mat: MAT.void, block: false, cw: 4, ch: 4 });

    // Hood: a folded plate on two cheeks, with the strip under its front lip.
    const w = hx + 0.003, hf = { o: at(f, 0, hy, 0), x: f.z, y: f.y, z: mul(f.x, -1) };
    const pr = fillet([[-0.058, 0.0105], [0.0255, 0.0105], [0.0275, 0.0075, 0.0008], [0.0405, 0.0085, 0.0018], [0.0465, 0.0285, 0.0028], [0.0300, 0.0325, 0.0030], [-0.058, 0.0290, 0.0030]], { closed: true, seg: 3, guard: 0.004 });
    K.extrude(hf, pr, -w, w, m('black', { texel: 0.007, wear: 1.2 }));
    K.fan(hf, pr.slice(0, -1), w, m('black', { texel: 0.008 })); K.fan(hf, pr.slice(0, -1), -w, m('black', { texel: 0.008, back: true }));
    for (const a of [-1, 1]) K.box({ o: at(f, a * (w - 0.006), hy - 0.004, -0.024), x: f.x, y: mul(f.z, -1), z: f.y }, 0.0035, 0.030, 0.016, 0.0012, m('black', tiny));
    for (const a of [-0.72, 0.72]) screw({ o: at(hf, 0.0440, 0.0190, a * w), x: hf.z, y: hf.y, z: norm(add(hf.x, mul(hf.y, -0.28))) }, 0.0028);
    const sl = hx * 0.56, q = (x) => at(f, x, hy + 0.0052, 0.0335); K.box({ o: at(f, 0, hy + 0.0095, 0.0335), x: f.x, y: mul(f.z, 1), z: mul(f.y, -1) }, sl + 0.006, 0.0062, 0.0035, 0.001, m('gunmetal', { ...tiny, seg: 1 }));
    strip(q(-sl), q(sl), 0.0034, g, norm(add(mul(f.z, 0.85), mul(f.y, -0.5))));
    // A foot to stand on.
    const foot = at(f, 0, -hy * 0.55, -0.075); K.slab({ o: [foot[0], foot[1] - 0.012, foot[2]], x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0] }, cutRect(0.075, 0.035, 0.01), 0.14, 0.004, m('navyDeep', { texel: 0.016 }));
  });
  // Tails of cable from behind the cases.
  for (const [a, b, r] of [[DISPLAYS[0], [0.16, 0.05], 0.006], [DISPLAYS[2], [-0.13, 0.05], 0.006]]) { const p = at(a.f, b[0], b[1], -0.05), q = at(a.f, b[0] * 1.15, -0.10, -0.075); K.tube(curve([p, add(mix(p, q, 0.4), [0, 0.01, -0.03]), q], 6), r, 8, m('cable')); }

  // ==========================================================================
  // The desk, and what stands on it
  // ==========================================================================

  const UP = (o) => ({ o, x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0] });
  {
    const f = UP(E(0, -0.4055, 0.655 + 0.23)); K.slab(f, cutRect(0.655, 0.23, 0.080), 0.12, 0.005, m('desk', { texel: 0.014, base: true }));
    for (const x of [-0.62, -0.31, 0, 0.31, 0.62]) sock(shift(f, x * 0.93, -0.217, 0), 0.0045, { h: 0.5, washer: false });
    // Lamps below the cases, for finding a dropped pencil.
    for (const s of [-1, 1]) { const g = s < 0 ? EMIT.LAMPS_P : EMIT.LAMPS_S, D = DISPLAYS[s < 0 ? 0 : 2], p = at(D.f, s * (D.hx + 0.012), -D.hy + 0.012, -0.05); strip([p[0], EYE[1] - 0.393, p[2] - 0.05], [p[0] + s * 0.03, EYE[1] - 0.393, p[2] + 0.03], 0.0040, g, norm([s * 0.6, 0.7, 0.2]), 1.2); }
  }

  // Throttle: a black T on a flat arm, out of a slotted steel box.
  {
    const L = PIVOT.lever.o, grip = P(127, 778, 0.62), hl = 0.0485, r = 0.0186;
    const b = UP([L[0] - 0.012, L[1] + 0.006, L[2] - 0.004]);
    K.slab(b, cutRect(0.034, 0.030, 0.005), 0.050, 0.003, m('steelbox', { texel: 0.006 }));
    K.plate(shift(b, 0.010, 0, 0.0006), 0.0085, 0.024, 0, m('void', { cw: 3, ch: 8 }));
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) screw(shift(b, x * 0.027, y * 0.024, 0), 0.0024);
    K.using({ part: PART.LEVER, texel: 0.0055 }, () => {
      const T = norm(sub(grip, L)), top0 = mad(grip, T, -r * 0.7), g = frame(L, T, [0, 0, 1]);
      K.tube([mad(L, T, -0.004), mad(L, T, 0.045), top0], (u) => lerp(0.0098, 0.0125, u), 16, m('black', { wear: 1 }));
      K.lathe(shift(g, 0, 0, len(sub(top0, L)) - 0.010), [[0.0145, 0], [0.0165, 0.001, 0.001], [0.0165, 0.010, 0.002], [0.010, 0.013]], 20, m('gunmetal', { cw: 12, ch: 5 }));
      const x = alongX({ o: add(grip, [-hl, 0, 0]), x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
      K.lathe(x, [[0, 0], [r - 0.006, 0.0], [r, 0.0045, 0.0045], [r, hl * 1.60], [r - 0.0007, hl * 1.605], [r - 0.0007, hl * 1.625], [r, hl * 1.63], [r, 2 * hl - 0.0045, 0.0045], [0, 2 * hl]].reverse().map(([a, c, q]) => [a, c, q]), 32, m('bakelite', { texel: 0.005, fseg: 4, raw: false, flip: true }));
      const e = shift(x, 0, 0, 2 * hl); K.lathe(e, [[0.0105, -0.0008], [0.0100, 0.0012, 0.0005], [0, 0.0010]], 16, m('gunmetal', { cw: 5, ch: 3 }));
    });
  }

  // Three switches down the starboard leg: lamps, sounding, overrun.
  {
    const foot = UP(P(1526, 881, 0.70)); K.slab(foot, cutRect(0.040, 0.036, 0.007), 0.060, 0.0035, m('steelbox', { texel: 0.006 }));
    { const e = { o: at(foot, -0.016, -0.036, -0.021), x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }; inset(e, 0.012, 0.0042, EMIT.LAMPS_S, 1); }
    for (const x of [-1, 1]) screw(shift(foot, x * 0.030, -0.024, 0), 0.0026);
    PIVOT.toggles.forEach((q, i) => {
      const c = { ...TOGGLES, o: q.o }, r = 0.0265, up = norm([0.30, 0.90, 0.30]);
      K.lathe(shift(c, 0, 0, -0.075), [[0.0165, 0], [0.0165, 0.066, 0.001]], 18, m('black', { cw: 10, ch: 8 }));
      K.lathe(shift(c, 0, 0, -0.012), [[r * 0.8, 0], [r, 0.0010, 0.0010], [r, 0.0105, 0.0028], [r * 0.50, 0.0125, 0.0015], [r * 0.42, 0.0095]], 32, m('orange', { texel: 0.0045, fseg: 3, wear: 0.55 }));
      K.lathe(shift(c, 0, 0, -0.0025), [[0.0105, 0], [0.0105, 0.0050, 0.0010], [0.0050, 0.0054]], 6, m('steel', { flat: true, fseg: 1 }));
      K.using({ part: PART.TOGGLE_LAMPS + i }, () => K.tube([q.o, mad(q.o, up, 0.032), mad(q.o, up, 0.056)], (u) => 0.0056 + 0.0028 * u, 16, m('chrome', { ends: true, texel: 0.004 })));
    });
  }

  // The green box, wedged in behind the left display by somebody.
  {
    const f = shift(onPix(F, 180, 651, 0.0165), 0, 0, 0, -0.165), hx = 0.088, hy = 0.0485;
    K.slab(f, cutRect(hx, hy, 0.005), 0.027, 0.0030, m('green', { texel: 0.006, base: true }));
    K.mitre(f, cutRect(hx + 0.0012, hy + 0.0012, 0.006), section([[-0.001, -0.018], [0.0012, -0.017, 0.0006], [0.0012, -0.012, 0.0006], [-0.001, -0.011]]), m('alu', { texel: 0.008 }));
    placard(shift(f, 0.004, 0.0165, 0.0003), 'l_pilot', 0.030, INST.STENCIL_GREEN, { t: 0, mat: 'green' }); placard(shift(f, 0.022, -0.0140, 0.0003), 'l_serial', 0.014, INST.STENCIL_GREEN, { t: 0, mat: 'green' });
    for (const [a, b] of [[1, 1], [1, -1]]) screw(shift(f, a * (hx - 0.009), b * (hy - 0.009), 0), 0.0030);
    const k = { o: at(f, -0.006, hy, -0.013), x: f.x, y: mul(f.z, -1), z: f.y }; K.lathe(k, [[0.0135, 0], [0.0135, 0.004, 0.001], [0.0115, 0.005, 0.0008], [0.0110, 0.017, 0.0022], [0, 0.0172]], 18, m('bakelite', { knurl: 0.05, texel: 0.005 })); K.box(shift(k, 0.026, 0, 0), 0.009, 0.007, 0.007, 0.002, m('gunmetal', tiny));
    K.tube(curve([at(f, 0.030, -hy, -0.020), at(f, 0.028, -hy - 0.012, -0.014), at(f, 0.036, -hy - 0.030, -0.018), at(f, 0.020, -hy - 0.046, -0.016)], 5), 0.0022, 6, m('cable'));
    K.box({ o: at(f, 0.03, -hy - 0.030, -0.03), x: f.x, y: mul(f.z, -1), z: f.y }, 0.012, 0.010, 0.032, 0.002, m('navyDeep', tiny));
  }
  // The louvred box behind the right one. It comes adrift when the hull does.
  K.using({ part: PART.LOOSE }, () => {
    const f = shift(onPix(F, 1498, 652, 0.0175), 0, 0, 0, 0.085), hx = 0.091, hy = 0.0825;
    K.slab(f, cutRect(hx, hy, 0.012), 0.036, 0.0040, m('grey', { texel: 0.006, wear: 1.1, base: true }));
    K.mitre(f, cutRect(hx, hy, 0.012), section([[-0.001, -0.021], [0.0014, -0.020, 0.0005], [0.0014, -0.017, 0.0005], [-0.001, -0.016]]), m('steelbox', { texel: 0.008 }));
    for (let i = 0; i < 5; i++) {
      const l = shift(f, 0.024, 0.034 - i * 0.0205, 0.0004); K.plate(l, 0.045, 0.0052, 0, m('void', { cw: 6, ch: 2 }));
      K.surface((u, v) => { const t = v * 1.35; return at(l, lerp(-0.046, 0.046, u), 0.0062 - Math.sin(t) * 0.0058, 0.0002 + (1 - Math.cos(t)) * 0.0052); }, 2, 5, dirIn(f, 0, 0.6, 0.8), m('grey', { texel: 0.006, wear: 1.3 }));
    }
    for (const [a, b] of [[-0.066, 0.060], [-0.030, 0.064], [0.070, 0.060], [-0.072, -0.066], [0.068, -0.068]]) sock(shift(f, a, b, 0), 0.0058, { h: 0.5, washer: false });
    for (const v of [-0.4, 0.1, 0.5]) screw({ o: at(f, -hx, v * hy, -0.014), x: mul(f.z, 1), y: f.y, z: mul(f.x, -1) }, 0.0030);
    for (let i = 0; i < 4; i++) K.box({ o: at(f, -0.048 + i * 0.030, hy, -0.018), x: f.x, y: mul(f.z, -1), z: f.y }, 0.0115, 0.0065, 0.0035, 0.001, m('grey', { ...tiny, seg: 1, wear: 1.4 }));
  });

  // Stencils on the frame, where a yard would put them.
  placard(shift(onR(EDGE.LOW_P, 0.35, 0.096, 0.0345), 0, 0, 0, Math.PI), 's_frame', 0.014, INST.STENCIL_NAVY, { t: 0, mat: 'navy' });
  placard(onPix(F, 1262, 9, 0.0350), 's_quiet', 0.0085, INST.STENCIL_NAVY, { t: 0, mat: 'navy' });

  // Panes: what the cabin leaves on the glass.
  OPENINGS.forEach((o) => {
    const r = [...o.pts, o.pts[0]], c = o.pts.reduce((s, p) => [s[0] + p[0] / o.pts.length, s[1] + p[1] / o.pts.length], [0, 0]);
    K.grid(r.length, 2, (i, j) => ({ p: at(o.f, j ? r[i][0] : c[0], j ? r[i][1] : c[1], 0), n: o.f.z, uv: [0, 0] }), { layer: 'glass', inst: 1, mat: MAT.void, block: false, uvs: true, cw: 4, ch: 4 });
  });
  void hash; void cross; void clamp; void tip;
  return K;
}

/** Build, pack, and split into draw layers. */
export function assemble() {
  const kit = buildModel(); kit.pack(ATLAS_W);
  return { kit, atlas: kit.atlas, surf: kit.build('surf'), inst: kit.build('inst'), glass: kit.build('glass') };
}
