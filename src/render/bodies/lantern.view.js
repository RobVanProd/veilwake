// The Lantern's body. Contract 10.2.
//
//   views.register('Lantern', (c, o) => new LanternView(c, o));
//
// What you see is a ring of lights: nine to twenty comb-jelly bells with
// something bright alive in each, strung together with beaded threads finer than
// anything that size should be, and slow waves of light going round it. It is the
// loveliest thing out there and it is meant to be.
//
// What it is, is one animal, in the middle, in the dark. Each bell hangs from the
// end of a jointed limb two hundred and thirty metres long, and all the limbs go
// back to the same place. While it is lit nobody looks there. When the lights go
// out, one at a time, the bells furl on their stalks, the ring closes and the
// knees come up, and what was holding the lights is a shape against the cloud
// with you inside it.
//
// The hide is as near to black as hide gets; a lamp turned on it finds nothing.
// Except the eyes. They have a mirror at the back of them.
//
// `flash` is the one time anybody sees the animal: three quarters of a second of
// its own current, bright enough to show the bones, and what it has eaten.
//
// Read, never written: `position`, `heading`, `attention`, `lures[]` (angle,
// yOff, level), `ringRadius`, `pulse`; and `flash`, which is optional and means 0
// when absent.

import * as THREE from 'three';
import { CreatureView } from '../creatures.js';
import { clamp01, lerp, smoothstep, approach, TAU } from '../../core/math.js';
import { BodyLighting, LocalLight, skinMaterial, trackPixels, PIXEL_GLSL } from './skin.js';
import { Mesh, curve } from './forms.js';
import { noise3, fbm3, hash2 } from './detail.js';

/** Twenty is the contract's ceiling on elements. */
const MAXN = 20;
/** A limb, shoulder to fingertip, metres. It bends; past this it has to stretch. */
const LIMB = 236;
/** How far below the fingertip a bell hangs. */
const HANG = 17;

const KIND = { MANTLE: 0, EYE: 1, VEIL: 2, WEB: 3, LIMB: 4, BELL: 5, TENTACLE: 6, STRAND: 7, STOLON: 8 };

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

/** The hood, from the crown the limbs grow out of to the tip. Height, radius. */
const HOOD = curve([[-13, 7.5], [-6, 9.0], [2, 8.2], [10, 11.2], [19, 14.6], [27, 14.8], [36, 12.2], [46, 10.6], [56, 7.6], [66, 4.6], [76, 2.2], [84, 0.1]]);
const HOOD_LO = -13, HOOD_HI = 84;
/** Which way it is facing is +z. Angle off that, height, radius. Not a pair. */
const EYES = [{ a: 0.50, y: 17.0, r: 6.6, tilt: 0.42 }, { a: -0.56, y: 19.6, r: 5.2, tilt: 0.62 }];

function hood(y, a) {
  const x = Math.sin(a), z = Math.cos(a), R = HOOD(y);
  let h = 0, groove = 0;
  // Hangs in folds, like wet cloth on something.
  const f = Math.pow(1 - Math.abs(Math.sin(a * 7 + 1.4 * fbm3(x * 1.2, y * 0.05, z * 1.2, 401, 3))), 2.2) * smoothstep(-14, 2, y) * smoothstep(82, 50, y);
  h -= f * 1.5; groove += f;
  h += 3.6 * fbm3(x * 1.6, y * 0.045, z * 1.6, 407, 4) * Math.min(1, R / 8);
  // A brow over the eyes, a keel up the back.
  h += 4.2 * Math.exp(-Math.pow((y - 27.5 - 1.5 * z + 2.5 * x) / 3.0, 2)) * smoothstep(0.1, 0.8, z);
  h += 2.4 * Math.exp(-Math.pow((Math.abs(a) - Math.PI) / 0.22, 2)) * smoothstep(-6, 12, y) * smoothstep(64, 45, y);
  for (const e of EYES) {
    let da = a - e.a; if (da > Math.PI) da -= TAU; if (da < -Math.PI) da += TAU;
    const ct = Math.cos(e.tilt * Math.sign(e.a)), st = Math.sin(e.tilt * Math.sign(e.a)), px = da * R * ct + (y - e.y) * st, py = (y - e.y) * ct - da * R * st;
    const d = Math.hypot(px, py / 0.62) / e.r;
    h -= 2.0 * Math.exp(-Math.pow(d / 1.0, 4)); h += (py > 0 ? 3.0 : 1.3) * Math.exp(-Math.pow((d - 1.36) / 0.26, 2)); groove += 0.9 * Math.exp(-Math.pow((d - 1.05) / 0.2, 2));
  }
  return { r: Math.max(0.1, R + h), groove: clamp01(groove) };
}

