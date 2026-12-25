// The Wake Hunter's body. Contract 10.3.
//
//   views.register('WakeHunter', (c, o) => new WakeHunterView(c, o));
//
// Fifty-five metres and mostly speed. A lance of a skull with the teeth outside
// it, a bladed body, and down each side a row of paddles that beat one after
// another so that something is always running along it from the back to the
// front. It has no eyes. It has two long feelers, and it holds them in the air
// you flew through.
//
// There are always several, and what has to read at six hundred metres is not
// one of them but that they turn together. So the beat is shared, passed down
// the pack a fraction late from each to the next; they bank, which shows the
// whole wet flank at once; and at speed the vapour comes off their wing tips in
// lines that stay on the path they took.
//
// `creature.position` is the shoulder, thirteen metres behind the point of the
// jaw. The body follows the head round corners.
//
// Read, never written: `position`, `heading`, `pitch`, `speed`, `state`,
// `attention`, `trailExcess`, `chirping`, `packIndex`; and `strike`, which is
// optional and means 0 when absent.

import * as THREE from 'three';
import { CreatureView } from '../creatures.js';
import { clamp, clamp01, lerp, smoothstep, approach, shortestAngle, TAU } from '../../core/math.js';
import { BodyLighting, LocalLight, skinMaterial, trackPixels, PIXEL_GLSL } from './skin.js';
import { Spine, Wake, SPINE_GLSL } from './spine.js';
import { Mesh, curve } from './forms.js';
import { noise3, fbm3, hash2 } from './detail.js';

/** The animal, and the length of air behind it the shader can still draw in. */
const BODY = 55, REACH = 165;
/** From the point of the jaw: the hinge, and what the simulation steers. */
const HINGE = 10.5, SHOULDER = 13;
const NODES = 40;
const PADDLES = 13;

const KIND = { HULL: 0, JAW: 1, PADDLE: 2, CREST: 3, TAIL: 4, FEELER: 5, VAPOUR: 6 };

// ---------------------------------------------------------------------------
// Shape. Stations here are metres from the point of the jaw.
// ---------------------------------------------------------------------------

const WIDE = curve([[8.6, 0.1], [9.4, 0.75], [10.8, 1.45], [13, 1.75], [16, 1.35], [20, 1.45], [28, 1.35], [38, 0.95], [47, 0.52], [55, 0.10]]);
const TALL = curve([[8.6, 0.1], [9.4, 0.75], [10.8, 1.55], [13, 2.05], [16, 1.95], [21, 2.70], [29, 2.45], [38, 1.65], [47, 0.85], [55, 0.12]]);
const JAW_W = curve([[0, 0.10], [1.2, 0.36], [4, 0.58], [7, 0.92], [10.5, 1.42], [12.5, 1.1]]);
const JAW_H = curve([[0, 0.12], [1.2, 0.36], [4, 0.62], [7, 0.98], [10.5, 1.55], [12.5, 0.6]]);
/** Where a paddle is rooted, metres back, and how long it is. */
const paddleAt = (k) => 17.5 + 29.5 * (k / (PADDLES - 1));
const PADDLE = curve([[17.5, 4.6], [22, 6.8], [29, 6.9], [38, 5.2], [47, 2.8]]);

