// The Listener's body. Contract 10.1.
//
//   views.register('Listener', (c, o) => new ListenerView(c, o));
//
// Two hundred and forty metres of eel, starved and very old, whose head is an
// ear. There are no eyes and there is nowhere they could go. Where a face should
// be there is a closed mouth, and round the mouth, in two whorls, thirteen lobes
// of gilled membrane laid back along the neck.
//
// The lobes are the whole animal, in play. When it goes quiet to listen the body
// stops dead and they come forward, slowly, until the head is a dish a hundred
// and thirty metres across with its gills toward you. They open most on the side
// the sound came from, and the head turns after them. Nobody has to be told what
// that means.
//
// `creature.position` is the mouth. The body hangs behind it along the path the
// head has taken, so what the simulation hit-tests and what the player is about
// to fly into are the same place.
//
// Read, never written: `position`, `heading`, `pitch`, `velocity`, `speed`,
// `state`, `attention`, `listening`, `callActive`, `estimate.bearing`; and
// `gape`, `strike`, `lungePhase`, which are optional and mean 0 when absent.
//
// It makes no light to be seen by. What carries it is outline, wet hide and
// whatever is behind the membranes. Down the throat something glows, and that is
// not visible until the mouth is open.

import * as THREE from 'three';
import { CreatureView } from '../creatures.js';
import { clamp, clamp01, lerp, smoothstep, approach, shortestAngle, TAU } from '../../core/math.js';
import { BodyLighting, LocalLight, skinMaterial, trackPixels, PIXEL_GLSL } from './skin.js';
import { Spine, Wake, SPINE_GLSL } from './spine.js';
import { Mesh, curve } from './forms.js';
import { noise3, fbm3, hash2 } from './detail.js';

const L = 240, PI = Math.PI;
const NODES = 28;

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

/** Radius along the body, mouth shut and mouth open. Metres. */
const R_REST = curve([[0, 3.2], [0.010, 7.6], [0.028, 11.6], [0.056, 14.4], [0.092, 13.6], [0.14, 10.8], [0.19, 11.0], [0.26, 13.0], [0.34, 13.8], [0.43, 12.2], [0.54, 9.4], [0.65, 6.8], [0.77, 4.5], [0.87, 2.7], [0.95, 1.3], [1, 0.15]]);
const R_OPEN = curve([[0, 24.5], [0.010, 26.6], [0.028, 27.0], [0.056, 25.6], [0.092, 22.4], [0.14, 18.8], [0.19, 16.8], [0.26, 15.8], [0.34, 14.6], [0.43, 12.2], [0.54, 9.4], [0.65, 6.8], [0.77, 4.5], [0.87, 2.7], [0.95, 1.3], [1, 0.15]]);
const WIDE = curve([[0, 1.02], [0.1, 1.06], [0.3, 0.94], [0.5, 0.78], [0.7, 0.56], [0.85, 0.42], [1, 0.4]]);
const TALL = curve([[0, 0.98], [0.1, 0.94], [0.3, 1.04], [0.5, 1.12], [0.7, 1.2], [0.85, 1.35], [1, 1.4]]);

/** Throat, from the lips in. Depth in metres. */
const THROAT_DEPTH = 104;
const T_REST = curve([[0, 3.3], [4, 1.5], [12, 1.4], [30, 2.4], [60, 3.4], [104, 0]]);
const T_OPEN = curve([[0, 24.0], [4, 22.4], [12, 19.2], [26, 16.2], [46, 13.2], [66, 10.6], [84, 7.8], [98, 5.0], [104, 0]]);
/** The teeth climb the throat in a double screw, like the inside of an ear. */
const SCREW_PITCH = curve([[0, 9.5], [104, 15]]);
const TEETH = 210;

const gauss = (x, w) => Math.exp(-(x * x) / (w * w));
const bell = (x, a, b, c, d) => smoothstep(a, b, x) * (1 - smoothstep(c, d, x));
/** Shortest way round, -pi..pi, from the top of the animal. */
const around = (a) => { let t = a % TAU; if (t > PI) t -= TAU; if (t < -PI) t += TAU; return t; };

/** Old wounds: station, angle, length, slant, half width, depth. Not a pattern. */
const GOUGES = [
  [0.30, 0.9, 34, 0.5, 1.5, 1.7], [0.325, 1.0, 30, 0.5, 1.3, 1.4], [0.35, 1.12, 22, 0.46, 1.1, 1.2],
  [0.47, -1.7, 40, -0.35, 1.7, 1.5], [0.13, -0.7, 20, 1.2, 1.2, 1.2], [0.60, 0.5, 26, 0.9, 1.0, 1.0],
  [0.045, 2.3, 16, 1.4, 1.1, 1.0], [0.22, -2.2, 24, 0.2, 1.4, 1.3],
];
/** Things growing in it. Station, angle, radius, height. */
const LUMPS = [[0.17, 0.95, 8, 4.6], [0.205, 1.25, 5.5, 3.0], [0.155, 1.4, 4.5, 2.6], [0.41, -0.6, 7, 2.6], [0.53, 2.4, 5, 2.4], [0.085, -2.5, 6, 2.6]];
/** The bite. Whatever took it was not small. */
const BITE = { s: 0.505, a: 1.75, r: 15.5, d: 6.2 };