/** The part there is one of. */
export function buildLanternBody(q = 1) {
  const m = new Mesh(1), N = (n, least = 3) => Math.max(least, Math.round(n * q));
  m.sheet({ nu: N(56), nv: N(48) & ~1, wrap: true, flip: true, vert(u, v, o) {
    const y = lerp(HOOD_LO, HOOD_HI, u), a = v * TAU, k = hood(y, a > Math.PI ? a - TAU : a);
    // Leans back, and the tip has flopped.
    const flop = smoothstep(44, 84, y);
    o.p = [Math.sin(a) * k.r * 1.06 + 5 * flop * flop, y - 20 * flop * flop, Math.cos(a) * k.r - 0.10 * Math.max(0, y) - 22 * flop * flop];
    o.kind = KIND.MANTLE; o.u = u; o.v = v; o.skin = [1 - 0.6 * k.groove, 0.25, 0, 0]; o.tone = [0, 0, 1, 0]; o.aux[0] = y;
  } });
  // Flush with the hide and slanted, like something that lives behind glass. A
  // ball in a socket is a face, and a face is company.
  EYES.forEach((e, id) => {
    const k = hood(e.y, e.a), x = Math.sin(e.a), z = Math.cos(e.a), C = [x * (k.r - 0.5) * 1.06, e.y, z * (k.r - 0.5) - 0.1 * e.y];
    const sg = Math.sign(e.a), ct = Math.cos(e.tilt * sg), st = Math.sin(e.tilt * sg);
    m.sheet({ nu: N(10), nv: N(28) & ~1, wrap: true, vert(u, v, o) {
      const p = v * TAU, dome = 1.9 * (1 - u * u) - 1.1 * u * u;
      // An almond, blunt end inward.
      const ex = Math.cos(p) * u * e.r, ey = Math.sin(p) * u * e.r * 0.56 * (1 - 0.30 * Math.cos(p) * sg);
      const sx = ex * ct - ey * st, sy = ex * st + ey * ct;
      o.p = [C[0] + x * dome + z * sx, C[1] + sy, C[2] + z * dome - x * sx];
      o.kind = KIND.EYE; o.u = u; o.v = v; o.aux = [x, 0.02, z, id]; o.skin = [1 - 0.85 * smoothstep(0.55, 1, u), 0, 0, 0];
    } });
  });
  // It is wearing something. It is not: that is more of it.
  for (let k = 0; k < 7; k++) {
    const r1 = hash2(k, 1, 441), r2 = hash2(k, 2, 441), a = Math.PI + (k - 3) * 0.52 + 0.2 * (r1 - 0.5), y0 = lerp(24, 40, r2), len = lerp(38, 74, r1);
    m.sheet({ nu: N(24), nv: N(5), vert(u, v, o) {
      const t = v * 2 - 1, w = 6.5 * (1 - 0.8 * u * u) * (1 - 0.55 * Math.abs(noise3(u * 11, t > 0 ? 1 : 3, k, 443)) - 0.35 * Math.abs(noise3(u * 37, t > 0 ? 2 : 5, k, 444)));
      const y = y0 - len * u, R = HOOD(Math.max(y, -4)) * (1 - 0.25 * smoothstep(0, -30, y)) + 0.8 + 5.5 * Math.sin(Math.min(u * 2.2, 1.57)) + 0.9 * Math.sin(t * 5 + u * 11);
      o.p = [Math.sin(a) * R * 1.06 + Math.cos(a) * t * w, y, Math.cos(a) * R - Math.sin(a) * t * w - 0.1 * Math.max(0, y)];
      o.kind = KIND.VEIL; o.u = u; o.v = v; o.aux = [a, len * 0.5, r1, r2]; o.skin = [0.4 + 0.6 * smoothstep(0, 0.3, u), 0.7, 0, 0]; o.tone = [0, 0, 1, 0];
    } });
  }
  // What hangs down out of the middle.
  const VEILS = 9;
  for (let k = 0; k < VEILS; k++) {
    const r1 = hash2(k, 1, 451), r2 = hash2(k, 2, 451), a = (k + 0.5 * r1) / VEILS * TAU, len = lerp(44, 96, r2), wid = lerp(3, 7.5, r1);
    m.sheet({ nu: N(34), nv: N(6), vert(u, v, o) {
      const t = v * 2 - 1, tear = 1 - 0.55 * Math.abs(noise3(u * 9, t > 0 ? 1 : 4, k, 457)) - 0.4 * Math.abs(noise3(u * 31, t > 0 ? 2 : 5, k, 458));
      const w = wid * tear * (1 - 0.85 * u * u) * smoothstep(-0.12, 0.10, u), R = 5.5 * (1 - 0.6 * u);
      const h = 1.1 * Math.sin(t * 6 + u * 13) * smoothstep(0, 0.2, u);
      o.p = [Math.sin(a) * (R + h) + Math.cos(a) * t * w, -9 - len * u, Math.cos(a) * (R + h) - Math.sin(a) * t * w];
      o.kind = KIND.VEIL; o.u = u; o.v = v; o.aux = [a, len, r1, r2]; o.skin = [0.3 + 0.7 * smoothstep(0, 0.2, u), 0.8, 0, 0]; o.tone = [0, 0, 1, 0];
    } });
  }
  // The web between the limbs. Its corners are found in the shader.
  m.sheet({ nu: N(9), nv: N(140, 60), vert(u, v, o) {
    o.p = [0, 0, 0]; o.kind = KIND.WEB; o.u = u; o.v = v; o.aux[0] = v; o.skin = [0.5 + 0.5 * u, 0.7, 0, 0]; o.tone = [0, 0, 1, 0];
  } });
  return m;
}

/** Limb, bell and tentacles. Drawn once per light. */
export function buildLure(q = 1) {
  const m = new Mesh(1), N = (n, least = 3) => Math.max(least, Math.round(n * q));
  const girth = curve([[0, 4.2], [0.10, 3.1], [0.19, 2.6], [0.24, 3.1], [0.30, 2.1], [0.43, 1.9], [0.49, 2.7], [0.55, 1.7], [0.72, 1.25], [0.78, 1.75], [0.84, 1.0], [0.97, 0.55], [1, 0.3]]);
  m.sheet({ nu: N(56, 18), nv: q > 0.7 ? 7 : q > 0.35 ? 5 : 3, wrap: true, vert(u, v, o) {
    const a = v * TAU, r = girth(u) * (1 + 0.16 * noise3(u * 40, Math.cos(a), Math.sin(a), 471));
    o.p = [Math.cos(a) * r, Math.sin(a) * r, 0]; o.kind = KIND.LIMB; o.u = u; o.v = v; o.skin = [0.75 + 0.25 * Math.sin(a), 0.2, 0, 0]; o.tone = [0, 0, 1, 0];
  } });
  // Skin that has come loose along it and hangs.
  m.sheet({ nu: N(52, 16), nv: q > 0.7 ? 2 : 1, vert(u, v, o) {
    const x = lerp(0.20, 0.93, u), tear = Math.max(0, 0.5 + 0.9 * fbm3(u * 11, 1, 1, 477, 2)) * (0.45 + 0.55 * Math.abs(noise3(u * 60, 2, 1, 478)));
    o.p = [0, -girth(x) * 0.55 - v * 14 * tear * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.05)), 0.6), 0]; o.aux[1] = 2; o.aux[2] = v;
    o.kind = KIND.LIMB; o.u = x; o.v = v; o.skin = [0.6 + 0.4 * v, 0.9, 0, 0]; o.tone = [0, 0, 1, 0];
  } });
  // Hooks along the underside, past the second joint. For holding on with.
  if (q > 0.35) for (let k = 0; k < 11; k++) {
    const u0 = 0.50 + 0.46 * (k + 0.4 * hash2(k, 1, 473)) / 11, len = lerp(7.5, 2.6, k / 10) * (0.8 + 0.5 * hash2(k, 2, 473)), sg = (k & 1 ? 1 : -1) * 0.5;
    m.sheet({ nu: 3, nv: 3, wrap: true, vert(t, v, o) {
      const a = v * TAU, w = 0.42 * (1 - t) * len / 5;
      o.p = [Math.cos(a) * w + sg * len * t * 0.5, Math.sin(a) * w * 0.4 - girth(u0) * 0.7 - len * t, 0]; o.aux[0] = Math.sin(a) * w + len * t * t * 0.55;
      o.kind = KIND.LIMB; o.u = u0; o.v = t; o.aux[1] = 1; o.skin = [0.6 + 0.4 * t, 0, 0, 1];
    } });
  }
  // The bell. Authored open; furling is the shader's business.
  const prof = curve([[0, 0.05], [0.10, 0.44], [0.24, 0.74], [0.42, 0.95], [0.60, 1.0], [0.78, 0.96], [0.90, 1.02], [1, 1.10]]);
  const nv = N(32, 16) & ~3;
  m.sheet({ nu: N(15, 7), nv, wrap: true, flip: true, vert(u, v, o) {
    const a = v * TAU, comb = Math.pow(0.5 + 0.5 * Math.cos(a * 8), 3), lap = 0.5 + 0.5 * Math.cos(a * 16);
    const r = prof(u) * (1 + 0.035 * comb * Math.sin(u * Math.PI)), y = 1 - Math.pow(u, 1.25) * 2 - 0.16 * lap * smoothstep(0.86, 1, u);
    o.p = [Math.cos(a) * r, y, Math.sin(a) * r]; o.kind = KIND.BELL; o.u = u; o.v = v; o.aux[0] = comb;
  } });
  const T = q > 0.7 ? 11 : q > 0.35 ? 8 : 5;
  for (let k = 0; k < T; k++) {
    const r1 = hash2(k, 1, 481), r2 = hash2(k, 2, 481);
    m.sheet({ nu: N(14, 5), nv: 1, vert(u, v, o) {
      o.p = [v * 2 - 1, 0, 0]; o.kind = KIND.TENTACLE; o.u = u; o.v = v; o.aux = [(k + 0.4 * r1) / T * TAU, lerp(20, 78, r2 * r2), r1, r2];
    } });
  }
  return m;
}