export function buildWakeHunter(q = 1) {
  const m = new Mesh(REACH), N = (n, least = 3) => Math.max(least, Math.round(n * q));

  // --- body: plates, each one over the next ---------------------------------
  {
    const nu = N(116), nv = N(24) & ~1, from = m.count, hh = new Float32Array((nu + 1) * (nv + 1));
    m.sheet({ nu, nv, wrap: true, uAt: (t) => lerp(8.6, BODY, Math.pow(t, 1.1)) / BODY, vert(u, v, o, i, j) {
      const d = u * BODY, a = v * TAU, x = Math.sin(a), y = Math.cos(a), R = Math.min(WIDE(d), TALL(d));
      const seg = (d - 14) / 1.72, f = seg - Math.floor(seg), on = smoothstep(13, 16, d) * smoothstep(54, 46, d);
      let h = on * (0.20 * f - 0.24 * Math.exp(-Math.pow(f / 0.10, 2))) * Math.min(1, R / 0.9);
      // Flanks fallen in; the plates are carried on ribs.
      h -= 0.26 * on * Math.pow(Math.abs(x), 3) * Math.min(1, R);
      h += 0.42 * Math.exp(-Math.pow(a > Math.PI ? (a - TAU) / 0.20 : a / 0.20, 2)) * on * (0.5 + 0.5 * f);
      h += 0.30 * fbm3(d * 0.35, x * 1.4, y * 1.4, 611, 3) * Math.min(1, R);
      const gill = d > 13 && d < 17.5 ? Math.exp(-Math.pow(((d - 13.6) % 0.95 - 0.45) / 0.16, 2)) * smoothstep(0.55, 0.85, Math.abs(x)) : 0; h -= gill * 0.42;
      hh[i * (nv + 1) + j] = h; if (j === 0) hh[i * (nv + 1) + nv] = h;
      o.p = [x * Math.max(0.03, WIDE(d) + h * 0.8), y * Math.max(0.03, TALL(d) + h), 0]; o.s = d / REACH; o.kind = KIND.HULL; o.u = u; o.v = v;
      const maw = smoothstep(10.6, 9.6, d);
      o.skin = [(1 - 0.45 * on * Math.exp(-Math.pow(f / 0.13, 2))) * lerp(1, 0.35, maw), 0.1, Math.max(maw, gill), 0.85 * smoothstep(16.5, 12.5, d) * (1 - maw)];
      o.tone = [clamp01(0.5 + 0.9 * fbm3(d * 0.2, x, y, 617, 3)), 0, 0.6, on * f];
    } });
    m.occlude(from, nv, nu, hh, { reach: 2, gain: 1.4 });
  }

  // --- jaws: closed solids, hinged ------------------------------------------
  const jaw = (up) => {
    const L0 = up > 0 ? 0 : -0.55;                               // the lower one is longer
    m.sheet({ nu: N(26), nv: N(18) & ~1, wrap: true, flip: up < 0, vert(u, v, o) {
      const d = lerp(L0, 12.5, u), w = JAW_W(Math.max(0, d)), t = JAW_H(Math.max(0, d)) * (up > 0 ? 1 : 0.72), a = v * TAU, x = Math.sin(a), y = Math.cos(a);
      // Outside is bone. Inside is a trough with a ridged roof.
      const outer = y > 0, tip = Math.pow(clamp01((d - L0) / 0.8), 0.6);
      const ridge = 0.05 * Math.sin(d * 9) * (outer ? 0 : 1), pit = outer ? 0.13 * Math.exp(-Math.pow((((d * 1.15) % 1) - 0.5) / 0.16, 2)) * Math.exp(-Math.pow((y - 0.42) / 0.2, 2)) * smoothstep(1, 2.5, d) : 0;
      const yy = outer ? y * t - pit : -y * -0.34 * t * (1 - x * x * 0.2) * -1 + ridge;
      o.p = [x * w * tip * (1 - pit), up * (outer ? yy : 0.34 * t * -y * smoothstep(0, 1.5, d) + ridge) * tip, 0];
      o.s = d / REACH; o.kind = KIND.JAW; o.u = u; o.v = v; o.aux[0] = up; o.aux[1] = 0;
      o.skin = [outer ? 1 - 2.5 * pit : 0.55 - 0.3 * u, 0, outer ? 0 : 1, outer ? 1 : 0]; o.tone = [clamp01(0.5 + fbm3(d * 0.5, x, y, 631, 3)), 0, 0.4, 0];
    } });
    // Needles. They do not fit inside and never did.
    if (q > 0.3) for (const sg of [1, -1]) for (let k = 0; k < 21; k++) {
      const r1 = hash2(k, sg + 2, up > 0 ? 641 : 642), r2 = hash2(k, sg + 5, up > 0 ? 643 : 644);
      if (r2 < 0.07 || (q < 0.7 && k % 2)) continue;
      const d = L0 + 0.35 + (k + (up > 0 ? 0 : 0.5) + 0.35 * (r1 - 0.5)) * 0.44, front = Math.exp(-Math.pow((d - 1.7) / 1.5, 2));
      const len = (0.62 + 1.9 * front * (0.5 + 0.7 * r1) + 0.55 * r1) * (r2 > 0.9 ? 0.45 : 1), wid = 0.055 + 0.035 * len;
      const w = JAW_W(Math.max(0, d)) * Math.pow(clamp01((d - L0) / 0.8), 0.6), out = lerp(0.34, 0.14, front) + 0.2 * (r2 - 0.5);
      m.sheet({ nu: N(4, 2), nv: 4, wrap: true, flip: up * sg < 0, vert(t, v, o) {
        const a = v * TAU, r = wid * Math.pow(1 - t, 0.75), b = 0.30 * len * t * t;
        o.p = [sg * (w * 0.93 + out * len * Math.sin(t * 1.7) * 0.7 + Math.cos(a) * r), -up * (len * t - 0.12), 0]; o.aux[0] = up; o.aux[1] = Math.sin(a) * r - b; o.aux[2] = t;
        o.s = d / REACH; o.kind = KIND.JAW; o.u = 0.5; o.v = v; o.skin = [0.45 + 0.55 * smoothstep(0, 0.3, t), 0.3 * t, 1 - smoothstep(0.03, 0.15, t), 1]; o.tone = [0, 1, r1, 0];
      } });
    }
  };
  jaw(1); jaw(-1);

  // --- paddles, and the pair at the front that are wings --------------------
  const blade = (id, sg, d, len, chord, nu, nv, wing) => m.sheet({ nu, nv, flip: sg < 0, vert(u, v, o) {
    const t = v * 2 - 1, seed = id * 7 + (sg > 0 ? 1 : 4);
    const plan = wing ? Math.pow(Math.max(0, 1 - Math.pow(u, 1.8)), 0.8) * lerp(0.75, 1, smoothstep(0, 0.25, u)) : Math.sqrt(Math.max(0, 1 - Math.pow(u, 2.6))) * lerp(0.42, 1, smoothstep(0, 0.4, u));
    const tear = t < 0 ? 0.42 * Math.max(0, noise3(u * 7, seed, 1, 651)) + 0.30 * Math.abs(noise3(u * 24, seed, 2, 652)) : 0;
    const c = t * plan * (1 - Math.abs(t) * tear) * chord * 0.5 - (wing ? 0 : 0.5 * u * u * chord);
    o.p = [u * len, c, 0]; o.s = d / REACH; o.kind = KIND.PADDLE; o.u = u; o.v = v; o.aux = [id, sg, len, wing ? 1 : 0];
    const ray = Math.pow(0.5 + 0.5 * Math.cos(t * (wing ? 15 : 9)), 3);
    o.skin = [0.55 + 0.45 * smoothstep(0, 0.25, u), clamp01((0.25 + 0.75 * smoothstep(0.15, -0.8, t)) * (1 - 0.5 * ray)), 0, 0.5 * smoothstep(0.12, 0, u)]; o.tone = [ray, 0, 1, 0];
  } });
  for (const sg of [1, -1]) {
    blade(0, sg, 15.5, 18.5, 5.4, N(20), N(6), true);
    for (let k = 0; k < PADDLES; k++) blade(k + 1, sg, paddleAt(k), PADDLE(paddleAt(k)) * (0.92 + 0.16 * hash2(k, sg + 3, 653)), lerp(3.4, 1.7, k / PADDLES), N(8), N(4), false);
  }

  // --- a low torn crest, a tall tail -----------------------------------------
  m.sheet({ nu: N(84), nv: N(2, 1), vert(u, v, o) {
    const d = lerp(14, 53, u), ray = Math.pow(0.5 + 0.5 * Math.cos(TAU * d / 1.72), 2);
    const top = 2.5 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.65)), 0.7) * (0.45 + 0.55 * ray) * (1 - 0.6 * Math.max(0, noise3(d * 0.4, 1, 1, 661)));
    o.p = [0, TALL(d) - 0.2 + v * top, 0]; o.aux[0] = -v * top * 0.9; o.aux[1] = v; o.s = d / REACH; o.kind = KIND.CREST; o.u = u; o.v = v; o.skin = [0.6 + 0.4 * v, 0.8 * v, 0, 0]; o.tone = [ray, 0, 1, 0];
  } });
  for (const sg of [1, -0.72]) m.sheet({ nu: N(16), nv: N(4), flip: sg < 0, vert(u, v, o) {
    const t = v * 2 - 1, w = 1.7 * Math.pow(1 - u, 0.7) * (1 - 0.4 * (t < 0 ? Math.abs(noise3(u * 14, sg, 1, 663)) : 0)) + 0.05;
    o.p = [0, sg * 8.6 * u, 0]; o.aux[0] = -(8.5 * Math.pow(u, 1.7)) + t * w; o.aux[1] = u; o.s = 51.5 / REACH; o.kind = KIND.TAIL; o.u = u; o.v = v; o.skin = [0.7, 0.7 * u, 0, 0]; o.tone = [Math.pow(0.5 + 0.5 * Math.cos(t * 9), 3), 0, 1, 0];
  } });

  // --- feelers ----------------------------------------------------------------
  const feeler = (sg, d, len, rad, a, y, x, nu) => m.sheet({ nu, nv: 3, wrap: true, vert(u, v, o) {
    const p = v * TAU, r = rad * (1 - 0.85 * u) * (1 + 0.5 * Math.pow(0.5 + 0.5 * Math.cos(u * len * 2.2), 6));
    o.p = [Math.cos(p) * r, Math.sin(p) * r, 0]; o.aux = [sg, len, a, 0]; o.s = d / REACH; o.kind = KIND.FEELER; o.u = u; o.v = v; o.skin = [1, 0.4, 0, 0]; o.tone = [x / 2, y / 4 + 0.5, 0, 0];
  } });
  for (const sg of [1, -1]) {
    feeler(sg, 9.2, 27, 0.13, 1, 1.2, 0.8, N(26));
    if (q > 0.4) for (let k = 0; k < 4; k++) feeler(sg, 1.6 + k * 1.9, 3.4 + 1.5 * k, 0.045, -0.2 - 0.25 * k, -0.45 - 0.1 * k, 0.4 + 0.08 * k, N(8));
  }

  // --- what comes off it at speed --------------------------------------------
  const vap = q > 0.7 ? 7 : q > 0.4 ? 5 : 4;
  for (const sg of [1, -1, 0]) for (let k = 0; k < (sg ? vap : 4); k++) m.sheet({ nu: N(36, 14), nv: 1, vert(u, v, o) {
    o.p = [v * 2 - 1, 0, 0]; o.aux = [sg, sg ? (k + 1.3 * hash2(k, sg + 4, 671)) * 5 / vap : k, hash2(k, sg + 2, 671), sg ? 0 : (k & 1 ? -1 : 1)]; o.s = sg ? 24 / REACH : 58 / REACH; o.kind = KIND.VAPOUR; o.u = u; o.v = v;
  } });
  return m;
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const PARS = /* glsl */`
in vec4 aPart; in vec4 aAux; in vec4 aSkin; in vec4 aTone;
uniform mat4 uBody;
uniform float uTime, uBeat, uGape, uFold, uProbe, uSpeed, uRow, uScent;
out vec4 vMore;
${PIXEL_GLSL}
${SPINE_GLSL}
vec2 arc(float phi, float c, float u) { return abs(c) < 1e-3 ? u * vec2(cos(phi), sin(phi)) : vec2(sin(phi + c * u) - sin(phi), cos(phi) - cos(phi + c * u)) / c; }
/** A limb held out to one side: how far back it is swept, how high, how it bends. */
void held(float id, float side, float len, float u, float wing, out vec3 p, out vec3 d, out vec3 c, out vec3 n) {
  float beat, sweep, lift, curl;
  if (wing > 0.5) {
    beat = sin(uBeat * 0.5 - 0.6); sweep = mix(0.62, 1.42, uFold); lift = mix(0.10 + 0.14 * beat * uRow, -0.10, uFold); curl = mix(-0.30 + 0.22 * sin(uBeat * 0.5 - 1.5) * uRow, -0.05, uFold);
  } else {
    // Each one a little after the one behind it.
    beat = sin(uBeat + id * 0.62); sweep = mix(0.55, 1.22, uFold) + 0.16 * cos(uBeat + id * 0.62) * uRow; lift = -0.12 + mix(0.62, 0.22, uFold) * beat * uRow; curl = 0.55 * sin(uBeat + id * 0.62 - 1.1) * uRow - 0.2;
  }
  float s2 = sweep + 0.45 * u * (1.0 - uFold), a = lift + curl * u;
  // In the plane of the sweep, then lifted out of it.
  vec3 out3 = vec3(side * cos(s2), 0.0, -sin(s2)), up = vec3(0.0, 1.0, 0.0);
  vec2 k = arc(lift, curl, u) * len; vec3 o0 = vec3(side * cos(sweep + 0.22 * u * (1.0 - uFold)), 0.0, -sin(sweep + 0.22 * u * (1.0 - uFold)));
  p = o0 * k.x + up * k.y; d = out3 * cos(a) + up * sin(a); c = vec3(side * sin(s2), 0.0, cos(s2));
  // Feathered: the trailing edge lags the stroke.
  float tw = (wing > 0.5 ? 0.12 : 0.45) * cos(uBeat * (wing > 0.5 ? 0.5 : 1.0) + id * 0.62) * uRow; vec3 nn = -sin(a) * out3 + cos(a) * up;
  c = c * cos(tw) + nn * sin(tw); n = normalize(cross(d, c)) * -side;
}
`;