/** Height of the hide above the smooth body, metres, and what it is there. */
const H = { h: 0, gum: 0, scar: 0, growth: 0, vein: 0, groove: 0 };
function hide(s, a) {
  const R = R_REST(s), z = s * L, ca = Math.cos(a), side = Math.abs(a);
  let h = 0, scar = 0, gum = 0, groove = 0;

  // The front of the head is gathered into the mouth like a drawn bag.
  const front = 1 - smoothstep(0.02, 0.075, s);
  if (front > 0) {
    const x = Math.cos(a), y = Math.sin(a), f = Math.pow(1 - Math.abs(Math.sin(a * 6 + 9 * fbm3(x * 1.1, y * 1.1, s * 26, 5, 3))), 2.4);
    const g = Math.pow(1 - Math.abs(Math.sin(a * 19 + 4 * noise3(x * 2, y * 2, s * 30, 6))), 3) * 0.4;
    h -= front * (f * 2.3 + g * 1.2) - front * 1.6 * fbm3(x * 2.2, y * 2.2, s * 45, 7, 2); groove += front * (f + g); gum = Math.max(gum, 0.5 * front * (1 - f));
  }
  // Pits, crowded between the folds. It can feel you with these as well.
  const pit = smoothstep(0.62, 0.86, noise3(Math.cos(a) * R * 0.42, Math.sin(a) * R * 0.42, z * 0.42, 14)) * bell(s, 0.008, 0.02, 0.075, 0.12);
  if (pit > 0) { h -= pit * 1.3; groove += pit; gum = Math.max(gum, pit * 0.8); }
  // Throat pleats: they are how a mouth that size fits in a neck this size.
  const belly = bell(s, 0.05, 0.10, 0.34, 0.46) * smoothstep(0.05, -0.45, ca);
  if (belly > 0) { const f = Math.pow(1 - Math.abs(Math.sin(a * 13)), 2.6); h -= belly * f * 1.5; groove += belly * f; }
  // It has not eaten. Spine, then ribs, with the flank fallen in between them.
  const back = bell(s, 0.13, 0.2, 0.86, 0.97);
  const knob = Math.pow(0.5 + 0.5 * Math.cos(TAU * (s * 44 + 0.08 * noise3(s * 40, 1, 1, 9))), 2.2);
  h += back * gauss(a, 0.17) * (0.7 + 1.9 * knob) * Math.min(1, R / 7);
  h -= back * gauss(side - 0.42, 0.2) * 0.9 * Math.min(1, R / 9);
  const ribs = bell(s, 0.24, 0.30, 0.56, 0.68) * bell(side, 0.4, 0.75, 1.9, 2.5);
  if (ribs > 0) { const w = Math.pow(0.5 + 0.5 * Math.cos(TAU * (s * 33 + side * 0.42 + 0.1 * noise3(s * 20, a, 2, 4))), 2.4); h += ribs * (w * 1.35 - 0.85); }
  // Gills it no longer uses much, six a side, torn at the ends.
  for (let k = 0; k < 6; k++) {
    const c = 0.158 + 0.0195 * k + 0.012 * (side - 1.5) + 0.0015 * noise3(k, a > 0 ? 1 : 0, a * 3, 8);
    const g = gauss(s - c, 0.0042) * bell(side, 0.75 + 0.1 * hash2(k, a > 0 ? 1 : 2, 3), 1.05, 2.0, 2.35 - 0.2 * hash2(k, a > 0 ? 3 : 4, 5));
    h -= g * 2.9; gum = Math.max(gum, g * g); groove += g;
    h += gauss(s - c + 0.0085, 0.0045) * bell(side, 0.8, 1.1, 2.0, 2.3) * 0.9;
  }
  // The lateral line.
  const line = 1.42 + 0.16 * Math.sin(s * 9);
  const ll = gauss(side - line, 0.05) * bell(s, 0.27, 0.32, 0.9, 0.98);
  h -= ll * 0.7 * Math.min(1, R / 8); groove += ll * 0.6;

  for (const [gs, ga, len, slant, wid, dep] of GOUGES) {
    const dz = z - gs * L, dx = around(a - ga) * R, c = Math.cos(slant), n = Math.sin(slant);
    const along = dz * c + dx * n, across = -dz * n + dx * c + 2.2 * Math.sin(along * 0.12);
    const e = bell(along, -len / 2, -len / 2 + 7, len / 2 - 7, len / 2);
    if (e <= 0) continue;
    const g = gauss(across, wid) * e; h -= g * dep; scar = Math.max(scar, gauss(across, wid * 1.9) * e);
    h += gauss(Math.abs(across) - wid * 1.7, wid * 0.6) * e * dep * 0.4;
  }
  let lump = 0;
  for (const [ls, la, lr, lh] of LUMPS) { const d = Math.hypot(z - ls * L, around(a - la) * R) / lr; if (d < 1.6) { const g = Math.exp(-d * d * d * 1.4); h += g * lh * (1 + 0.25 * noise3(z * 0.4, a * 5, 1, 6)); lump = Math.max(lump, g); } }
  const bd = Math.hypot(z - BITE.s * L, around(a - BITE.a) * R * 1.15) / BITE.r + 0.16 * noise3(z * 0.22, a * 3, 7, 21);
  if (bd < 1.4) {
    const g = 1 - smoothstep(0.72, 1.0, bd);
    // The ribs are still in there.
    const rib = Math.pow(0.5 + 0.5 * Math.cos(TAU * (s * 33 + side * 0.42)), 3);
    h -= g * (BITE.d * Math.min(1, R / 12) - rib * 3.4); gum = Math.max(gum, g * (1 - 0.8 * rib)); scar = Math.max(scar, gauss(bd - 1.02, 0.14)); h += gauss(bd - 1.05, 0.1) * 0.9;
    groove += g * 0.35 * (1 - rib);
  }
  h += (fbm3(z * 0.055, ca * 2.1, Math.sin(a) * 2.1, 31, 4) * 2.1 + fbm3(z * 0.3, Math.cos(a) * R * 0.3, Math.sin(a) * R * 0.3, 37, 2) * 0.5) * Math.min(1, R / 9);

  H.h = h; H.gum = clamp01(gum); H.scar = clamp01(scar); H.groove = clamp01(groove);
  H.growth = clamp01(smoothstep(0.08, 0.42, fbm3(z * 0.045, ca * 1.6 + 5, Math.sin(a) * 1.6, 55, 4) + 0.22 * (ca * 0.5 + 0.5) + 0.30 * front - 0.10) * (1 - H.gum) + 0.7 * lump);
  H.vein = clamp01(0.3 + 0.7 * fbm3(z * 0.05, ca * 2, Math.sin(a) * 2 + 9, 71, 3));
  return H;
}

/**
 * The face, which is all ears. Angle from the top, station of the hinge, length,
 * half width, 0 a fan to 1 a blade, how torn, and what it is.
 *
 * Nature already solved a head that sees by listening: it is a horseshoe bat's.
 * Two ears, a lancet standing up between them, a horseshoe of folded plate under
 * that, and nothing anywhere that looks back. Two-sided, so that it reads as a
 * face, and damaged on one side, so that it reads as this one.
 */
const EAR = 0, PLATE = 1, FIN = 2, MANTLE = 3;
const LOBES = [
  { a: -0.60, s: 0.086, len: 96, w: 25, shape: 0.80, ragged: 0.10, is: EAR },
  { a: 0.66, s: 0.088, len: 78, w: 26, shape: 0.70, ragged: 0.34, is: EAR },
  // behind the ears, a mane of them, laid back along the neck
  { a: 1.62, s: 0.098, len: 42, w: 23, shape: 0.55, ragged: 0.20, is: MANTLE },
  { a: 2.60, s: 0.100, len: 24, w: 17, shape: 0.50, ragged: 0.30, is: MANTLE },
  { a: -2.55, s: 0.100, len: 30, w: 17, shape: 0.70, ragged: 0.22, is: MANTLE },
  { a: -1.60, s: 0.098, len: 29, w: 22, shape: 0.30, ragged: 0.70, is: MANTLE },
  // the lancet and its two spurs
  { a: 0.03, s: 0.036, len: 47, w: 8.5, shape: 1.0, ragged: 0.12, is: PLATE },
  { a: 0.62, s: 0.044, len: 25, w: 6.5, shape: 0.9, ragged: 0.25, is: PLATE },
  { a: -0.58, s: 0.044, len: 31, w: 6.5, shape: 0.9, ragged: 0.10, is: PLATE },
  // the horseshoe
  { a: 1.42, s: 0.040, len: 25, w: 17, shape: 0.05, ragged: 0.14, is: PLATE },
  { a: 2.42, s: 0.040, len: 22, w: 17, shape: 0.05, ragged: 0.32, is: PLATE },
  { a: -2.46, s: 0.040, len: 24, w: 17, shape: 0.05, ragged: 0.12, is: PLATE },
  { a: -1.44, s: 0.040, len: 27, w: 17, shape: 0.05, ragged: 0.12, is: PLATE },
  { a: 3.12, s: 0.034, len: 15, w: 11, shape: 0.10, ragged: 0.20, is: PLATE },
  // paddles. The right one healed short.
  { a: 1.95, s: 0.285, len: 62, w: 13, shape: 1.0, ragged: 0.20, is: FIN },
  { a: -2.00, s: 0.278, len: 26, w: 11, shape: 0.6, ragged: 0.55, is: FIN },
  { a: 2.45, s: 0.560, len: 30, w: 6, shape: 1.0, ragged: 0.3, is: FIN },
  { a: -2.45, s: 0.555, len: 36, w: 6.5, shape: 1.0, ragged: 0.3, is: FIN },
];
const LOBE_N = LOBES.length;
/** Angle from straight ahead at the hinge and curl along the length, laid back and pricked. */
const POSE = {
  [EAR]: { shut: 2.86, wide: 1.36, lay: -0.36, curl: -0.42, cup: 0.62, fold: 0.50 },
  [MANTLE]: { shut: 2.84, wide: 1.52, lay: -0.50, curl: -0.70, cup: 0.30, fold: 0.60 },
  [PLATE]: { shut: 2.55, wide: 1.12, lay: -0.30, curl: -0.55, cup: 0.22, fold: 0.70 },
};
const FILAMENTS = 46;