/** The thread round the ring, and everything hanging off it. */
export function buildGarland(q = 1) {
  const m = new Mesh(1), S = Math.round(330 * q);
  m.sheet({ nu: Math.round(320 * q), nv: 1, vert(u, v, o) { o.p = [v * 2 - 1, 0, 0]; o.kind = KIND.STOLON; o.u = u; o.v = v; } });
  for (let k = 0; k < S; k++) {
    const r1 = hash2(k, 1, 491), r2 = hash2(k, 2, 491);
    m.sheet({ nu: q > 0.7 ? 8 : 5, nv: 1, vert(u, v, o) {
      o.p = [v * 2 - 1, 0, 0]; o.kind = KIND.STRAND; o.u = u; o.v = v; o.aux = [(k + 0.7 * r1) / S, lerp(6, 46, r2 * r2) * (r1 > 0.93 ? 1.8 : 1), r1, r2];
    } });
  }
  return m;
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const PARS = /* glsl */`
in vec4 aPart; in vec4 aAux; in vec4 aSkin; in vec4 aTone;
uniform mat4 uBody;            // creature position; world axes
uniform vec4 uPose;            // body orientation
uniform vec4 uLure[MAXN];      // from the body, metres; light 0..1
uniform vec4 uLureB[MAXN];     // furled 0..1, spark, seed, knee height
uniform vec4 uRing[MAXN + 1];  // the same lights in order round the ring
uniform vec4 uRingB[MAXN + 1]; // x azimuth, y knee height, z distance out
uniform int uCount;
uniform vec2 uFace;            // which way it is looking, x and z
uniform float uTime, uBeat, uFlash, uSway;
out vec4 vGlow;                // light here, spark, distance along, coverage
flat out vec4 vCore;           // the organ in this bell: world position, light
${PIXEL_GLSL}
const vec3 UP = vec3(0.0, 1.0, 0.0);

/** Shoulder, hip, knee, wrist, fingertip. */
vec3 knot(int k, vec3 base, vec3 dir, float c, float dy, float h) {
  if (k <= 0) return base;
  if (k == 1) return base + dir * (0.23 * c) + UP * (0.05 * h + 0.10 * dy);
  if (k == 2) return base + dir * (0.45 * c) + UP * (1.00 * h + 0.35 * dy);
  if (k == 3) return base + dir * (0.80 * c) + UP * (0.62 * h + 0.80 * dy);
  return base + dir * c + UP * dy;
}
vec3 bone(float t, vec3 base, vec3 dir, float c, float dy, float h) {
  // Joints sit where the girth says they do.
  float x = t < 0.22 ? t / 0.22 : t < 0.49 ? 1.0 + (t - 0.22) / 0.27 : t < 0.78 ? 2.0 + (t - 0.49) / 0.29 : 3.0 + (t - 0.78) / 0.22;
  x = clamp(x, 0.0, 4.0); int i = min(int(x), 3);
  return mix(knot(i, base, dir, c, dy, h), knot(i + 1, base, dir, c, dy, h), x - float(i));
}
vec3 limb(float t, vec3 lure, float h, float seed) {
  vec3 flat3 = vec3(lure.x, 0.0, lure.z); float far = max(length(flat3), 1.0); vec3 dir = flat3 / far;
  vec3 base = dir * 6.0 + UP * -9.0; float c = far - 6.0, dy = lure.y + ${HANG.toFixed(1)} + 9.0;
  vec3 p = 0.25 * bone(t - 0.035, base, dir, c, dy, h) + 0.5 * bone(t, base, dir, c, dy, h) + 0.25 * bone(t + 0.035, base, dir, c, dy, h);
  vec3 side = cross(UP, dir);
  // It keeps them out of its own light.
  float off = atan(dir.x * uFace.y - dir.z * uFace.x, dir.x * uFace.x + dir.z * uFace.y);
  p += side * 30.0 * tanh(off / 0.12) * exp(-off * off / 0.30) * smoothstep(0.0, 0.22, t) * smoothstep(1.0, 0.45, t);
  // No two of them bend in the same place.
  p += (dir * 11.0 * sin(seed * 57.0) + side * 9.0 * sin(seed * 91.0)) * smoothstep(0.12, 0.42, t) * smoothstep(0.86, 0.5, t);
  float s = sin(uTime * 0.31 + seed * 40.0) + 0.5 * sin(uTime * 0.53 + seed * 17.0 + t * 4.0);
  p += side * (s * 5.0 + 7.0 * (seed - 0.5)) * sin(3.14159 * t) + UP * 1.6 * sin(uTime * 0.4 + seed * 9.0 + t * 5.0) * sin(3.14159 * t);
  // Current makes it clench.
  p += (side * sin(uTime * 71.0 + t * 23.0) + UP * sin(uTime * 83.0 + t * 19.0)) * uFlash * 1.1 * sin(3.14159 * t);
  return p;
}
/** A point on the thread between one light and the next. Also the light there. */
vec3 garland(float g, out float lit, out float along) {
  float n = float(uCount), x = fract(g) * n; int i = min(int(x), uCount - 1); float f = x - float(i);
  vec4 a = uRing[i], b = uRing[i + 1]; float A = uRingB[i].x, B = uRingB[i + 1].x; if (B < A) B += 6.2831853;
  float az = mix(A, B, f), ra = length(a.xz), rb = length(b.xz), span = length(b.xyz - a.xyz);
  vec3 p = vec3(sin(az) * mix(ra, rb, f), mix(a.y, b.y, f), cos(az) * mix(ra, rb, f));
  p.y += ${(HANG * 0.62).toFixed(1)} - 4.0 * f * (1.0 - f) * (0.10 * span + 5.0);
  lit = mix(a.w, b.w, smoothstep(0.0, 1.0, f)) * (0.55 + 0.45 * abs(2.0 * f - 1.0)); along = (float(i) + f) / n;
  return p;
}
/** Something thin, square to the eye, and never thinner than its pixel. */
vec3 ribbon(vec3 p, vec3 t, float side, float w, out float cover, out vec3 n) {
  vec3 P = (uBody * vec4(p, 1.0)).xyz, V = normalize(cameraPosition - P);
  vec3 s = normalize(cross(t, V) + 1e-5); float least = 0.55 * pixel_at(P), W = max(w, least);
  cover = clamp(w / least, 0.0, 1.0); n = normalize(V + s * side * 0.8);
  return P + s * side * W;
}
`;

const VERTEX = /* glsl */`
  int kind = int(aPart.y + 0.5), id = gl_InstanceID; float u = aPart.z;
  vec3 p = position, n = normal; vPose = vec4(0.0, 0.0, 0.0, 1.0);
  vRest = position; vRestN = normal; vSkin = aSkin; vTone = aTone; vPart = aPart; vGlow = vec4(0.0, 0.0, 0.0, 1.0); vCore = vec4(0.0);
  if (kind <= 2) {
    float y = p.y;
    if (kind == 0 && aTone.w > 0.5) { float w = sin(uTime * 0.7 - abs(aAux.y) * 2.0) * abs(aAux.y); p.y += 7.0 * w; p.z += 3.0 * w; }
    if (kind == 2) {
      float g = u * u * aAux.y * 0.16;
      p.x += g * sin(uTime * 0.33 + aAux.z * 30.0 - u * 3.5); p.z += g * cos(uTime * 0.27 + aAux.w * 30.0 - u * 3.0);
    }
    // It breathes, and what is above the crown follows what is below it late.
    if (kind == 0) p.xz *= 1.0 + 0.035 * sin(uTime * 0.5 - y * 0.05);
    p.x += 0.0016 * y * y * uSway * sin(uTime * 0.23);
    p = q_rot(uPose, p); n = q_rot(uPose, n); vPose = uPose;
    vP = (uBody * vec4(p, 1.0)).xyz; vN = n;
    if (kind == 1) vCore = vec4(q_rot(uPose, normalize(aAux.xyz)), aAux.w);
  } else if (kind == 3) {
    float cn = float(uCount), x = min(aAux.x * cn, cn - 1e-3); int i = int(x); float f = x - float(i);
    vec4 a = uRing[i], b = uRing[i + 1]; float t = u * 0.27, d = 0.012;
    vec3 a0 = limb(t, a.xyz, uRingB[i].y, uRingB[i].z), b0 = limb(t, b.xyz, uRingB[i + 1].y, uRingB[i + 1].z);
    vec3 a1 = limb(t + d, a.xyz, uRingB[i].y, uRingB[i].z), b1 = limb(t + d, b.xyz, uRingB[i + 1].y, uRingB[i + 1].z);
    float gap = length(b0 - a0), sag = 4.0 * f * (1.0 - f);
    vec3 c0 = mix(a0, b0, f), c1 = mix(a1, b1, f), hub = vec3(0.0, -9.0, 0.0);
    // Scalloped: tight between the limbs, long along them.
    c0 = mix(c0, hub, 0.42 * sag * u); c1 = mix(c1, hub, 0.42 * sag * u);
    float drop = sag * gap * 0.16 * u + sag * 2.0 * u * sin(uTime * 0.6 + float(i) * 2.0 + u * 5.0);
    p = c0 - UP * (drop + 0.6); n = normalize(cross(normalize(b0 - a0 + 1e-4), normalize(c1 - c0 + 1e-4)) + 1e-5); if (n.y < 0.0) n = -n;
    n = normalize(n + normalize(b0 - a0 + 1e-4) * (f - 0.5) * 0.9 * u);
    vRest = vec3(aAux.x * 220.0, u * 50.0, 0.0); vRestN = vec3(0.0, 0.0, 1.0); vGlow = vec4(0.0, 0.0, f, 1.0);
    vP = (uBody * vec4(p, 1.0)).xyz; vN = n;
  } else if (kind == 4) {
    vec4 A = uLure[id], B = uLureB[id];
    vec3 c = limb(u, A.xyz, B.w, B.z), c1 = limb(u + 0.012, A.xyz, B.w, B.z), t = normalize(c1 - c + 1e-4);
    vec3 sx = normalize(cross(t, UP) + 1e-4), sy = cross(sx, t);
    vec3 P = (uBody * vec4(c, 1.0)).xyz;
    // A limb the ring has pulled past its length is a thinner limb.
    float thin = min(1.0, sqrt(260.0 / max(length(A.xyz), 1.0)));
    float k = max(thin, aAux.y > 0.5 ? 0.0 : 0.7 * pixel_at(P) / max(length(position.xy), 0.2));
    p = c + (sx * position.x + sy * position.y) * k + t * aAux.x; if (aAux.y > 1.5) { float w = uTime * 0.8 + u * 31.0 + B.z * 30.0; p += sx * aAux.z * (2.2 * sin(w) + 1.3 * sin(w * 1.7)); }
    n = aAux.y > 1.5 ? normalize(sx + t * 0.35 * cos(u * 90.0) + sy * 0.2) : aAux.y > 0.5 ? normalize(sx * normal.x + sy * normal.y + t * normal.z + 1e-4) : normalize(sx * position.x + sy * position.y);
    vRest = vec3(position.xy * 1.0, u * ${LIMB.toFixed(1)}); vRestN = vec3(normalize(position.xy + 1e-4), 0.0);
    vCore = vec4((uBody * vec4(A.xyz, 1.0)).xyz, A.w); vGlow = vec4(A.w, B.y, u, B.z);
    vP = (uBody * vec4(p, 1.0)).xyz; vN = n;
  } else if (kind == 5) {
    vec4 A = uLure[id], B = uLureB[id]; float furl = B.x, s = B.z;
    // Jets, one bell after another round the ring.
    float beat = sin(uBeat + s * 6.28), rim = smoothstep(0.35, 1.0, u);
    float R = 8.6 * (0.92 + 0.16 * s), H = 9.6 + 1.0 * beat * (1.0 - furl);
    float open = mix(1.0 - 0.16 * beat * rim, mix(0.30, 0.16, rim), furl);
    float pleat = 1.0 + furl * 0.45 * cos(aPart.w * 6.2831853 * 8.0) * rim;
    p = vec3(position.x * R * open * pleat, position.y * H * mix(1.0, 1.28, furl), position.z * R * open * pleat);
    n = normalize(vec3(normal.x / (R * open), normal.y / H, normal.z / (R * open)) + 1e-5);
    vec2 lean = 0.12 * vec2(sin(uTime * 0.41 + s * 20.0), cos(uTime * 0.37 + s * 31.0)); p.xz += lean * (p.y - H);
    p += A.xyz + UP * mix(4.0, 1.0, furl);
    vCore = vec4((uBody * vec4(A.xyz + vec3(-lean.x * 8.0, 2.4, -lean.y * 8.0), 1.0)).xyz, A.w);
    vGlow = vec4(furl, B.y, s, 1.0); vRest = position * 9.0;
    vP = (uBody * vec4(p, 1.0)).xyz; vN = n;
  } else {
    vec3 a, b; float lit, along, w; vec3 nn;
    if (kind == 6) {
      vec4 A = uLure[id], B = uLureB[id]; float furl = B.x, L = aAux.y * (1.0 - 0.55 * furl), az = aAux.x + B.z * 6.0;
      #define TENT(U) (A.xyz + vec3(sin(az), 0.0, cos(az)) * (mix(8.2, 1.8, furl) * (1.0 - 0.3 * (U)) + 1.2 * sin(uTime * 0.6 + aAux.z * 20.0 - (U) * 5.0) * (U) * 3.0) + UP * (mix(-6.0, -9.0, furl) - L * (U)) + vec3(cos(az), 0.0, -sin(az)) * 3.6 * (U) * sin(uTime * 0.43 + aAux.w * 20.0 - (U) * 7.0))
      a = TENT(u); b = TENT(u + 0.03); lit = A.w * exp(-u * 2.2); along = u * L; w = mix(0.34, 0.07, u);
      vGlow = vec4(lit, B.y, along, 1.0);
    } else {
      float g = kind == 8 ? u : aAux.x; a = garland(g, lit, along); b = garland(g + 0.0015, lit, along);
      a = garland(g, lit, along); float wave = pow(0.5 + 0.5 * cos(6.2831853 * 3.0 * along - uBeat), 6.0);
      w = 0.30;
      if (kind == 7) {
        vec3 top = a; float L = aAux.y, sw = 0.5 + aAux.z;
        #define HANGS(U) (top + UP * (-L * (U)) + vec3(sin(uTime * 0.5 * sw + aAux.w * 40.0 - (U) * 4.0), 0.0, cos(uTime * 0.4 * sw + aAux.z * 40.0 - (U) * 3.0)) * L * 0.10 * (U))
        a = HANGS(u); b = HANGS(u + 0.05); lit *= 1.0 - 0.75 * u; w = mix(0.16, 0.05, u); along = u * L;
      } else along *= 900.0;
      vGlow = vec4(lit * (0.25 + 1.6 * wave), 0.0, along, 1.0);
    }
    float cover; vP = ribbon(a, normalize(b - a), aPart.w * 2.0 - 1.0, w, cover, nn); vN = nn; vGlow.w = cover;
    vRest = vec3(aPart.w, along, 0.0); vRestN = vec3(0.0, 0.0, 1.0);
  }
`;

const SURFACE_PARS = /* glsl */`
in vec4 vGlow; flat in vec4 vCore;
uniform vec4 uPose;
uniform float uTime, uFlash, uBeat, uLit;
const vec3 CYAN = vec3(0.17, 0.80, 0.90), PALE = vec3(0.62, 1.0, 0.94), SPARK = vec3(0.62, 0.72, 1.0);

/**
 * What is behind, near enough. The real thing is not drawn yet. The probe has
 * already counted the haze between here and the eye, and the march is about to
 * count it again, hence not all of it.
 */
vec3 behind(vec3 rd) { return env_radiance(uEnvFromWorld * rd, 0.30) * 0.5; }
vec3 spectrum(float x) { return 0.5 + 0.5 * cos(6.2831853 * (x + vec3(0.0, 0.33, 0.67))); }
float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
/** Current crawling along something: a thin bright line that will not stay put. */
float arcs(float along, float across, float t) {
  float k = floor(t * 24.0), s = 0.0;
  for (int i = 0; i < 2; i++) {
    float o = float(i) * 17.0 + k, x = along * 0.055;
    float w = sin(x * 3.1 + hash1(o) * 40.0) * 0.5 + sin(x * 7.7 + hash1(o + 3.0) * 40.0) * 0.3 + sin(x * 19.0 + hash1(o + 7.0) * 40.0) * 0.16;
    s += exp(-abs(across - w) * 9.0);
  }
  return s;
}
float box(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }
/** Somebody else's ship. */
float swallowed(vec3 p) {
  p = (p - vec3(0.5, 39.0, -4.0)) / 1.25; float c = 0.93, s = 0.36; p.xy = mat2(c, s, -s, c) * p.xy; p.yz = mat2(0.94, 0.34, -0.34, 0.94) * p.yz;
  vec3 h = p; h.xz *= 1.0 + 0.045 * max(p.y, 0.0);
  float d = box(h, vec3(1.7, 7.4, 1.25)) - 0.5;
  vec3 w = p; w.x = abs(w.x); d = min(d, box(w - vec3(4.0, -2.6 - 0.35 * w.x, 0.0), vec3(3.4, 1.7, 0.22)) - 0.1);
  d = min(d, box(w - vec3(3.0, -5.2, 0.0), vec3(0.95, 2.6, 0.95)) - 0.4);
  return d;
}
/** Through the hide, while the current is on. */
vec3 xray(vec3 p, vec3 rd, float t0) {
  // The hood, near enough, for where to stop.
  vec3 c = vec3(0.0, 28.0, -4.0), r = vec3(15.0, 48.0, 14.5), o = (p - c) / r, d = rd / r;
  float A = dot(d, d), B = dot(o, d), C = dot(o, o) - 1.0, D = B * B - A * C, far = D > 0.0 ? (-B + sqrt(D)) / A : 8.0;
  far = clamp(far, 6.0, 40.0); float dt = far / 20.0, T = 1.0; vec3 sum = vec3(0.0);
  for (int i = 0; i < 20; i++) {
    vec3 q = p + rd * dt * (float(i) + t0);
    // Bones: a pen up the back and hoops off it, a little wrong.
    float R = length(q.xz - vec2(0.0, -3.5)), a = atan(q.x, q.z + 3.5);
    float hoop = abs(mod(q.y + 1.6 * abs(a) + 0.6 * sin(q.y), 5.2) - 2.6);
    float bones = smoothstep(0.95, 0.35, length(vec2(hoop, (R - 8.6) * 0.8))) * smoothstep(66.0, 54.0, q.y) * smoothstep(25.0, 29.0, q.y);
    bones = max(bones, smoothstep(1.5, 0.7, length(q.xz - vec2(0.0, -10.0 - 0.06 * q.y))));
    float ship = smoothstep(0.5, -0.1, swallowed(q) * 1.25);
    float gut = exp(-dot((q - vec3(0.5, 38.0, -4.0)) / vec3(9.0, 15.0, 9.0), (q - vec3(0.5, 38.0, -4.0)) / vec3(9.0, 15.0, 9.0)));
    float hearts = exp(-dot(q - vec3(0.0, 2.0, -3.0), q - vec3(0.0, 2.0, -3.0)) / 14.0);
    vec3 e = mix(vec3(0.10, 0.26, 0.46), vec3(1.10, 0.52, 0.24), clamp(gut * 1.3, 0.0, 1.0)) * (0.30 + 2.0 * gut) + vec3(1.0, 0.16, 0.08) * hearts * 2.4;
    float occ = max(ship, bones * 0.55);
    sum += T * e * (1.0 - occ) * dt * 0.075; T *= exp(-dt * (0.02 + 1.6 * bones * 0.55 + 6.0 * ship));
  }
  return sum;
}
`;

const SURFACE = /* glsl */`
  int kind = int(vPart.y + 0.5); float u = vPart.z; vec3 rd = -s.V;
  // Limbs, web and threads are bent into place after their winding is decided.
  if (kind == 3 || kind == 4 || kind >= 6) s.N = normalize(dot(vN, s.V) < 0.0 ? -vN : vN);
  if (kind <= 4 && kind != 1) {
    // Velvet. What reaches it stays there.
    vec3 rn = normalize(vRestN + 1e-5); bool web = kind == 3;
    Detail a, v;
    if (web) { a = detail2(vRest.xy / 21.0, D_HIDE); v = detail2(vRest.xy / 34.0, D_VEIN); }
    else { a = detail3(vRest / 17.0, rn, D_HIDE); v = detail3(vRest / 26.0, rn, D_VEIN); }
    if (kind == 4) s.N = bump(s.N, vP, 0.3 * a.h * (1.0 - smoothstep(0.05, 0.35, length(dFdx(vP))))); else if (!web) s.N = tilt(s.N, q_rot(vPose, a.g * 0.6 + v.g * 0.4));
    float bone = vSkin.w;
    s.albedo = mix(vec3(0.0042, 0.0040, 0.0050) * (0.5 + a.a), vec3(0.10, 0.09, 0.075), bone);
    s.inside = vec3(0.10, 0.045, 0.085); s.thin = vSkin.y * 0.35; s.rough = 0.72; s.coat = 0.10 + 0.3 * bone; s.coatRough = 0.50; s.f0 = 0.018;
    if (kind == 4 && vPart.w > 0.0 && vSkin.y > 0.5 && a.a < 0.42 * vPart.w) discard;
    if (kind == 2 || web) { float worn = smoothstep(0.45, 1.0, kind == 2 ? max(u, abs(vPart.w * 2.0 - 1.0)) : u); if (a.a * 0.7 < 0.26 * worn) discard; }
    if (kind == 4) {
      // Lit by what it is holding, over the last of its length. No further.
      vec3 d = vCore.xyz - vP; float r = length(d), nl = max(dot(s.N, d / r), 0.0) + 0.12;
      s.emit += CYAN * vCore.w * nl * (30.0 / (r * r + 40.0)) * (0.10 + 0.25 * bone);
      s.emit += SPARK * vGlow.y * arcs(vRest.z, sin(vPart.w * 6.2831853), uTime) * smoothstep(0.6, 1.0, u) * 3.0;
    }
    // What hides it. Things that live in the dark below things that have eyes
    // light themselves to match what is behind them. Each limb is matched by its
    // own light and the rest by all of them, so as the lights go out it arrives.
    float hide = (kind == 4 ? vGlow.x : uLit) * 0.93 * (1.0 - min(uFlash * 3.0, 1.0));
    // It is good at this and not perfect: the skin does it in patches, and it
    // cannot do anything about its own undersides. Against a bright cloud that is
    // enough. Against a dark one there is something there, and it is round.
    float patches = 0.86 + 0.28 * detail3(vRest / 7.0, normalize(vRestN + 1e-5), D_FLESH).h, form = (0.46 + 0.16 * smoothstep(-0.7, 0.9, s.N.y)) * mix(0.8, 1.0, s.ao);
    s.emit += env_radiance(uEnvFromWorld * rd, 0.10) * 0.5 * hide * form * patches; s.coat *= 1.0 - hide; s.albedo *= 1.0 - hide; s.inside *= 1.0 - hide; s.f0 *= 1.0 - hide; s.rough = mix(s.rough, 1.0, hide);
    if (uFlash > 0.001) {
      float fres = pow(1.0 - max(dot(s.N, s.V), 0.0), 2.0), thin = kind == 2 || web ? 1.0 : 0.35;
      vec3 e = vec3(0.0);
      if (kind == 0 && vTone.w < 0.5) {
        vec4 qi = vec4(-uPose.xyz, uPose.w);
        e = xray(vRest, q_rot(qi, rd), hash1(dot(floor(gl_FragCoord.xy), vec2(0.0711, 0.317)))) * (1.0 - 0.45 * smoothstep(0.4, 0.8, v.a)) * mix(0.75, 1.1, a.h);
        e += SPARK * fres * 0.55;
      } else {
        float ribs = web ? smoothstep(0.35, 0.5, abs(vGlow.z - 0.5)) : 0.0;
        float mid = kind == 4 && !(vSkin.y > 0.5) ? smoothstep(0.55, 0.92, max(dot(s.N, s.V), 0.0)) : 0.0;
        // Bone, with gaps where it bends.
        mid *= smoothstep(0.0, 0.02, abs(u - 0.235)) * smoothstep(0.0, 0.02, abs(u - 0.49)) * smoothstep(0.0, 0.02, abs(u - 0.78));
        e = mix(vec3(0.10, 0.26, 0.50), vec3(0.60, 0.20, 0.20), 0.6 * v.a) * (1.0 - 0.88 * mid) * (kind == 4 ? 1.6 : 1.0) * thin * (0.55 + 0.5 * a.h) * (1.0 - 0.75 * smoothstep(0.45, 0.8, v.a)) * (1.0 - 0.4 * ribs) + SPARK * fres * 0.45;
        if (kind == 4) e += SPARK * arcs(vRest.z, sin(vPart.w * 6.2831853), uTime + vGlow.w) * 2.6 * (1.0 - 0.6 * u);
        if (web || kind == 2) e += SPARK * smoothstep(0.72, 0.95, v.a) * 1.4 * (0.4 + 0.6 * hash1(floor(uTime * 24.0) + floor(vRest.x / 9.0)));
      }
      s.emit += e * uFlash * 1.7 * (1.0 - 0.8 * bone);
    }
  } else if (kind == 1) {
    // All pupil, and black. There is nothing to see in it until something shines in.
    float c = max(dot(vCore.xyz, s.V), 0.0), d = u, pupil = smoothstep(1.0, 0.70, u) * smoothstep(0.05, 0.35, c);
    Detail f = detail2(vec2(u * 0.35, vPart.w * 3.0), D_FLESH);
    s.albedo = mix(vec3(0.007, 0.005, 0.006), vec3(0.0008), pupil);
    s.rough = 0.5; s.coat = 0.8; s.coatRough = 0.16; s.thin = 0.0;
    // The mirror at the back: a lamp near your own eye comes straight back at you.
    float back = 0.0;
    for (int i = 0; i < BODY_LIGHTS; i++) {
      if (i >= uBodyLights) break;
      vec3 l = uBLPos[i].xyz - vP; float r2 = dot(l, l), r = sqrt(r2), x = r * uBLPos[i].w, win = clamp(1.0 - r2 * uBLCol[i].w, 0.0, 1.0);
      float cone = uBLDir[i].w > -1.5 ? smoothstep(uBLDir[i].w - 0.30, 1.0, dot(-l / r, uBLDir[i].xyz)) : 0.15;
      back += dot(uBLCol[i].rgb, vec3(0.33)) * win * cone / (1.0 + 0.12 * x * x) * pow(max(dot(l / r, s.V), 0.0), 900.0);
    }
    float iris = smoothstep(0.95, 0.0, d);
    s.emit = mix(vec3(0.16, 0.42, 0.20), vec3(0.92, 1.0, 0.60), iris) * pupil * (0.10 + 0.90 * iris * iris) * min(back * 0.16, 1.25) * (0.5 + 1.0 * f.h);
    s.emit += uFlash * mix(vec3(0.42, 0.08, 0.03), vec3(1.7, 1.05, 0.55), iris * iris) * pupil * (0.6 + 0.8 * f.h);
  } else if (kind == 5) {
    // Clear jelly with something alight in it. Drawn from where the eye's ray
    // would go, since nothing behind this has been drawn that it could blend with.
    float furl = vGlow.x, lit = vCore.w; bool out_ = gl_FrontFacing;
    vec3 rr = refract(rd, s.N, 0.90); if (dot(rr, rr) < 0.1) rr = rd;
    vec3 q = vCore.xyz - vP; float along = dot(q, rr), dist = length(q - rr * along); if (along < 0.0) dist = length(q);
    float px = length(dFdx(vP)) + length(dFdy(vP));
    // The organ, four metres of it, lobed and never thinner than the pixels under it.
    vec3 hit = vP + rr * along - vCore.xyz; float az = atan(hit.x, hit.z), lob = 1.0 + 0.16 * sin(az * 4.0 + uTime * 0.2) + 0.10 * sin(hit.y * 2.2 + uTime * 0.7);
    float R = 2.0 * lob, Re = max(R, px * 0.7), k = (R * R) / (Re * Re);
    float core = smoothstep(Re * 1.10, Re * 0.55, dist) * k, halo = 1.0 / (1.0 + dist * dist / 7.0); halo *= halo;
    // The stalk it hangs by, and the folds of gut round it.
    vec2 st = vec2(length(hit.xz), hit.y); float stalk = exp(-st.x * st.x * 1.6) * smoothstep(-2.0, 2.0, hit.y) * smoothstep(9.0, 5.0, hit.y);
    float frill = exp(-pow((dist - 3.6 - 0.7 * sin(az * 8.0 + hit.y * 1.3)) / 0.45, 2.0));
    float fres = pow(1.0 - clamp(dot(s.N, s.V), 0.0, 1.0), 2.4);
    // A light has to be brighter than the haze it has lit, however far off it is.
    float away = smoothstep(150.0, 1400.0, distance(vP, cameraPosition));
    vec3 glow = PALE * core * mix(9.0, 60.0, away) + CYAN * halo * mix(1.5, 7.0, away) + CYAN * (stalk * 0.9 + frill * 0.38);
    glow += CYAN * fres * 0.85 + vec3(0.36, 0.30, 0.95) * pow(fres, 1.6) * 0.45;
    // Eight rows of combs, and the light breaking up in them as they beat.
    float comb = pow(0.5 + 0.5 * cos(vPart.w * 6.2831853 * 8.0), 22.0) * smoothstep(0.05, 0.2, u) * smoothstep(0.98, 0.8, u);
    float plates = u * 46.0, keep = 1.0 - smoothstep(0.25, 0.8, fwidth(plates));
    comb *= mix(0.5, pow(0.5 + 0.5 * cos(6.2831853 * plates), 0.8), keep);
    glow += spectrum(u * 2.6 - uTime * 0.8 + vGlow.z * 3.0) * vec3(0.8, 1.0, 1.1) * comb * 1.5;
    float veins = detail2(vec2(vPart.w * 3.0, u * 1.2), D_VEIN).a;
    glow *= 1.0 - 0.25 * veins;
    // Dying, it is only wet skin.
    vec3 clear = behind(rr) * mix(vec3(0.80, 0.86, 0.88), vec3(0.42, 0.44, 0.47), fres) * (1.0 - 0.35 * veins);
    float dark = smoothstep(0.35, 1.0, furl);
    s.emit = mix(clear, vec3(0.0), dark) + glow * lit + SPARK * vGlow.y * (0.5 + 5.0 * halo + 3.0 * comb);
    s.albedo = vec3(0.006, 0.006, 0.007) * dark; s.inside = vec3(0.05, 0.026, 0.040) * dark; s.thin = 0.5 * dark; s.ao = 1.0; s.f0 = 0.02;
    s.coat = 0.75 * (1.0 - 0.7 * dark); s.coatRough = mix(0.14, 0.4, dark); s.rough = 0.9;
    s.emit += uFlash * SPARK * (0.35 + fres + 0.8 * comb);
  } else {
    // Threads. Fainter where they are thinner than a pixel can show.
    float lit = vGlow.x, bead = pow(0.5 + 0.5 * cos(vGlow.z * (kind == 6 ? 1.9 : kind == 7 ? 2.6 : 1.3)), 6.0), keep = 1.0 - smoothstep(0.6, 2.4, fwidth(vGlow.z) * 2.0);
    bead = mix(0.32, bead, keep);
    vec3 c = CYAN * lit * (0.55 + 3.6 * bead) + vec3(0.45, 0.35, 1.0) * lit * bead * (kind == 7 ? 1.0 : 0.3) + SPARK * uFlash * (0.7 + 2.0 * bead);
    vec3 back = behind(rd);
    s.albedo = vec3(0.0); s.thin = 0.0; s.coat = 0.0; s.f0 = 0.0; s.ao = 0.0;
    float x = vPart.w * 2.0 - 1.0, thick = mix(1.0, 0.25 + 0.85 * sqrt(max(1.0 - x * x, 0.0)), smoothstep(0.25, 0.08, length(dFdx(vP))));
    s.emit = mix(back, back * mix(0.25, 0.95, uLit) * thick + c * thick * thick, vGlow.w) * mix(0.35 + 0.65 * uLit, 1.0, uFlash);
  }
`;

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

const cache = {};
function lod(name, q) {
  if (cache[name]) return cache[name];
  const inst = new THREE.InstancedBufferGeometry(), g = buildLure(q).geometry();
  for (const k in g.attributes) inst.setAttribute(k, g.attributes[k]);
  inst.setIndex(g.index);
  const out = { body: buildLanternBody(q).geometry(), lure: inst, garland: buildGarland(q).geometry() };
  for (const k in out) out[k].boundingSphere = new THREE.Sphere(new THREE.Vector3(), 640);
  return (cache[name] = out);
}

export class LanternView extends CreatureView {
  build(ctx) {
    super.build(ctx);
    const v4 = (n) => Array.from({ length: n }, () => new THREE.Vector4());
    this.lighting = BodyLighting.for(this.opts.clouds);
    this.local = new LocalLight(this.lighting);
    const u = this.uniforms = {
      uBody: { value: this.object3D.matrixWorld }, uPose: { value: new THREE.Vector4(0, 0, 0, 1) },
      uLure: { value: v4(MAXN) }, uLureB: { value: v4(MAXN) }, uRing: { value: v4(MAXN + 1) }, uRingB: { value: v4(MAXN + 1) },
      uCount: { value: 1 }, uFace: { value: new THREE.Vector2(0, 1) }, uTime: { value: 0 }, uBeat: { value: 0 }, uFlash: { value: 0 }, uLit: { value: 1 }, uSway: { value: 1 }, uViewH: { value: 1080 },
    };
    this.material = skinMaterial({
      lighting: this.lighting, local: this.local, pars: PARS, vertex: VERTEX, surfacePars: SURFACE_PARS, surface: SURFACE,
      uniforms: u, defines: { MAXN }, side: THREE.DoubleSide,
    });
    this.lods = { near: lod('near', 1), mid: lod('mid', 0.5), far: lod('far', 0.28) };
    const g = this.lods.near;
    // The lure geometry is shared, and how many there are is this animal's own.
    this.instanced = {}; for (const k in this.lods) { const i = this.instanced[k] = new THREE.InstancedBufferGeometry(); const src = this.lods[k].lure; for (const a in src.attributes) i.setAttribute(a, src.attributes[a]); i.setIndex(src.index); i.boundingSphere = src.boundingSphere; }
    this.parts = { body: new THREE.Mesh(g.body, this.material), lure: new THREE.Mesh(this.instanced.near, this.material), garland: new THREE.Mesh(g.garland, this.material) };
    for (const k in this.parts) { trackPixels(this.parts[k], u.uViewH); this.parts[k].frustumCulled = true; this.object3D.add(this.parts[k]); }

    this.lit = new Float32Array(MAXN); this.furl = new Float32Array(MAXN); this.spark = new Float32Array(MAXN).fill(0); this.was = new Float32Array(MAXN);
    this.order = new Uint8Array(MAXN); for (let i = 0; i < MAXN; i++) { this.order[i] = i; this.furl[i] = -1; }
    this.beat = 0; this._at = [0, 0, 0]; this._e = new THREE.Euler(0, 0, 0, 'YXZ'); this._q = new THREE.Quaternion();
    // Its own discharge, for the cloud and for everything else that has a body.
    const reg = !this.opts.rehearsal && this.opts.clouds && this.opts.clouds.lights;
    if (reg && reg.add) { this._reg = reg; this._light = reg.add({ key: `creature/${this.creature.id ?? 'lantern'}/flash`, kind: 'omni', color: [0.62, 0.76, 1.0], intensity: 0, radius: 90, priority: 3, signature: false, on: false }); }
  }

  step(dt, d, ctx) {
    const c = this.creature, u = this.uniforms, t = ctx.simTime || 0, L = c.lures, n = Math.min(L.length, MAXN), p = c.position;
    const attention = clamp01(c.attention || 0), pulse = c.pulse ?? 1;
    // The ring is laid out in world axes; only the body turns.
    this.object3D.rotation.y = 0;
    // Waves go round it while it is calm, and stop going round as it stops being.
    this.beat += dt * TAU * 0.16 * (1 + 1.6 * attention);
    const together = smoothstep(0.35, 0.85, attention);

    for (let i = 0; i < n; i++) {
      const l = L[i], a = u.uLure.value[i], b = u.uLureB.value[i], seed = hash2(i, 5, 503);
      const wave = 1 - 0.38 * (1 - together) * (0.5 - 0.5 * Math.cos(l.angle * 3 - this.beat));
      const level = Math.pow(clamp01(l.level * pulse), 0.6) * wave;
      if (this.was[i] > 0.02 && l.level <= 0.02) this.spark[i] = 1;      // going out is an event
      this.was[i] = l.level;
      this.spark[i] = Math.max(0, this.spark[i] - dt * 3.2);
      const shut = 1 - smoothstep(0, 0.35, l.level);
      this.furl[i] = this.furl[i] < 0 ? shut : approach(this.furl[i], shut, 1.1, dt);
      const x = Math.sin(l.angle) * c.ringRadius, z = Math.cos(l.angle) * c.ringRadius, reach = Math.hypot(c.ringRadius - 6, l.yOff);
      const knee = 9 + 0.42 * Math.sqrt(Math.max(LIMB * LIMB - reach * reach, 0)) * (0.86 + 0.28 * seed);
      a.set(x, l.yOff, z, level); b.set(this.furl[i], this.spark[i] * this.spark[i], seed, knee);
    }
    let mean = 0; for (let i = 0; i < n; i++) mean += L[i].level / n;
    this.hide = approach(this.hide ?? mean, mean, 1.5, dt); u.uLit.value = this.hide;
    // In order round the ring, for the things strung between neighbours.
    const o = this.order;
    for (let i = 0; i < n; i++) if (o[i] >= n) { for (let k = 0; k < n; k++) o[k] = k; break; }
    const turn = (i) => { const a = L[i].angle % TAU; return a < 0 ? a + TAU : a; };
    for (let i = 1; i < n; i++) { const k = o[i], a = turn(k); let j = i - 1; while (j >= 0 && turn(o[j]) > a) { o[j + 1] = o[j]; j--; } o[j + 1] = k; }
    for (let i = 0; i <= n; i++) { const k = o[i % n]; u.uRing.value[i].copy(u.uLure.value[k]); u.uRingB.value[i].set(turn(k), u.uLureB.value[k].w, u.uLureB.value[k].z, 0); }

    // The current. The simulation says how much; it does not come smoothly.
    const f = clamp01(c.flash || 0), tick = Math.floor(t * 24);
    const flash = f * (0.62 + 0.38 * hash2(tick, 3, 509)) * (hash2(tick, 4, 509) < 0.12 ? 0.6 : 1);
    u.uFlash.value = flash;
    // Behind it, from wherever you are, so that it is drawn on its own light.
    const k = 70 / Math.max(d, 1); this._at[0] = p.x + this._v.x * k; this._at[1] = p.y + 20 + this._v.y * k; this._at[2] = p.z + this._v.z * k;
    if (this._reg) this._reg.set(this._light, { on: flash > 0.01 && this.visible, intensity: 0.9 * flash, position: this._at });

    this._e.set(0.10 + 0.05 * Math.sin(t * 0.19), c.heading || 0, 0.05 * Math.sin(t * 0.13)); this._q.setFromEuler(this._e); u.uPose.value.copy(this._q);
    u.uFace.value.set(Math.sin(c.heading || 0), Math.cos(c.heading || 0)); u.uCount.value = n; u.uTime.value = t % 4096; u.uBeat.value = this.beat;
    const g = this.lods[this.lodLevel];
    if (this.parts.body.geometry !== g.body) { this.parts.body.geometry = g.body; this.parts.garland.geometry = g.garland; this.parts.lure.geometry = this.instanced[this.lodLevel]; }
    this.parts.lure.geometry.instanceCount = n;
    this.lighting.sync(ctx.clouds);
    this.local.sync(ctx.clouds, p, dt, 60, 'creature/');
  }

  dispose() {
    if (this.material) this.material.dispose();
    if (this._reg) this._reg.remove(this._light);
  }
}

/** For the simulation, the tests and anything placing a camera. */
export const LANTERN_BODY = { limb: LIMB, hang: HANG, eyes: EYES.length, top: HOOD_HI };