const VERTEX = /* glsl */`
  vec3 p = position, n = normal; float s = aPart.x, u = aPart.z; vec4 q; vec3 c; int kind = int(aPart.y + 0.5);
  vRest = position + vec3(0.0, 0.0, -s * uSpineL); vRestN = normal; vSkin = aSkin; vTone = aTone; vPart = aPart; vMore = vec4(0.0);
  bool world = false;
  if (kind == 1) {
    // Rigid from the point to the hinge.
    float z = ${HINGE.toFixed(1)} - s * uSpineL + aAux.y, a = (aAux.x > 0.0 ? 0.30 : -0.58) * uGape, cs = cos(a), sn = sin(a), y = p.y + 0.12 * aAux.x;
    p = vec3(p.x, y * cs + z * sn, z * cs - y * sn); n = vec3(n.x, n.y * cs + n.z * sn, n.z * cs - n.y * sn);
    vRest = vec3(position.xy, z); s = ${(HINGE / REACH).toFixed(6)}; vMore.x = aAux.z;
  } else if (kind == 2) {
    vec3 a, d, ch, nn; held(aAux.x, aAux.y, aAux.z, u, aAux.w, a, d, ch, nn);
    // Ribs in the web, and slack between them.
    float t = aPart.w * 2.0 - 1.0; p = a + ch * position.y + nn * 0.10 * aTone.x * (1.0 - u) + nn * 0.22 * sin(uTime * 5.0 + u * 9.0 + aAux.x) * u * (1.0 - t) * 0.5;
    n = normalize(nn + ch * 0.45 * sin(t * (aAux.w > 0.5 ? 15.0 : 9.0)) * (1.0 - u * 0.6));
    p += vec3(aAux.y * (aAux.w > 0.5 ? 1.2 : 0.85), aAux.w > 0.5 ? 0.2 : -0.35, 0.0) * (1.0 - 0.6 * smoothstep(0.17, 0.30, s));
    vRest = vec3(position.x, position.y, aAux.x * 11.0 + aAux.y * 5.0); vRestN = vec3(0.0, 0.0, 1.0); vMore.x = aAux.w;
  } else if (kind == 3 || kind == 4) {
    p = position; p.z += aAux.x; float w = uTime * 7.0 + s * 160.0; p.x += (kind == 3 ? 0.35 * aAux.y * aAux.y : 0.0) * sin(w);
    n = normalize(vec3(1.0, 0.0, 0.35 * cos(w) * aAux.y + 0.35 * sin(aPart.w * 18.0))); vRest = vec3(aAux.x, position.y, s * uSpineL); vRestN = vec3(1.0, 0.0, 0.0);
  } else if (kind == 5) {
    // Held out in the air you came through; laid back when it has stopped asking.
    float big = aAux.z > 0.5 ? 1.0 : 0.0, sg = aAux.x, len = aAux.y, ph = uTime * (1.3 + 2.4 * uScent) + sg * 1.4;
    float back = max(uFold, 0.85 * smoothstep(0.1, 0.8, uSpeed)), open = mix(0.42 + 0.26 * uProbe * sin(ph), 2.55, back), bend = mix(1.75, 0.35, back) + 0.25 * sin(ph - 1.1) * (1.0 - 0.6 * back);
    float rise = big * mix(0.42, 0.10, uFold) + (1.0 - big) * aAux.z;
    #define FEEL(U) (vec3(sg * arc(open, bend, (U)).y, arc(open, bend, (U)).y * rise + (U) * (U) * 0.10 * sin(ph * 1.7 - (U) * 4.0), arc(open, bend, (U)).x) * len)
    vec3 a = FEEL(u), b = FEEL(u + 0.02), t = normalize(b - a), sx = normalize(cross(t, vec3(0.1, 1.0, 0.05))), sy = cross(sx, t);
    float hinge = big > 0.5 ? 0.0 : -0.58 * uGape, z = big > 0.5 ? 0.0 : ${HINGE.toFixed(1)} - s * uSpineL; vec3 root = vec3(sg * aTone.x * 2.0, (aTone.y - 0.5) * 4.0, 0.0);
    root = vec3(root.x, root.y * cos(hinge) + z * sin(hinge), z * cos(hinge) - root.y * sin(hinge)); if (big < 0.5) s = ${(HINGE / REACH).toFixed(6)};
    spine_at(s, c, q); vec3 at = (uBody * vec4(c + q_rot(q, root + a), 1.0)).xyz; float r = length(position.xy), least = 0.55 * pixel_at(at);
    p = root + a + (sx * position.x + sy * position.y) * max(1.0, least / max(r, 1e-3)); n = normalize(sx * position.x + sy * position.y + 1e-5); vSkin.x = clamp(r / least, 0.2, 1.0); vRest = vec3(position.xy, u * len);
  } else if (kind == 6) {
    // The air it has already gone through. It stays where the wing left it.
    float sg = aAux.x, k = aAux.y, sd = aAux.z, run = mix(24.0, 105.0, pow(fract(sd * 7.3), 1.6)) * uSpeed * u; vec3 tip, d, ch, nn;
    if (sg != 0.0) { held(0.0, sg, 18.5, 1.0 - 0.055 * k, 1.0, tip, d, ch, nn); tip += vec3(sg * 1.2, 0.2, 0.0) - ch * 0.35 * k; s = ${(15.5 / REACH).toFixed(6)} - tip.z / uSpineL; tip.z = 0.0; }
    else { tip = vec3(0.0, aAux.w > 0.0 ? 8.4 : -6.0, 0.0); }
    s += run / uSpineL; float r2 = (0.25 + u) * (1.4 + 2.6 * u), w = u * (6.0 + 9.0 * fract(sd * 3.1)) + sd * 40.0 - uTime * 1.5;
    #define TRAIL(S, U) (tip * (1.0 - 0.18 * (U)) + vec3(sin(w + (U)), cos(w * 0.83 + sd * 9.0), 0.0) * r2 * 0.55)
    vec3 c2; vec4 q2; spine_at(s, c, q); spine_at(s + 0.004, c2, q2);
    vec3 a = (uBody * vec4(c + q_rot(q, TRAIL(s, u)), 1.0)).xyz, b = (uBody * vec4(c2 + q_rot(q2, TRAIL(s, u)), 1.0)).xyz;
    vec3 V = normalize(cameraPosition - a), sd3 = normalize(cross(b - a + 1e-4, V) + 1e-5); float px = pixel_at(a), wd = mix(0.035, 0.26, sqrt(u)) * (0.4 + 1.1 * sd), least = 0.6 * px;
    // A line at any distance: a fixed width in the world would be a sheet across
    // the glass to anyone who flew through it.
    vP = a + sd3 * position.x * clamp(wd, least, 2.2 * px) * smoothstep(18.0, 32.0, distance(a, cameraPosition)); vN = V; vPose = vec4(0.0, 0.0, 0.0, 1.0); vRest = vec3(position.x * wd, run, sd * 50.0 + sg * 13.0 + k * 7.0); vMore = vec4(clamp(wd / least, 0.45, 1.0), position.x, 0.0, 0.0);
    world = true;
  }
  if (!world) { spine_at(s, c, q); vP = (uBody * vec4(c + q_rot(q, p), 1.0)).xyz; vN = mat3(uBody) * q_rot(q, n); vPose = q; }
`;