const KIND = { HULL: 0, LOBE: 1, FILAMENT: 2, RIBBON: 3 };

/** @param {number} q 1 near, 0.5 mid, 0.25 far */
export function buildListener(q = 1) {
  const m = new Mesh(L);
  const N = (n, least = 3) => Math.max(least, Math.round(n * q));

  // --- hull -----------------------------------------------------------------
  {
    const nu = N(216), nv = N(88) & ~1, from = m.count, hh = new Float32Array((nu + 1) * (nv + 1));
    m.sheet({ nu, nv, wrap: true, uAt: (t) => Math.pow(t, 1.22), vert(s, v, o, i, j) {
      const a = v * TAU, x = Math.sin(a), y = Math.cos(a), k = hide(s, around(a));
      hh[i * (nv + 1) + j] = k.h; if (j === 0) hh[i * (nv + 1) + nv] = k.h;
      const r = Math.max(0.12, R_REST(s) + k.h), stretch = R_OPEN(s) / R_REST(s);
      // Pleats are slack: opening flattens them.
      const ro = Math.max(0.12, R_OPEN(s) + k.h * lerp(1, 0.55, smoothstep(1, 2, stretch)));
      const w = WIDE(s), t = TALL(s);
      o.p = [x * r * w, y * r * t, 0]; o.qq = [x * ro * w, y * ro * t, 6 * smoothstep(0.09, 0, s)]; o.q = o.qq;
      o.s = s; o.kind = KIND.HULL; o.u = s; o.v = v;
      o.skin = [1 - 0.62 * k.groove, 0.06 * smoothstep(0.75, 0.95, s), k.gum, 0];
      o.tone = [k.growth, k.scar, k.vein, 0];
    } });
    m.occlude(from, nv, nu, hh, { reach: q > 0.7 ? 4 : 2, gain: 0.42 });
  }

  // --- throat ---------------------------------------------------------------
  const screw = (d) => { let t = 0; for (let k = 0; k < 16; k++) t += (d / 16) / SCREW_PITCH(d * (k + 0.5) / 16); return t * TAU; };
  const throat = (d, a, open) => {
    const R = (open ? T_OPEN : T_REST)(d);
    const ridge = Math.pow(0.5 + 0.5 * Math.cos(2 * (a - screw(d) * 0.5)), 1.6), fold = Math.pow(1 - Math.abs(Math.sin(a * 9 + 0.5 * Math.sin(d * 0.2))), 2);
    const lump = fbm3(d * 0.16, Math.cos(a) * 3, Math.sin(a) * 3, 91, 3);
    return { r: Math.max(0, R - (open ? 1 : 0.12) * Math.min(1, R / 8) * (ridge * 2.7 - 1.2 + fold * 0.9 + lump * 1.3)), ridge, fold };
  };
  const lip = (d) => 6 * (1 - smoothstep(0, 10, d)) * (1 - d / THROAT_DEPTH);
  m.sheet({ nu: N(92), nv: N(76) & ~1, wrap: true, flip: true, uAt: (t) => Math.pow(t, 1.25), vert(u, v, o) {
    const a = v * TAU, d = u * THROAT_DEPTH, c = throat(d, a, false), e = throat(d, a, true), x = Math.sin(a), y = Math.cos(a);
    o.p = [x * c.r, y * c.r, 0]; o.qq = [x * e.r, y * e.r, lip(d)]; o.q = o.qq;
    o.s = d / L; o.kind = KIND.HULL; o.u = u; o.v = v;
    const deep = 1 - smoothstep(0.35, 0.95, u);
    o.skin = [(0.30 + 0.70 * e.ridge) * (1 - 0.5 * e.fold) * (0.25 + 0.75 * deep), 0.22 * deep, 1, 0];
    o.tone = [0, 0, 0.6, Math.max(u, 0.004)];
  } });
  // --- teeth: two screws of them, one inside the other, some broken -----------------------
  const tooth = (d, a, len, wid, bend, nu, nv, stain) => {
    const e = throat(d, a, true), c = throat(d, a, false), x = Math.sin(a), y = Math.cos(a), s = d / L;
    // Forward at the lips, inward further down, raked back at the bottom.
    const lean = lerp(0.75, -0.55, smoothstep(0, 34, d)) + 0.25 * (hash2(d * 97 | 0, a * 91 | 0, 5) - 0.5);
    const place = (out, r0, z0, scale, tilt, t, ph) => {
      const w = wid * scale * Math.pow(1 - t, 0.62) * (1 + 0.35 * Math.exp(-t * 9)), l = len * scale * t, b = bend * t * t * len * scale;
      const px = Math.cos(ph) * w, pz = Math.sin(ph) * w * 0.72;
      // Inward along the tooth, forward across it.
      const rr = r0 + 1.1 * scale - Math.cos(tilt) * l + Math.sin(tilt) * (b + pz), z = z0 + Math.sin(tilt) * l + Math.cos(tilt) * (pz - b);
      out[0] = x * rr + y * px; out[1] = y * rr - x * px; out[2] = z;
      return out;
    };
    m.sheet({ nu, nv, wrap: true, vert(t, v, o) {
      const ph = -v * TAU;
      o.p = place([0, 0, 0], c.r, 0, 0.16, -1.1, t, ph); o.qq = place(o.qq, e.r, lip(d), 1, lean, t, ph); o.q = o.qq;
      o.s = s; o.kind = KIND.HULL; o.u = d / THROAT_DEPTH; o.v = t;
      o.skin = [0.35 + 0.65 * smoothstep(0, 0.35, t), 0.25 * t, 1 - smoothstep(0.03, 0.12, t), 1]; o.tone = [0, 0, stain, Math.max(d / THROAT_DEPTH, 0.004)];
    } });
  };
  for (const start of [0, PI]) for (let k = 0, d = 0.6, a = start; k < TEETH / 2 && d < 88; k++) {
    const id = k + (start ? 500 : 0), R = T_OPEN(d), r = hash2(id, 1, 77), r2 = hash2(id, 2, 77), gap = 2.7 + 1.5 * r - d * 0.006;
    a += gap / R; d += 2 * SCREW_PITCH(d) * (gap / R) / TAU;
    if (r2 < 0.09 || (q < 0.4 && k % 2)) continue;
    const big = lerp(8.4, 3.4, smoothstep(0, 60, d)) * (0.55 + 0.85 * hash2(id, 3, 77)) * (r2 > 0.93 ? 0.4 : 1);
    tooth(d + (r - 0.5) * 1.8, a, big, 0.40 + 0.050 * big, 0.34 + 0.5 * r, N(6), N(7, 4), 0.35 + 0.65 * hash2(id, 4, 77));
  }

  // --- lobes ----------------------------------------------------------------
  LOBES.forEach((P, id) => {
    const fin = P.is === FIN, ear = P.is === EAR, big = ear || P.is === MANTLE;
    const nu = N(ear ? 72 : big ? 44 : fin ? 36 : 30), nv = N(ear ? 44 : big ? 32 : fin ? 16 : 26) & ~1;
    const seed = 100 + id * 13;
    m.sheet({ nu, nv, vert(u, v, o) {
      const t = v * 2 - 1, at = Math.abs(t);
      // Outline: narrow where it is hinged, full, then ragged to a point.
      // `shape` runs from a fan to a blade.
      const blade = clamp01(P.shape), crown = Math.sqrt(Math.max(0, 1 - Math.pow(u, lerp(7, 2.6, blade))));
      let w = lerp(0.36, 1, smoothstep(0, lerp(0.55, 0.3, blade), u)) * crown * (1 - 0.7 * blade * Math.pow(u, 1.6));
      const tear = P.ragged * (0.55 * noise3(u * 7, t > 0 ? 3 : 8, id, seed) + 0.65 * Math.abs(noise3(u * 23, t > 0 ? 1 : 5, id, seed + 1)) + 0.25 * noise3(u * 60, t > 0 ? 2 : 6, id, seed + 2));
      w *= 1 - at * at * Math.max(0, tear) * smoothstep(0.08, 0.3, u);
      const notch = P.ragged * smoothstep(0.55, 1, u) * (0.35 * Math.abs(noise3(t * 5, id, 2, seed + 3)) + 0.25 * Math.abs(noise3(t * 17, id, 4, seed + 4)));
      const x = t * w, y = u * (1 - notch);
      // Ribs of cartilage fan out from the hinge; the membrane sags off them.
      const fan = t * (big ? 4.5 : fin ? 5.5 : 3.5), rib = Math.pow(Math.abs(Math.cos(fan * PI)), 6) * (1 - 0.55 * u);
      const thick = 1 - smoothstep(0, 0.35, u) * (1 - 0.6 * gauss(at, 0.25) * (1 - u));
      let h = (rib - 0.4) * lerp(1.5, 0.5, u) * P.w / 20;
      // A frill that is longer than the rib it hangs from has nowhere to go but out.
      h += at * at * at * (ear ? 3.4 : big ? 5.2 : fin ? 1.6 : 1.8) * Math.sin(u * (big ? 21 : 15) + (t > 0 ? 1.7 : 0) + 2 * noise3(u * 3, t > 0 ? 1 : 2, id, seed + 6)) * smoothstep(0.1, 0.4, u);
      h += 2.6 * fbm3(u * 3 + id, t * 1.4, 4, seed + 7, 3) * P.w / 20;
      // The rim rolls forward, like the edge of an ear.
      if (!fin) h += (P.w / 20) * (ear ? 5.5 : 3.0) * smoothstep(0.72, 1, Math.max(at, u * u)) * smoothstep(0.1, 0.35, u);
      o.p = [x * P.w, y, h]; o.s = P.s; o.kind = KIND.LOBE; o.u = u; o.v = v;
      o.aux[0] = id; o.aux[1] = rib; o.aux[2] = P.len; o.aux[3] = P.is;
      const edge = smoothstep(0.55, 1, Math.max(at, u));
      o.skin = [1 - 0.45 * (1 - rib) * (1 - u) - 0.35 * smoothstep(0.22, 0, u), clamp01((1 - thick) * (0.55 + 0.45 * edge) * (1 - 0.7 * rib)) * (fin ? 0.55 : 1), 0.25 * smoothstep(0.3, 0, u), 0];
      o.tone = [clamp01(thick * smoothstep(0.1, 0.5, noise3(u * 9, t * 6, id, seed + 10))), 0, 1, P.is / 4];
    } });
    lobeNormals(m, nu, nv, P);
  });

  // --- the ribbon down its back, and the one under the tail -------------------
  for (const [sg, s0, s1, tall, ph] of [[1, 0.22, 1.19, 16, 0], [-1, 0.66, 1.13, 6, 3]]) {
    const nu = N(190), nv = N(8);
    m.sheet({ nu, nv, vert(u, v, o) {
      const s = lerp(s0, s1, u), sc = Math.min(s, 1), r = Math.max(0, R_REST(sc) * TALL(sc) - 0.6);
      const ray = Math.pow(0.5 + 0.5 * Math.cos(TAU * s * 46), 3);
      const torn = 0.62 * Math.max(0, fbm3(s * 9, ph, 1, 201, 2) + 0.12) + 0.10 * Math.pow(Math.abs(noise3(s * 60, ph, 2, 202)), 2) + 0.7 * bell(s, 0.40, 0.42, 0.46, 0.50) * (sg > 0 ? 1 : 0);
      // Highest over the shoulder, then a rag that outlasts the body it is sewn to.
      const top = tall * smoothstep(0, 0.10, u) * lerp(1, 0.52, smoothstep(0.12, 0.5, u)) * (1 - 0.75 * smoothstep(0.88, 1, u)) * (1 - clamp01(torn) * 0.75) * (0.95 + 0.06 * ray);
      o.p = [v * v * 1.4 * Math.sin(s * 75) + 0.35 * ray * (1 - v), sg * (r + v * top), -v * v * top * 0.8]; o.s = s; o.kind = KIND.RIBBON; o.u = u; o.v = v;
      o.aux[0] = sg; o.aux[1] = ray; o.aux[2] = v * top; o.aux[3] = 0;
      o.skin = [0.45 + 0.55 * v, clamp01(v * 1.3) * (1 - 0.75 * ray), 0, 0]; o.tone = [0, 0, 1, 0];
    } });
  }

  // --- filaments --------------------------------------------------------------
  if (q > 0.3) for (let k = 0; k < FILAMENTS; k++) {
    const r1 = hash2(k, 1, 300), r2 = hash2(k, 2, 300), r3 = hash2(k, 3, 300), r4 = hash2(k, 4, 300);
    const row = k % 3 === 0, s = row ? 0.32 + 0.5 * r1 : 0.105 + 0.03 * r1;
    const a = row ? (r2 > 0.5 ? 1 : -1) * 1.45 : (k / FILAMENTS) * TAU * 3 + 0.5 * r2;
    const len = row ? 26 + 40 * r3 : 60 + 95 * r3 * r3, rad = row ? 0.22 : 0.42, R = R_REST(s) * Math.hypot(Math.sin(a) * WIDE(s), Math.cos(a) * TALL(s)) - 0.9;
    m.sheet({ nu: N(row ? 18 : 36), nv: q > 0.7 ? 4 : 3, wrap: true, vert(u, v, o) {
      const ph = v * TAU, bead = 1 + 0.9 * Math.pow(0.5 + 0.5 * Math.cos(u * len * 0.55 + r4 * 9), 8) * smoothstep(0.05, 0.2, u);
      const w = rad * (1 - 0.8 * u) * bead * (1 + 2.2 * smoothstep(0.06, 0, u));
      o.p = [Math.sin(ph) * w, Math.cos(ph) * w, 0]; o.qq = [R * R_OPEN(s) / R_REST(s), 0, 0]; o.q = o.qq; o.s = s; o.kind = KIND.FILAMENT; o.u = u; o.v = v;
      o.aux[0] = a; o.aux[1] = R; o.aux[2] = len; o.aux[3] = r4;
      o.skin = [1, 0.5 * u, 0.2, 0]; o.tone = [0, 0.3 * (bead - 1), 0.4, 0];
    } });
  }
  return m;
}