const SURFACE_PARS = /* glsl */`
in vec4 vMore;
uniform mat4 uBody;
uniform float uTime, uSpeed, uSeed;
`;

const SURFACE = /* glsl */`
  int kind = int(vPart.y + 0.5); float u = vPart.z;
  if (kind == 6) {
    // Vapour: it is the same stuff as the weather and is lit the same way. Drawn
    // solid, because the march needs a depth to stop at, and faded into whatever
    // the probe says is behind it.
    float fine = detail2(vec2(vRest.y / 26.0 - uTime * 0.05, vRest.z * 0.137), D_FLESH).h, broad = detail2(vec2(vRest.y / 90.0, vRest.z * 0.31), D_HIDE).h;
    // Up close it comes apart. Nothing inside thirty-five metres, all of it by
    // ninety, and between the two the gaps in the noise open until they meet.
    float gone = 1.0 - smoothstep(35.0, 90.0, distance(vP, cameraPosition)), body = 0.6 * fine + 0.5 * broad + 0.25 * (1.0 - u);
    float on = smoothstep(0.05, 0.6, uSpeed) * smoothstep(0.0, 0.03, u) * (1.0 - u) * smoothstep(0.30, 0.75, body - 1.1 * gone) * (1.0 - gone);
    float al = on * vMore.x * (1.0 - vMore.y * vMore.y);
    // And its edges are a scatter of drops, not a cut.
    float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
    if (al < 0.02 + 0.30 * grain) discard;
    vec3 up = uEnvFromWorld * vec3(0.0, 1.0, 0.0); s.albedo = vec3(0.0); s.f0 = 0.0; s.coat = 0.0; s.thin = 0.0; s.ao = 0.0;
    vec3 sun = vec3(0.0); for (int i = 0; i < 3; i++) sun += uSunCol3[i] * uShade[i];
    vec3 lit = 0.11 * env_irradiance(up) + 0.07 * env_irradiance(-up) + 0.022 * sun;
    s.emit = mix(env_radiance(uEnvFromWorld * -s.V, 0.3) * 0.5, lit, al);
  } else {
    if (kind >= 2) s.N = normalize(dot(vN, s.V) < 0.0 ? -vN : vN);
    vec3 rn = normalize(vRestN + 1e-5), r = vRest + uSeed * vec3(3.1, 7.7, 5.3);
    Detail a = detail3(r / 5.2, rn, D_HIDE), b = detail3(r / 1.7, rn, D_HIDE), f = detail3(r / 2.6, rn, D_FLESH), v = detail3(r / 6.4, rn, D_VEIN);
    // What there is to see of the inside of a mouth from inside it.
    Detail fine = detail3(r / 0.62, rn, D_FLESH), sore = detail3(r / 1.9, rn, D_VEIN); f.g += fine.g * 0.7 + sore.g * 0.4; f.h = clamp(f.h * (0.55 + 0.9 * fine.h) - 0.25 * sore.a, 0.0, 1.0);
    float gum = vSkin.z, bone = vSkin.w; mat3 M = mat3(uBody);
    if (kind == 0) {
      s.N = tilt(s.N, M * q_rot(vPose, (a.g * 0.55 + b.g * 0.35) * (1.0 - gum) + f.g * gum));
      float under = smoothstep(0.1, -0.8, vRestN.y);
      vec3 hide = mix(vec3(0.009, 0.011, 0.014), vec3(0.050, 0.050, 0.052), under * 0.9) * (0.5 + 1.0 * a.a) * mix(0.6, 1.1, b.h);
      // Pale at the trailing edge of each plate, where they have worn on each other.
      hide = mix(hide, vec3(0.085, 0.082, 0.078) * (0.4 + 0.8 * b.h), 0.55 * smoothstep(0.80, 0.98, vTone.w) * (0.4 + vTone.x));
      vec3 skull = vec3(0.150, 0.138, 0.118) * (0.35 + 0.8 * a.h) * mix(0.55, 1.0, vTone.x);
      s.albedo = mix(mix(hide, skull, bone), vec3(0.055, 0.010, 0.013) * (0.4 + f.h), gum); s.inside = mix(vec3(0.16, 0.050, 0.040), vec3(0.40, 0.07, 0.05), gum);
      s.rough = mix(0.45, 0.6, bone); s.coat = mix(1.0, 0.55, bone); s.coatRough = mix(0.20, 0.34, bone); s.ao *= mix(0.7, 1.0, a.h);
    } else if (kind == 1) {
      s.N = tilt(s.N, M * q_rot(vPose, (a.g * 0.45 + b.g * 0.45) * bone * (1.0 - vTone.y) + f.g * gum));
      float tooth = vTone.y, t = vMore.x;
      vec3 skull = vec3(0.170, 0.155, 0.130) * (0.30 + 0.85 * a.h) * mix(0.45, 1.0, vTone.x) * mix(0.7, 1.05, b.h);
      vec3 needle = mix(vec3(0.080, 0.045, 0.026), vec3(0.36, 0.32, 0.23), smoothstep(0.05, 0.75, t)) * mix(1.0, 0.5, vTone.z);
      vec3 raw = vec3(0.060, 0.011, 0.014) * (0.35 + 0.9 * f.h);
      s.albedo = mix(mix(raw, skull, bone), mix(needle, raw, gum), tooth); if (tooth < 0.5) s.albedo = mix(s.albedo, raw, gum);
      s.inside = vec3(0.34, 0.09, 0.06); s.rough = mix(0.55, 0.32, tooth); s.coat = mix(0.6, 0.8, tooth); s.coatRough = 0.22;
    } else if (kind == 2 || kind == 3 || kind == 4) {
      float ray = vTone.x;
      s.albedo = mix(vec3(0.011, 0.012, 0.015), vec3(0.050, 0.046, 0.044), ray * 0.7) * (0.5 + a.a); s.albedo = mix(s.albedo, vec3(0.12, 0.11, 0.09), bone);
      s.inside = mix(vec3(0.34, 0.085, 0.055), vec3(0.26, 0.15, 0.12), u) * (1.0 - 0.8 * v.a) * (1.0 - 0.6 * ray); s.rough = 0.5; s.coat = 0.85; s.coatRough = 0.24;
      float edge = kind == 2 ? max(0.55 * u * u, smoothstep(0.35, 0.0, vPart.w)) * smoothstep(1.0, 0.72, u) : vMore.x + smoothstep(0.4, 1.0, u); if (a.a * 0.8 < (kind == 4 ? 0.12 : 0.26) * edge * edge) discard;
    } else {
      s.albedo = vec3(0.035, 0.032, 0.030) * vSkin.x; s.inside = vec3(0.22, 0.09, 0.07) * vSkin.x; s.coat = 0.6 * vSkin.x;
    }
  }
`;

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

const cache = {};
const lod = (name, q) => cache[name] || (cache[name] = buildWakeHunter(q).geometry());

export class WakeHunterView extends CreatureView {
  build(ctx) {
    super.build(ctx);
    this.lighting = BodyLighting.for(this.opts.clouds);
    this.local = new LocalLight(this.lighting);
    this.spine = new Spine({ nodes: NODES, length: REACH, anchor: SHOULDER / REACH });
    this.wake = new Wake(REACH, 120);
    const u = this.uniforms = {
      ...this.spine.uniforms, uBody: { value: this.object3D.matrixWorld },
      uTime: { value: 0 }, uBeat: { value: 0 }, uGape: { value: 0 }, uFold: { value: 0 }, uProbe: { value: 1 }, uSpeed: { value: 0 }, uRow: { value: 1 }, uScent: { value: 0 }, uSeed: { value: 0 },
      uViewH: { value: 1080 },
    };
    this.material = skinMaterial({
      lighting: this.lighting, local: this.local, pars: PARS, vertex: VERTEX, surfacePars: SURFACE_PARS, surface: SURFACE,
      uniforms: u, defines: { ...this.spine.defines }, side: THREE.DoubleSide,
    });
    this.lods = { near: lod('near', 1), mid: lod('mid', 0.55), far: lod('far', 0.3) };
    this.mesh = new THREE.Mesh(this.lods.near, this.material);
    trackPixels(this.mesh, u.uViewH);
    this.object3D.add(this.mesh);
    const id = Number(String(this.creature.id ?? 0).replace(/\D/g, '')) || 0;
    this.seed = hash2(id, this.creature.packIndex || 0, 683); u.uSeed.value = this.seed;
    this.beat = 0; this.swim = 0; this.gape = 0.06; this.fold = 0; this.roll = 0; this.turn = 0; this.scent = 0; this.trail = 0; this.lift = 0;
    this.lastHeading = this.creature.heading || 0; this.lastPitch = this.creature.pitch || 0;
  }