/** A lobe is authored flat, as (across, along, out), so its normals are its own. */
function lobeNormals(m, nu, nv, P) {
  const cols = nv + 1, base = m.count - (nu + 1) * cols;
  const pt = (i, j) => { const k = (base + i * cols + j) * 3; return [m.p[k], m.p[k + 1] * P.len, m.p[k + 2]]; };
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const a = pt(Math.max(i - 1, 0), j), b = pt(Math.min(i + 1, nu), j), c = pt(i, Math.max(j - 1, 0)), d = pt(i, Math.min(j + 1, nv));
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2];
    const x = vy * uz - vz * uy, y = vz * ux - vx * uz, z = vx * uy - vy * ux;
    const l = Math.hypot(x, y, z) || 1, k = (base + i * cols + j) * 3;
    m.n[k] = m.m[k] = x / l; m.n[k + 1] = m.m[k + 1] = y / l; m.n[k + 2] = m.m[k + 2] = z / l;
  }
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const PARS = /* glsl */`
in vec3 aOpen; in vec4 aOpenN; in vec4 aPart; in vec4 aAux; in vec4 aSkin; in vec4 aTone;
uniform mat4 uBody;
uniform vec4 uLobeA[LOBE_N];   // angle, hinge radius, length, half width
uniform vec4 uLobeB[LOBE_N];   // angle from forward at the hinge, curl, cup, spread
uniform float uTime, uGape, uFan, uSwell, uSwim;
${PIXEL_GLSL}
${SPINE_GLSL}
/** A lobe's midrib: an arc of constant curvature in the plane of its hinge. */
vec2 lobe_mid(float phi, float c, float u) {
  if (abs(c) < 1e-3) return u * vec2(cos(phi), sin(phi));
  return vec2(sin(phi + c * u) - sin(phi), cos(phi) - cos(phi + c * u)) / c;
}
vec3 thread(float u, float a, float R, float len, float seed) {
  // Back along the body, sinking away from it, and in still water standing out.
  float rise = (0.10 + 0.10 * seed) * (1.0 - uFan) + (0.55 + 0.5 * seed) * uFan;
  float run = len * u, r = R + run * sin(rise) * smoothstep(0.0, 0.3, u);
  float w1 = sin(u * (5.0 + 3.0 * seed) - uTime * (0.35 + 0.2 * seed) + seed * 40.0);
  float w2 = cos(u * (8.0 + 3.0 * seed) - uTime * (0.51 + 0.2 * seed) + seed * 17.0);
  float amp = len * 0.055 * u * (1.0 - 0.75 * uFan), b = a + 0.35 * u * (seed - 0.5);
  return vec3(sin(b) * r + cos(b) * w1 * amp, cos(b) * r - sin(b) * w1 * amp + w2 * amp - run * 0.10 * (1.0 - uFan), -run * cos(rise));
}
`;

const VERTEX = /* glsl */`
  vec3 p, n; float s = aPart.x; vec4 q; vec3 c;
  int kind = int(aPart.y + 0.5);
  vRest = position + vec3(0.0, 0.0, -s * uSpineL); vRestN = normal;
  vSkin = aSkin; vTone = aTone; vPart = aPart;
  if (kind == 0) {
    float front = 1.0 - smoothstep(0.0, 0.34, s), inside = aTone.w > 0.0 ? 1.0 : 0.0;
    p = mix(position, aOpen, uGape); n = normalize(mix(normal, aOpenN.xyz, uGape) + 1e-5);
    // The throat works even when it is shut, and heaves when it calls.
    p.xy *= 1.0 + front * (0.10 * uSwell + 0.035 * uGape * sin(uTime * 1.9 - s * 46.0)) * mix(1.0, 0.6, inside);
  } else if (kind == 1) {
    int id = int(aAux.x + 0.5);
    vec4 A = uLobeA[id], B = uLobeB[id];
    float phi = B.x + B.y * position.y;
    vec2 m = lobe_mid(B.x, B.y, position.y) * A.z;
    float x = position.x * B.w, w = A.w * B.w, e = x / w;
    float h = position.z * mix(1.7, 1.0, B.w) + B.z * x * x / w + 1.1 * position.y * e * e * sin(9.0 * position.y - uTime * 0.8 + A.x * 3.0);
    vec3 F = vec3(0.0, 0.0, 1.0), R = vec3(sin(A.x), cos(A.x), 0.0), T = vec3(cos(A.x), -sin(A.x), 0.0);
    vec3 d = cos(phi) * F + sin(phi) * R, up = sin(phi) * F - cos(phi) * R;
    float bend = 2.0 * B.z * e;
    p = R * A.y + F * m.x + R * m.y + T * (x * mix(1.0, 1.0 / sqrt(1.0 + bend * bend), 0.6)) + up * h;
    n = normalize(T * (normal.x - bend * normal.z) + d * normal.y + up * normal.z);
    vRest = vec3(position.x + 60.0 * float(id), position.y * A.z, position.z); vRestN = vec3(0.0, 0.0, 1.0);
  } else if (kind == 2) {
    float u = aPart.z;
    float root = mix(aAux.y, aOpen.x, uGape);
    vec3 a = thread(u, aAux.x, root, aAux.z, aAux.w), b = thread(u + 0.02, aAux.x, root, aAux.z, aAux.w);
    vec3 t = normalize(b - a), sx = normalize(cross(t, vec3(0.31, 0.95, 0.05))), sy = cross(sx, t);
    // Ride the curve of the body rather than its tangent at the root.
    s -= a.z / uSpineL * (1.0 - uFan * 0.7); a.z *= uFan * 0.7;
    vec3 cc; vec4 qq; spine_at(s, cc, qq);
    vec3 at = (uBody * vec4(cc + q_rot(qq, a), 1.0)).xyz;
    // Never thinner than the pixel it lands on; fainter instead, below.
    float r = length(position.xy), least = 0.6 * pixel_at(at);
    p = a + (sx * position.x + sy * position.y) * max(1.0, least / max(r, 1e-3)); n = normalize(sx * position.x + sy * position.y);
    vSkin.x = clamp(r / least, 0.25, 1.0);
    vRest = vec3(position.xy, u * aAux.z); vRestN = vec3(normalize(position.xy), 0.0);
  } else {
    float w = uTime * 1.1 - s * 30.0;
    p = position; p.x += aAux.z * aPart.w * (0.20 + 0.16 * uSwim) * sin(w);
    n = normalize(normal + vec3(0.0, 0.0, 0.30 * aPart.w * cos(w))); vRestN = vec3(1.0, 0.0, 0.0);
  }
  spine_at(s, c, q);
  vP = (uBody * vec4(c + q_rot(q, p), 1.0)).xyz;
  vN = mat3(uBody) * q_rot(q, n);
  vPose = q;
`;