  step(dt, d, ctx) {
    const c = this.creature, u = this.uniforms, t = ctx.simTime || 0, heading = c.heading || 0, pitch = c.pitch || 0;
    const speed = c.speed || 0, strike = clamp01(c.strike || 0), attention = clamp01(c.attention || 0), scent = clamp01(c.trailExcess || 0);
    const hunting = { ALERT: 0.25, SEARCHING: 0.4, TRACKING: 0.7, COMMITTED: 1 }[c.state] ?? 0;

    // One beat for the pack, handed down it. Derived from speed, so it hurries when they do.
    const late = (c.packIndex || 0) * 0.55 + this.seed * 0.4;
    this.beat += dt * TAU * (0.34 + 0.0125 * Math.min(speed, 160)); this.swim = this.beat * 0.46;
    const fold = Math.max(smoothstep(0.35, 0.85, strike), 0.55 * smoothstep(70, 125, speed));
    this.fold = approach(this.fold, fold, strike > 0.3 ? 5 : 1.4, dt);
    // A click, and the jaws knock.
    const jaw = Math.max(0.05 + 0.10 * hunting, c.chirping ? 0.30 : 0, 0.42 * smoothstep(0.9, 1, attention) * hunting, smoothstep(0.25, 0.8, strike));
    this.gape = approach(this.gape, jaw, c.chirping || strike > 0.2 ? 14 : 5, dt);
    this.scent = approach(this.scent, scent, 1.2, dt);
    this.trail = approach(this.trail, clamp01((speed - 16) / 70 + strike * 0.5), 1.5, dt);

    // It leans into a corner and shows you its whole side.
    const k = dt > 1e-5 ? 1 / dt : 0, rate = clamp(shortestAngle(this.lastHeading, heading) * k, -2, 2), climb = clamp((pitch - this.lastPitch) * k, -2, 2);
    this.lastHeading = heading; this.lastPitch = pitch;
    this.turn = approach(this.turn, rate, 2.2, dt); this.lift = approach(this.lift, climb, 2.2, dt);
    this.roll = approach(this.roll, clamp(-this.turn * Math.max(speed, 20) / 16, -1.25, 1.25), 1.8, dt);
    this.wake.push(c.position, heading, pitch);

    const sp = this.spine.begin(), calm = 1 - 0.7 * smoothstep(0.4, 0.9, strike), amp = lerp(0.8, 1.15, clamp01(speed / 90)) * calm;
    for (let i = 0; i < sp.n; i++) {
      const m = sp.s(i) * REACH, b = Math.min(m / BODY, 1), gone = Math.exp(-Math.max(0, m - BODY) / 16);
      this.wake.at(Math.max(0, m - SHOULDER), heading);
      const w = TAU * (m / 47) - this.swim + late * 0.8;
      sp.yaw[i] = this.wake.a + amp * (0.035 + 0.40 * b * b) * Math.sin(w) * gone + this.turn * 0.35 * smoothstep(16, 0, m);
      sp.pitch[i] = this.wake.b + amp * 0.10 * b * Math.sin(w * 0.8 + 1.1) * gone + this.lift * 0.3 * smoothstep(16, 0, m) + 0.05 * Math.sin(t * 0.7 + this.seed * 9) * (1 - b) * calm;
      sp.roll[i] = this.roll * (1 - 0.3 * b) * Math.exp(-Math.max(0, m - BODY) / 90) + 0.10 * Math.sin(w + 0.7) * b * gone;
    }
    sp.solve();

    u.uTime.value = t % 4096; u.uBeat.value = this.beat - late; u.uGape.value = this.gape; u.uFold.value = this.fold; u.uSpeed.value = this.trail;
    u.uRow.value = (0.55 + 0.45 * clamp01(speed / 60)) * (1 - 0.6 * strike); u.uProbe.value = 1 - 0.4 * hunting; u.uScent.value = this.scent;
    const g = this.lods[d < 700 ? 'near' : d < 2600 ? 'mid' : 'far'];
    if (this.mesh.geometry !== g) this.mesh.geometry = g;
    this.lighting.sync(ctx.clouds);
    this.local.sync(ctx.clouds, c.position, dt, 25);
  }

  /** Geometry is the pack's. Only the material is ours. */
  dispose() { if (this.material) this.material.dispose(); }
}

/** For the simulation, the tests and anything placing a camera. */
export const WAKE_HUNTER_BODY = { length: BODY, nose: SHOULDER, halfSpan: 16 };