const SURFACE_PARS = /* glsl */`
uniform mat4 uBody;
uniform float uGape, uTime;
/** A ridge every 1 unit of x, gone before it can shimmer. */
float ridges(float x, float sharp, out float keep) { float w = fwidth(x); keep = 1.0 - smoothstep(0.10, 0.36, w); return pow(0.5 + 0.5 * cos(6.2831853 * x), sharp); }
float wear(vec3 r) { return texture(uDetail, vec3(r.xy / 46.0 + r.z / 61.0, D_FLESH)).a * 0.5; }
`;

const SURFACE = /* glsl */`
  int kind = int(vPart.y + 0.5);
  vec3 rn = normalize(vRestN + 1e-5);
  float gum = vSkin.z, bone = vSkin.w;
  Detail a = detail3(vRest / 21.0, rn, D_HIDE), b = detail3(vRest / 5.3, rn, D_HIDE), f = detail3(vRest / 6.1, rn, D_FLESH);
  Detail g = detail3(vRest / 9.0, rn, D_GROWTH), v = detail3(vRest / 17.0, rn, D_VEIN), e = detail3(vRest / 1.45, rn, D_HIDE);
  float hidey = (1.0 - gum) * (1.0 - bone);
  float grow = smoothstep(0.25, 0.75, vTone.x + 0.5 * (a.a - 0.5)) * g.a * hidey;
  vec3 grad = (a.g * 0.85 + b.g * 0.60 + e.g * 0.55) * hidey + f.g * 1.1 * gum + g.g * 1.3 * grow + v.g * 0.35 * vTone.z * hidey;

  if (kind == 0) {
    s.N = tilt(s.N, mat3(uBody) * q_rot(vPose, grad));
    float under = smoothstep(-0.15, -0.85, vRestN.y);
    vec3 hide = mix(vec3(0.013, 0.014, 0.016), vec3(0.046, 0.040, 0.041), under * 0.8);
    hide *= 0.45 + 1.1 * a.a; hide = mix(hide, vec3(0.030, 0.018, 0.022), 0.6 * smoothstep(0.5, 0.9, v.a) * vTone.z);
    hide *= mix(0.55, 1.15, a.h) * mix(0.7, 1.1, b.h);
    hide = mix(hide, vec3(0.082, 0.066, 0.064) * (0.6 + 0.7 * b.h), vTone.y * 0.8);
    hide = mix(hide, mix(vec3(0.014, 0.015, 0.013), vec3(0.115, 0.110, 0.092), g.h), grow);
    // In the mouth. Raw at the lips, nearly black by the time it matters.
    float deep = vTone.w;
    vec3 raw = mix(vec3(0.066, 0.015, 0.018), vec3(0.020, 0.0045, 0.009), smoothstep(0.02, 0.5, deep));
    raw *= 0.35 + 1.1 * f.h; raw = mix(raw, vec3(0.105, 0.066, 0.062), 0.35 * smoothstep(0.62, 0.95, f.a));
    s.albedo = mix(hide, raw, gum);
    float t = vPart.w;
    float grain = detail2(vec2(vRest.x * 0.9 + vRest.y * 0.7, t * 0.22), D_HIDE).h;
    vec3 ivory = mix(vec3(0.050, 0.026, 0.016), vec3(0.30, 0.25, 0.17), smoothstep(0.02, 0.7, t)) * (0.45 + 0.75 * grain) * mix(1.0, 0.5, vTone.z);
    s.albedo = mix(s.albedo, mix(ivory, raw, gum), bone);
    s.inside = mix(vec3(0.20, 0.055, 0.040), vec3(0.42, 0.075, 0.055), gum);
    s.rough = mix(mix(0.62, 0.45, a.h), 0.42, max(gum, bone)) + 0.3 * grow; s.coat = mix(0.55 + 0.45 * (1.0 - a.h), 1.0, gum) * (1.0 - 0.7 * grow);
    s.coat *= 1.0 - 0.75 * bone * (1.0 - gum); s.coatRough = mix(0.34, 0.20, gum);
    // Wet, not lacquered: water sits in the creases and dries off the crowns.
    float dry = hidey * smoothstep(0.30, 0.62, 0.6 * b.h + 0.4 * e.h + 0.35 * (a.a - 0.5));
    s.coat *= 1.0 - 0.88 * dry; s.coatRough += 0.16 * hidey; s.rough += 0.14 * dry; s.albedo *= mix(1.0, 0.65 + 0.7 * e.h, hidey);
    s.ao *= mix(1.0, a.h, 0.35 * hidey) * mix(1.0, 0.45 + 0.75 * b.h, 0.7 * hidey) * mix(1.0, 0.35, bone * smoothstep(0.55, 0.0, t));
    // Something is still alight down there. It beats, and it goes dark as it swallows.
    if (deep > 0.0) {
      float beat = 0.75 + 0.25 * sin(uTime * 2.6) + 0.35 * sin(uTime * 0.7 - deep * 9.0);
      float glow = smoothstep(0.42, 0.98, deep) * uGape * uGape;
      s.emit = mix(vec3(0.30, 0.030, 0.018), vec3(0.62, 0.15, 0.045), smoothstep(0.7, 1.0, deep)) * glow * max(beat, 0.0) * (0.10 + 0.9 * (1.0 - v.a) * f.h * f.h) * (1.0 - 0.9 * bone) * 0.34;
    }
  } else if (kind == 1) {
    float u = vPart.z, t = vPart.w * 2.0 - 1.0; bool face = gl_FrontFacing;
    float keep, k2;
    // The face of it is gilled, like the underside of a mushroom, and crossed
    // near the root by ridges that close on the mouth.
    bool ear = vTone.w < 0.12, fin = vTone.w > 0.4 && vTone.w < 0.6; float gill = fin ? 0.0 : 1.0; float across = vRest.x - 60.0 * floor(vRest.x / 60.0 + 0.5), along = vRest.y;
    float lam = ridges(across / 1.35 + 0.35 * (v.a - 0.5), 1.6, keep);
    float cx = ear ? along / 4.6 - 0.010 * across * across : along / 2.6 - 0.02 * across * across;
    float coch = ridges(cx, 2.0, k2) * (ear ? smoothstep(1.0, 0.75, u) * smoothstep(1.0, 0.7, abs(t)) : smoothstep(0.6, 0.15, u));
    if (ear) lam *= smoothstep(0.42, 0.15, u);
    if (fin) { lam = 0.5; coch = 0.5; }
    // The sheet's own axes, from how its coordinates run across the screen.
    vec3 px = dFdx(vP), py = dFdy(vP); vec2 qx = dFdx(vRest.xy), qy = dFdy(vRest.xy); float dt = qx.x * qy.y - qx.y * qy.x;
    vec3 T = normalize((px * qy.y - py * qx.y) * sign(dt) + 1e-6), W = normalize((py * qx.x - px * qy.x) * sign(dt) + 1e-6);
    vec2 g2 = (a.g.xy * (face ? 0.35 : 1.0) + b.g.xy * 0.35 + v.g.xy * 0.7);
    if (face) g2 += gill * vec2(-sin(6.2831853 * (across / 1.35)) * 0.8 * keep * (ear ? smoothstep(0.42, 0.15, u) : 1.0) * smoothstep(0.02, 0.15, u),
                         -sin(6.2831853 * cx) * (ear ? 1.1 : 0.8) * k2 * (ear ? smoothstep(1.0, 0.75, u) * smoothstep(1.0, 0.7, abs(t)) : smoothstep(0.6, 0.15, u)));
    s.N = tilt(s.N, T * g2.x + W * g2.y);
    vec3 outer = vec3(0.016, 0.016, 0.018) * (0.5 + 1.0 * a.a) * mix(0.6, 1.1, a.h);
    vec3 inner = mix(vec3(0.044, 0.019, 0.024), vec3(0.036, 0.030, 0.034), u) * (0.55 + 0.35 * lam * keep + 0.4 * coch * k2 + 0.25 * (1.0 - keep)) * (0.7 + 0.6 * a.a);
    s.albedo = face ? inner : outer;
    s.albedo = mix(s.albedo, vec3(0.022, 0.006, 0.009), 0.75 * v.a * v.a);
    s.albedo = mix(s.albedo, vec3(0.10, 0.095, 0.08) * g.h, face ? 0.0 : grow);
    s.inside = mix(vec3(0.24, 0.042, 0.028), vec3(0.15, 0.075, 0.062), u) * (1.0 - 0.85 * v.a) * (face ? 0.65 + 0.6 * coch * k2 : 1.0);
    if (face) s.ao *= mix(1.0, 0.42 + 0.75 * lam, keep * 0.8 * (ear ? smoothstep(0.42, 0.15, u) : 1.0)) * mix(1.0, 0.40 + 0.7 * coch, k2 * 0.85);
    s.rough = 0.55; s.coat = face ? 0.75 : 0.5; s.coatRough = 0.32;
    // Holes. Old ones, and more of them toward the edge.
    float worn = smoothstep(0.52, 1.0, max(abs(t), u));
    if (a.a * 0.55 + wear(vRest) < 0.30 * worn * worn) discard;
  } else if (kind == 2) {
    s.N = normalize(dot(vN, s.V) < 0.0 ? -vN : vN);
    // Ringed like a worm, and clear enough at the edges to have something inside.
    float keep, ring = ridges(vRest.z / 0.9 + 0.3 * a.a, 1.5, keep), edge = 1.0 - max(dot(s.N, s.V), 0.0); ring = mix(0.5, ring, keep);
    s.albedo = mix(vec3(0.010, 0.009, 0.011), vec3(0.052, 0.040, 0.038), vTone.y) * (0.5 + ring) * vSkin.x; s.inside = vec3(0.22, 0.09, 0.07) * vSkin.x; s.thin = 0.15 + 0.4 * edge * edge;
    s.ao = mix(1.0, 0.5 + 0.6 * ring, 0.7); s.rough = 0.6; s.coat = 0.45 * vSkin.x; s.coatRough = 0.38;
  } else {
    s.N = tilt(s.N, mat3(uBody) * q_rot(vPose, vec3(0.0, a.g.y + 0.5 * v.g.y, a.g.z + 0.5 * v.g.z) * 0.8));
    s.albedo = vec3(0.016, 0.017, 0.019) * (0.5 + a.a); s.inside = vec3(0.24, 0.085, 0.052) * (1.0 - 0.8 * v.a); s.rough = 0.5;
    if (a.a * 0.6 + wear(vRest) < 0.34 * smoothstep(0.35, 1.0, vPart.w)) discard;
  }
`;

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

const cache = {};
const lod = (name, q) => cache[name] || (cache[name] = buildListener(q).geometry());

export class ListenerView extends CreatureView {
  build(ctx) {
    super.build(ctx);
    this.lighting = BodyLighting.for(this.opts.clouds);
    this.local = new LocalLight(this.lighting);
    this.spine = new Spine({ nodes: NODES, length: L, anchor: 0 });
    this.wake = new Wake(L);
    this.lobes = LOBES.map((P, i) => ({ P, a: new THREE.Vector4(P.a, 0, P.len, P.w), b: new THREE.Vector4(), open: 0, seed: hash2(i, 7, 9) }));
    const u = this.uniforms = {
      ...this.spine.uniforms,
      uBody: { value: this.object3D.matrixWorld },
      uLobeA: { value: this.lobes.map((l) => l.a) }, uLobeB: { value: this.lobes.map((l) => l.b) },
      uTime: { value: 0 }, uGape: { value: 0 }, uFan: { value: 0 }, uSwell: { value: 0 }, uSwim: { value: 0 },
      uViewH: { value: 1080 },
    };
    this.material = skinMaterial({
      lighting: this.lighting, local: this.local, pars: PARS, vertex: VERTEX,
      surfacePars: SURFACE_PARS, surface: SURFACE, uniforms: u,
      defines: { ...this.spine.defines, LOBE_N }, side: THREE.DoubleSide,
    });
    this.lods = { near: lod('near', 0.97), mid: lod('mid', 0.5), far: lod('far', 0.26) };
    this.mesh = new THREE.Mesh(this.lods.near, this.material);
    trackPixels(this.mesh, u.uViewH);
    this.object3D.add(this.mesh);

    this.open = 0.1; this.fan = 0; this.swell = 0; this.swim = 0; this.pitch = 0; this.aim = 0; this.phase = 0;
    this._mouth = new THREE.Vector3();
  }

  step(dt, d, ctx) {
    const c = this.creature, u = this.uniforms, t = ctx.simTime || 0;
    const attention = clamp01(c.attention || 0), gape = clamp01(c.gape || 0), strike = clamp01(c.strike || 0);
    const phase = c.lungePhase || 'idle', going = phase === 'lunge' || phase === 'overrun';
    const still = c.listening || phase === 'hush' ? 1 : 0, speed = c.speed || 0;

    // How open the head is. Quiet means open; so does being about to eat.
    const want = Math.max(still, { ALERT: 0.62, SEARCHING: 0.42, TRACKING: 0.55, COMMITTED: 0.4 }[c.state] ?? 0.10 + 0.25 * attention, gape * 0.9);
    this.open = approach(this.open, want, going ? 4 : 0.55, dt);
    this.fan = approach(this.fan, still, 0.5, dt);
    this.swell = approach(this.swell, c.callActive || phase === 'swell' ? 1 : 0, 0.7, dt);
    this.swim = approach(this.swim, still || going ? 0 : clamp01(0.55 + speed / 40), still || going ? 1.6 : 0.4, dt);
    this.phase = (this.phase + dt * (0.055 + 0.0035 * Math.min(speed, 40)) * this.swim) % 1;

    // Nose up or down: the simulation's word if it has one, else the way it is going.
    const climb = c.velocity ? clamp(Math.atan2(c.velocity.y, Math.max(speed, 4)), -0.5, 0.5) : 0;
    this.pitch = typeof c.pitch === 'number' ? c.pitch : approach(this.pitch, climb, 0.3, dt);
    this.wake.push(c.position, c.heading || 0, this.pitch);
    // The head goes to the sound before the body does.
    const bearing = c.estimate ? shortestAngle(c.heading || 0, c.estimate.bearing) : 0;
    this.aim = approach(this.aim, going ? 0 : clamp(bearing, -0.95, 0.95) * smoothstep(0.02, 0.45, attention), going ? 5 : 0.35, dt);
    this._pose(t, strike, c.heading || 0);

    for (let i = 0; i < LOBE_N; i++) this._lobe(this.lobes[i], t, dt, gape, strike);

    u.uTime.value = t; u.uGape.value = gape; u.uFan.value = this.fan; u.uSwell.value = this.swell * (0.75 + 0.25 * Math.sin(t * 2.1)); u.uSwim.value = this.swim;
    const g = this.lods[this.lodLevel];
    if (this.mesh.geometry !== g) this.mesh.geometry = g;
    this.lighting.sync(ctx.clouds);
    this.local.sync(ctx.clouds, c.position, dt, L * 0.5);
  }

  _pose(t, strike, heading) {
    const sp = this.spine.begin(), n = sp.n, w = this.swim, k = this.wake;
    // Gather until half way, then everything it has.
    const coil = smoothstep(0, 0.45, strike) * (1 - smoothstep(0.5, 0.75, strike));
    const slack = 1 - 0.85 * smoothstep(0.45, 0.8, strike);
    for (let i = 0; i < n; i++) {
      const s = i / (n - 1), neck = 1 - smoothstep(0, 0.3, s), ph = TAU * (s * 1.45 - this.phase);
      k.at(s * L, heading);
      sp.yaw[i] = k.a
        + slack * w * (0.04 + 0.75 * s) * Math.sin(ph)
        + slack * 0.10 * smoothstep(0.55, 0.68, s)               // an old break, healed crooked
        + this.aim * neck
        + coil * 1.15 * Math.sin(TAU * s * 1.35) * (1 - 0.5 * s);
      sp.pitch[i] = k.b
        + slack * w * (0.03 + 0.62 * s) * Math.sin(ph * 0.86 + 1.9)
        + slack * (0.10 * smoothstep(0.55, 1, s) + 0.05 * neck * Math.sin(t * 0.21))
        + coil * 0.35 * Math.sin(TAU * s * 1.1);
      sp.roll[i] = 0.16 * smoothstep(0.5, 0.75, s) + slack * w * 0.10 * Math.sin(TAU * (s * 0.7 - this.phase)) - this.aim * 0.35 * neck;
    }
    sp.solve();
  }

  _lobe(l, t, dt, gape, strike) {
    const P = l.P, b = l.b, sd = l.seed;
    l.a.y = lerp(R_REST(P.s) * (P.is === FIN ? 0.9 : 1), R_OPEN(P.s), gape) - 1.6;
    if (P.is === FIN) {
      // Paddles: a long slow stroke, held out flat when it stops to listen.
      const beat = Math.sin(TAU * this.phase * 2 + (P.a > 0 ? 0 : 0.5) + (P.s > 0.5 ? 2 : 0));
      b.set(lerp(2.15, 1.75, this.fan) + 0.24 * beat * this.swim + 0.45 * smoothstep(0.5, 0.9, strike), 0.35 - 0.3 * beat * this.swim, 0.10, 1);
      return;
    }
    // The side the sound is on opens further, and each one on its own clock.
    const lean = clamp(this.aim * 1.4, -1, 1) * Math.sin(P.a), half = this.open * (1 - this.open) * 4;
    const flick = 0.10 * Math.pow(Math.max(0, Math.sin(t * (0.23 + 0.13 * sd) + sd * 40)), 12) * (1 - this.open);
    const want = clamp01(this.open * (P.is === PLATE ? 1.25 : 1) + 0.28 * lean * half + flick - 0.12 * sd * (1 - this.open));
    l.open = approach(l.open, want, (0.9 + 0.8 * sd) * (strike > 0.4 ? 5 : 1), dt);
    const o = l.open * l.open * (3 - 2 * l.open), G = POSE[P.is];
    const breathe = 0.035 * Math.sin(t * (0.45 + 0.1 * sd) + sd * 20) + 0.012 * this.fan * Math.sin(t * 5.1 + sd * 30);
    let phi = lerp(G.shut - 0.14 * sd, G.wide + 0.10 * (sd - 0.5), o) + breathe;
    let curl = lerp(G.lay - 0.4 * sd, G.curl - 0.15 * sd, o);
    // The strike: past flat, then round whatever is there.
    const flare = smoothstep(0.1, 0.5, strike) * (1 - smoothstep(0.6, 1, strike)), grab = smoothstep(0.6, 1, strike), near = P.is === PLATE;
    phi += 0.36 * flare - 0.42 * grab * (near ? 0.6 : 1) + 0.26 * gape * (near ? 1 : 0.5); curl += 0.3 * flare - 0.75 * grab * (near ? 0.4 : 1);
    b.set(phi, curl, lerp(-0.10, G.cup, o) + 0.15 * grab, lerp(G.fold, 1, o));
  }

  /** The centre of the lips, world space. Within 6 m of `creature.position` always. */
  mouth(out = this._mouth) { this.spine.at(0, 0, 0, 0, out); return out.applyMatrix4(this.object3D.matrixWorld); }

  /** Geometry is shared by every Listener there will ever be. Only the material is ours. */
  dispose() { if (this.material) this.material.dispose(); }
}

/** For the simulation, the tests and anything placing a camera. */
export const LISTENER_BODY = {
  length: L, throatDepth: THROAT_DEPTH, lobes: LOBE_N, filaments: FILAMENTS,
  /** Radius of the open mouth at the lips, metres. */
  mouthRadius: (gape) => lerp(3.4, 24, clamp01(gape || 0)),
};
