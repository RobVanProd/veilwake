// How the cockpit is lit and what it is made of.
//
//   SURF_VERT / SURF_FRAG   everything solid; with INST defined, also every
//                           instrument face, placard, lamp and screen
//   GLASS_VERT / GLASS_FRAG display glass and window panes: reflections only
//   SHADOW_*                the cabin seen from a luminary
//
// Light arrives five ways and they are summed, not blended:
//
//   sky, first hit   nine baked coefficients dotted with the light probe
//   sky, bounced     baked colour times the probe's mean, tilted by three more
//   luminaries       a shadow map each; their bounce is folded into the probe
//   lamps, screens   eight baked scalars times whatever each group is emitting
//   mirrors          the probe again, seen through the actual window openings

import { ENV_GLSL } from '../../render/shaders/frame.glsl.js';
import { MATERIALS } from './materials.js';
import { INST, EMITTERS, EMIT, PART } from './model.js';
import { ATLAS, PLACE } from './placards.js';
import { EDGES, NEDGE, DISPLAYS } from './layout.js';
import { DETAIL } from './detail.js';
import { SCR, WORD, DIGIT, SAY } from './screens.js';

export const NMAT = MATERIALS.length, NPART = Object.keys(PART).length, NLUM = 3, NOPEN = EDGES.length;
/** Lamps that make highlights: the three hoods, then this many on each side. */
export const NHOOD = 3, NSIDE = 4, NLAMP = NHOOD + 2 * NSIDE;
/** Points along the hull-vibration trace. */
export const NWAVE = 96;
/**
 * What the cabin is lit with until the bake is in, and for good if it never
 * comes: the same quantities, averaged over everything the pilot can see and
 * fitted to the bake, so that the picture does not jump when it lands. The test
 * holds these to the bake; a stand-in tuned by eye once ran the lamps at seventy
 * times their strength and nobody saw it, because by the time you look it is gone.
 *   sky    first-hit share, floor and slope toward the window; its lean
 *   bounce colour, and its lean
 *   lamps  per emitter group: received = k cos / (d^2 + 0.02)
 */
export const STANDIN = {
  sky: [0.095, 0.10], skyLean: [0.44, -0.20, 0], bounce: [0.0021, 0.0022, 0.0036], bounceLean: [0.27, -0.60, 0],
  lamps: [0.00501, 0.00194, 0.000364, 0.0000767, 0.0000547, 0.0000568, 0.000273, 0.000317],
};
const g = (v) => { const s = String(+v.toPrecision(5)); return /[.e]/.test(s) ? s : `${s}.0`; }, gv = (a) => `vec3(${a.map(g).join(', ')})`;

const COMMON = /* glsl */`
#define PI 3.14159265
uniform float uTime, uPower, uFlicker;
uniform vec3 uEye;                       // ship space
uniform vec3 uOpO[${NOPEN}], uOpX[${NOPEN}], uOpY[${NOPEN}], uOpZ[${NOPEN}], uOpE[${NEDGE}];
uniform vec3 uLDir[${NLUM}], uLCol[${NLUM}];
uniform float uSkyGain;
uniform float uAdapt, uSteady, uEyeRef;
/** What the cabin's own light is multiplied by so that it looks the same under
 *  any sky. The finish pass opens the eye in the dark by this very expression
 *  (frame.glsl.js, FINISH_FRAG); lamps that did not answer to it would flood the
 *  room every time the weather went black. */
float steady() {
  float amb = max(dot(env_sh(0), vec3(0.2126, 0.7152, 0.0722)) * 0.282095, 1e-4);
  return pow(uEyeRef / clamp(pow(0.10 / amb, uAdapt), 0.60, 1.9), uSteady);
}
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; return fract(p * (p + p)); }
float h21(vec2 p) { vec3 a = fract(vec3(p.xyx) * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }

/** How much of a cone from p toward d leaves through a window. soft is its half
 *  width per metre. This is the reflection of the windows in everything shiny.
 *  Unrolled over the openings, each of which is a convex polygon. */
float portals(vec3 p, vec3 d, float soft) {
  float v = 0.0, dn, t; vec3 a;
${EDGES.map((n, i) => { const e0 = EDGES.slice(0, i).reduce((x, y) => x + y, 0); return `  dn = dot(d, uOpZ[${i}]);
  if (dn < -1e-3 && (t = dot(uOpO[${i}] - p, uOpZ[${i}]) / dn) > 0.0) {
    a = p + d * t - uOpO[${i}]; a = vec3(dot(a, uOpX[${i}]), dot(a, uOpY[${i}]), 1.0);
    float s = ${Array.from({ length: n }, (_, k) => `dot(a, uOpE[${e0 + k}])`).reduce((x, y) => `min(${x}, ${y})`)}, w = soft * t + 0.0015;
    v = max(v, smoothstep(-w, w, s));
  }`; }).join('\n')}
  return v;
}
float ggx(vec3 n, vec3 v, vec3 l, float a) {
  vec3 h = normalize(v + l); float nh = max(dot(n, h), 0.0), nl = max(dot(n, l), 0.0), nv = max(dot(n, v), 1e-3);
  float a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0;
  float vis = 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2) + 1e-5);
  return a2 / (PI * d * d) * vis * nl;
}
/** Split-sum fit: scale and bias on F0. */
vec2 envBRDF(float r, float nv) {
  vec4 c = r * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(c.x * c.x, exp2(-9.28 * nv)) * c.x + c.y; return vec2(-1.04, 1.04) * a + c.zw;
}
/** Struck glass: x how much of a crack is here, y distance from the pit over its reach.
 *  Radials are straight, with straight chords between some of them. */
vec2 crackAt(vec2 p, vec2 c, float size, float seed) {
  if (size <= 0.0) return vec2(0.0, 9.0);
  vec2 q = p - c; float r = length(q) / size; if (r > 1.0) return vec2(0.0, r);
  const float N = 13.0; float s = (atan(q.y, q.x) / 6.2831853 + 0.5) * N, k = floor(s), h = h11(k * 1.7 + seed), len = 0.22 + 0.78 * h;
  float at = 0.5 + (h11(k * 7.3 + seed) - 0.5) * 0.7, w = abs(fract(s) - at) / N * 6.2831853 * r * size;
  float v = smoothstep(0.0036, 0.0006, w) * smoothstep(len, len * 0.85, r), off = (fract(s) - 0.5) / N * 6.2831853;
  for (int j = 0; j < 3; j++) { float f = float(j), rr = (0.12 + 0.17 * f) * (0.9 + 0.2 * h11(k * 2.3 + f + seed)); v = max(v, smoothstep(0.0040, 0.0008, abs(r * (cos(off) + sin(off) * (h11(k * 3.7 + f) - 0.5)) - rr) * size) * step(0.42 + 0.14 * f, h11(k * 5.3 + f * 2.0 + seed))); }
  return vec2(v, r);
}
/** Tube colour of the rear picture for a linear signal. */
vec3 crtPhosphor(vec3 c) { float l = dot(c, vec3(0.25, 0.60, 0.15)); return mix(vec3(l) * vec3(0.62, 0.98, 0.94), c, 0.34); }
`;

export const SURF_VERT = /* glsl */`
in vec4 tangent; in vec2 uv1; in vec4 info;
uniform mat4 uParts[${NPART}]; uniform vec4 uMatA[${NMAT}], uMatB[${NMAT}]; uniform float uWet[${NMAT}];
flat out float vWet; out vec3 vP; out vec3 vN; out vec4 vT; out vec4 vUv; out float vWear;
flat out vec4 vAlb; flat out vec4 vPrm; flat out vec4 vId; flat out vec3 vCrt; flat out float vCrtGain;
uniform sampler2D uEnvMap;
void main() {
  mat4 M = uParts[int(info.z + 0.5)];
  vec4 p = M * vec4(position, 1.0);
  vP = p.xyz; vN = mat3(M) * normal; vT = vec4(mat3(M) * tangent.xyz, tangent.w);
  vUv = vec4(uv, uv1); vWear = info.y / 255.0; vId = vec4(info.x, info.z, info.w, 0.0);
  int m = int(info.x + 0.5);
#ifdef INST
  vAlb = vec4(0.05, 0.05, 0.05, 0.5); vPrm = vec4(0.0); vWet = 0.0;
#else
  vAlb = uMatA[m]; vPrm = uMatB[m]; vWet = uWet[m];
#endif
  // What the rear camera is seeing, on average: the probe, looking aft.
  vec3 aft = textureLod(uEnvMap, vec2(0.5, 1.0), 4.0).rgb;
  float mean = dot(aft, vec3(0.25, 0.6, 0.15));
  vCrtGain = 0.30 / (mean + 0.035); vCrt = aft * vCrtGain;
  gl_Position = projectionMatrix * modelViewMatrix * p;
}
`;

const PL = (k) => { const p = PLACE[k]; return `vec4(${(p.x / ATLAS).toFixed(6)}, ${(p.y / ATLAS).toFixed(6)}, ${(p.w / ATLAS).toFixed(6)}, ${(p.h / ATLAS).toFixed(6)})`; };

export const SURF_FRAG = /* glsl */`
in vec3 vP; in vec3 vN; in vec4 vT; in vec4 vUv; in float vWear;
flat in float vWet; flat in vec4 vAlb; flat in vec4 vPrm; flat in vec4 vId; flat in vec3 vCrt; flat in float vCrtGain;
layout(location = 0) out vec4 fragColor;
${ENV_GLSL}
${COMMON}
uniform sampler2DArray uXfer; uniform float uXferOn; uniform float uXferS[${EMITTERS + 2}];   // scales: direct, bounce, emit 0..7
uniform sampler2DArray uDetail;
uniform sampler2DShadow uShadow; uniform sampler2D uShadowZ; uniform mat4 uShadowM[${NLUM}];
uniform vec3 uFill[4]; uniform float uSpecGain; uniform vec3 uLumSH[4]; uniform vec3 uEmit[${EMITTERS}]; uniform vec3 uEmitP[${EMITTERS}];
uniform vec4 uLamps[${NLAMP * 2}];      // xyz ends, w radius then emitter group
uniform float uAft;       // the right display is showing the rear picture
#ifdef INST
uniform sampler2D uAtlas; uniform sampler2D uScope; uniform float uScopeOn; uniform float uScopeMirror;
uniform float uGauge[16]; uniform vec4 uNum; uniform vec4 uSay[2]; uniform vec4 uWave[${NWAVE / 4}]; uniform float uCut;
uniform vec4 uDead;       // display faults: dead line, dead column, tear, snow
#endif
uniform vec3 uCrack;      // how badly each display's glass is broken

// --- baked light -----------------------------------------------------------

struct Light { vec3 sky, bounce, lamp, bent; float ao, vis; float E[${EMITTERS}]; };

Light gather(vec3 n, vec3 ng, float dim) {
  Light o; float D[9]; vec3 B0, B1;
  if (uXferOn > 0.5) {
    vec4 a = textureLod(uXfer, vec3(vUv.zw, 0.0), 0.0), b = textureLod(uXfer, vec3(vUv.zw, 1.0), 0.0), c = textureLod(uXfer, vec3(vUv.zw, 2.0), 0.0);
    vec4 d = textureLod(uXfer, vec3(vUv.zw, 3.0), 0.0), e = textureLod(uXfer, vec3(vUv.zw, 4.0), 0.0), f = textureLod(uXfer, vec3(vUv.zw, 5.0), 0.0);
    D[0] = a.r * a.r * uXferS[0]; float k = D[0] * 2.0, k2 = D[0] * 2.4;
    vec3 q = (a.gba * 2.0 - 1.0) * 1.7321 * D[0]; D[1] = q.x; D[2] = q.y; D[3] = q.z;
    D[4] = (b.r * 2.0 - 1.0) * k; D[5] = (b.g * 2.0 - 1.0) * k; D[7] = (b.b * 2.0 - 1.0) * k; D[8] = (b.a * 2.0 - 1.0) * k; D[6] = (c.r * 2.0 - 1.0) * k2;
    o.ao = c.g; B0 = d.rgb * d.rgb * uXferS[1]; B1 = (e.rgb * 2.0 - 1.0) * 1.7321;
    o.E[0] = c.b * c.b * uXferS[2]; o.E[1] = c.a * c.a * uXferS[3]; o.E[2] = d.a * d.a * uXferS[4]; o.E[3] = e.a * e.a * uXferS[5];
    o.E[4] = f.r * f.r * uXferS[6]; o.E[5] = f.g * f.g * uXferS[7]; o.E[6] = f.b * f.b * uXferS[8]; o.E[7] = f.a * f.a * uXferS[9];
  } else {
    // No bake yet, or none coming: STANDIN.
    float w = ${g(STANDIN.sky[0])} + ${g(STANDIN.sky[1])} * max(dot(ng, normalize(vec3(0.0, 0.3, -1.0))), 0.0), l = 0.282095 * w;
    vec3 ln = ${gv(STANDIN.skyLean)} * l; D[0] = l; D[1] = ln.x; D[2] = ln.y; D[3] = ln.z; for (int i = 4; i < 9; i++) D[i] = 0.0;
    B0 = ${gv(STANDIN.bounce)}; B1 = ${gv(STANDIN.bounceLean)}; o.ao = 0.8;
    const float K[${EMITTERS}] = float[${EMITTERS}](${STANDIN.lamps.map(g).join(', ')});
    for (int i = 0; i < ${EMITTERS}; i++) { vec3 r = uEmitP[i] - vP; o.E[i] = K[i] * max(dot(ng, normalize(r)), 0.0) / (dot(r, r) + 0.02); }
  }
  o.vis = D[0] / 0.282095;
  o.bent = normalize(vec3(D[3], D[1], D[2]) + ng * 0.02 * D[0]);
  vec3 s = vec3(0.0); for (int i = 0; i < 9; i++) s += env_sh(i) * D[i];
  for (int i = 0; i < 4; i++) s += uFill[i] * dim * D[i];
  // Relief in light that has no direction of its own: compare the bumped normal
  // with the smooth one against where the light is mostly coming from.
  float g0 = 0.30 + max(dot(ng, o.bent), 0.0), g1 = 0.30 + max(dot(n, o.bent), 0.0);
  float r = clamp(g1 / g0, 0.25, 2.4);
  o.sky = max(s, vec3(0.0)) * r;
  vec3 L0 = env_sh(0) + uLumSH[0] + uFill[0] * dim;
  vec3 t = L0 + (env_sh(1) + uLumSH[1] + uFill[1] * dim) * B1.x + (env_sh(2) + uLumSH[2] + uFill[2] * dim) * B1.y + (env_sh(3) + uLumSH[3]) * B1.z;
  o.bounce = max(t, L0 * 0.15) * B0 * sqrt(r);
  o.lamp = vec3(0.0);
  for (int i = 0; i < ${EMITTERS}; i++) {
    vec3 dl = normalize(uEmitP[i] - vP); vec3 col = uEmit[i] * dim;
    if (i == ${EMIT.SCREEN_R}) col *= mix(vec3(1.0), crtPhosphor(vCrt), uAft);
    o.lamp += col * o.E[i] * clamp((0.35 + max(dot(n, dl), 0.0)) / (0.35 + max(dot(ng, dl), 0.0)), 0.3, 2.2);
  }
  return o;
}

// --- luminaries ------------------------------------------------------------

/** The fill as something to be reflected. */
vec3 skylight(vec3 d, float dim) { return dim * max(uFill[0] * 0.282095 + (uFill[1] * d.y + uFill[2] * d.z) * 0.488603, vec3(0.0)) * uSkyGain * 0.6; }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float shadow(int k, vec3 p, vec3 ng, float nl) {
  vec4 q = uShadowM[k] * vec4(p + ng * (0.0016 + 0.0050 * (1.0 - nl)), 1.0);
  vec2 c = q.xy; float lo = float(k) / 3.0;
  if (c.x < lo + 0.004 || c.x > lo + 0.3293 || c.y < 0.004 || c.y > 0.996) return 0.0;
#ifdef LITE
  // One look, and the filtering the card does for nothing.
  return texture(uShadow, vec3(c, q.z - 0.0010));
#else
  float a0 = ign(gl_FragCoord.xy) * 6.2832; mat2 R = mat2(cos(a0), sin(a0), -sin(a0), cos(a0));
  const vec2 T = vec2(1.0 / 3072.0, 1.0 / 1024.0);
  float rad;
  // Penumbra from what is actually in the way: a luminary is a glow, not a point.
  float zb = 0.0, nb = 0.0;
  for (int i = 0; i < 8; i++) { float f = sqrt((float(i) + 0.5) / 8.0), a = float(i) * 2.39996; vec2 o = R * vec2(cos(a), sin(a)) * f * 15.0; float z = textureLod(uShadowZ, c + o * T, 0.0).r; if (z < q.z - 0.0012) { zb += z; nb += 1.0; } }
  if (nb < 0.5) return 1.0;
  rad = clamp((q.z - zb / nb) * 3.4 * 0.050 / 2.5 * 1024.0, 1.3, 16.0);
  int n = k == 0 ? 14 : 9; float s = 0.0;
  for (int i = 0; i < n; i++) { float f = sqrt((float(i) + 0.5) / float(n)), a = float(i) * 2.39996; s += texture(uShadow, vec3(c + R * vec2(cos(a), sin(a)) * f * rad * T, q.z - 0.0006)); }
  return s / float(n);
#endif
}

// --- material --------------------------------------------------------------

vec4 det(vec2 uv, float layer) { return texture(uDetail, vec3(uv, layer)); }

#ifdef INST
/** The atlas, by the gradients of the undistorted face so that a torn picture does not sparkle. */
vec3 atlas(vec4 r, vec2 q, vec2 gx, vec2 gy) { return textureGrad(uAtlas, r.xy + r.zw * clamp(q, vec2(0.0), vec2(1.0)), gx * r.zw * 0.8, gy * r.zw * 0.8).rgb; }
float span(float x, float a, float b, float w) { return clamp((x - a) / w + 0.5, 0.0, 1.0) * clamp((b - x) / w + 0.5, 0.0, 1.0); }
float seg(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
vec3 snow(vec2 uv, float t) { float n = h21(floor(uv * vec2(190.0, 130.0)) + floor(t * 24.0) * 17.3); return vec3(n * n); }
/** One of the changing words, anchored at a point, its capitals cap of the page high. */
float word(float id, vec2 q, vec2 at, float cap, float A, float right, vec2 gx, vec2 gy) {
  vec2 s = vec2(${(WORD.w / WORD.cap).toFixed(5)} * cap / A, ${(WORD.h / WORD.cap).toFixed(5)} * cap), l = (q - at) / s + vec2(right, 0.5);
  if (l.x <= 0.0 || l.x >= 1.0 || l.y <= 0.0 || l.y >= 1.0) return 0.0;
  const vec4 R = ${PL('words')}; vec2 c = vec2(mod(id + 0.5, ${WORD.cols}.0) - 0.5, floor((id + 0.5) / ${WORD.cols}.0)), z = R.zw * vec2(${(1 / WORD.cols).toFixed(6)}, ${(PLACE.words.w / WORD.cols && WORD.h / PLACE.words.h).toFixed(6)});
  return textureGrad(uAtlas, R.xy + (floor(c + 0.01) + l) * z, gx / s * z * 0.8, gy / s * z * 0.8).r;
}
/** A number of n digits by its right edge; a per cent sign after it if asked. */
float number(float v, int n, bool pct, vec2 q, vec2 at, float cap, float A, vec2 gx, vec2 gy) {
  vec2 s = vec2(${(DIGIT.w / DIGIT.cap).toFixed(5)} * cap / A, ${(DIGIT.h / DIGIT.cap).toFixed(5)} * cap); vec2 l = (at - q) / s; l.y = 0.5 - l.y; if (pct) l.x -= 1.0;
  float k = floor(l.x); if (k < (pct ? -1.0 : 0.0) || k >= float(n) || l.y <= 0.0 || l.y >= 1.0) return 0.0;
  float d = k < 0.0 ? 10.0 : mod(floor(v / pow(10.0, k) + 1e-3), 10.0); if (pct && k > 0.5 && v < pow(10.0, k)) return 0.0;
  const vec4 R = ${PL('digits')}; vec2 z = R.zw * vec2(${(1 / DIGIT.set.length).toFixed(6)}, 1.0);
  return textureGrad(uAtlas, R.xy + (vec2(d + 1.0 - fract(l.x), l.y)) * z, gx / s * z * 0.8, gy / s * z * 0.8).r;
}
float wave(int i) { i = clamp(i, 0, ${NWAVE - 1}); return uWave[i >> 2][i & 3]; }
#endif

void main() {
  vec3 ng = normalize(vN); vec3 V = normalize(uEye - vP);
  if (!gl_FrontFacing) ng = -ng;
  vec3 T = normalize(vT.xyz - ng * dot(vT.xyz, ng)), Bt = cross(ng, T) * vT.w;
  vec3 alb = vAlb.rgb, emi = vec3(0.0); float rough = vAlb.a, metal = vPrm.x, coat = vPrm.z, aniso = 0.0, seed = vId.z;
  int kind = int(vPrm.y + 0.5); vec3 n = ng; vec2 bump = vec2(0.0);
  float cav = 1.0, film = 1.0, sheen = 0.0; // cavity darkening, and how much grime may settle
  vec2 uv = vUv.xy + vec2(h11(seed + 1.0), h11(seed + 7.0)) * 0.7;

#ifndef INST
  float sc = vPrm.w;
  vec4 blot = det(uv * 1.7, ${DETAIL.HAMMER}.0);
  if (kind == 0) {                        // painted steel
    vec4 h = det(uv * sc, ${DETAIL.HAMMER}.0), c = det(uv * sc, ${DETAIL.CHIP}.0), s = det(uv * sc * 1.15, ${DETAIL.SCRATCH}.0);
    bump = (h.xy * 2.0 - 1.0) * 0.22 + (s.xy * 2.0 - 1.0) * 0.5;
    vec4 big = det(uv * sc * 0.45 + 0.37, ${DETAIL.CHIP}.0);   // flakes a few centimetres apart, nibbled by smaller ones
    // Edges wear through in long runs, so what breaks them up is slow; flakes in
    // the open are smaller and rarer. Anything finer than a pixel is averaged.
    float foot = length(fwidth(vP)), fine = 1.0 - smoothstep(0.0012, 0.0035, foot);
    float wear = vWear * 0.62 + big.b * 0.34 + mix(0.5, c.b, fine) * 0.12 + (blot.a - 0.5) * 0.16, soft = 0.03 + 0.09 * (1.0 - fine) + 0.05 * vWear;
    float primer = smoothstep(0.70 - soft, 0.70 + soft, wear), bare = smoothstep(0.745 - soft, 0.745 + soft, wear);
    float sk = smoothstep(0.46, 0.30, s.b);
    alb *= 0.82 + 0.36 * blot.a; alb = mix(alb, alb * 1.9 + 0.035, sk * 0.65);
    alb = mix(alb, vec3(0.150, 0.092, 0.060), primer); alb = mix(alb, vec3(0.46, 0.45, 0.43) * (0.65 + 0.35 * s.a), bare);
    metal = bare * 0.9; rough = mix(rough + (blot.a - 0.5) * 0.22, 0.36, bare); coat *= 1.0 - primer;
    bump = bump * (1.0 - 0.6 * bare) + (big.xy * 2.0 - 1.0) * (primer - bare) * 0.8;
    if (vWet > 0.0) {                     // a skin of water in patches, crazed varnish showing through it, beads
      vec4 w = det(uv * 5.1 + 0.4, ${DETAIL.WRINKLE}.0), d = det(uv * 3.3 + 0.17, ${DETAIL.DROPS}.0);
      float skin = smoothstep(0.40, 0.66, blot.a * 0.7 + big.a * 0.35 + (w.b - 0.5) * 0.10) * vWet;
      rough = mix(rough, 0.21, skin * 0.85); bump += (w.xy * 2.0 - 1.0) * 0.55 * skin; alb *= 1.0 - 0.18 * skin;
      float bead = d.a * vWet * smoothstep(0.25, 0.55, blot.a + 0.12); bump = mix(bump, (d.xy * 2.0 - 1.0) * 1.35, bead); rough = mix(rough, 0.10, bead);
      sheen = vWet * (0.35 + 0.65 * max(skin, bead)) * (1.0 - primer);
    }
  } else if (kind == 1) {                 // bare metal, brushed along u
    vec4 s = det(uv * vec2(sc * 0.6, sc * 2.0), ${DETAIL.SCRATCH}.0);
    bump = (s.xy * 2.0 - 1.0) * 0.35; alb *= 0.74 + 0.36 * s.a; rough = clamp(rough + (s.a - 0.5) * 0.18 + (blot.a - 0.5) * 0.25, 0.12, 0.9);
    alb = mix(alb, alb * vec3(0.62, 0.55, 0.46), smoothstep(0.45, 0.85, blot.a) * 0.55); aniso = 0.55;
  } else if (kind == 5) {                 // rubber, jacket
    vec4 h = det(uv * sc, ${DETAIL.HAMMER}.0); bump = (h.xy * 2.0 - 1.0) * 0.18; alb *= 0.8 + 0.5 * blot.a; rough += (blot.a - 0.5) * 0.2;
  } else if (kind == 7) {                 // Bakelite, old plastic
    vec4 s = det(uv * sc, ${DETAIL.SCRATCH}.0); bump = (s.xy * 2.0 - 1.0) * 0.25; coat *= 0.75 + 0.25 * s.b; rough += (blot.a - 0.5) * 0.2; alb = mix(alb, alb * 1.9 + 0.01, smoothstep(0.5, 0.95, vWear) * 0.5);
  }
#else
  int id = int(vId.x + 0.5); vec2 u = vUv.xy;
  float juice = uPower * (1.0 - uFlicker * step(0.55, h11(floor(uTime * 23.0)))), glim = juice * (0.94 + 0.06 * sin(uTime * 41.0));
  coat = 0.0; rough = 0.5;
  if (id >= ${INST.SCREEN} && id < ${INST.SCREEN + DISPLAYS.length}) {
    // The displays. q is the glass from its top left; every live mark is drawn
    // here, analytically, against furniture painted in the atlas.
    const vec3 WHITE = vec3(0.70, 0.94, 0.89), TEAL = vec3(0.150, 0.640, 0.500), AMBER = vec3(1.0, 0.500, 0.095);
    int k = id - ${INST.SCREEN}; float A = k == 0 ? ${(DISPLAYS[0].gx / DISPLAYS[0].gy).toFixed(5)} : k == 1 ? ${(DISPLAYS[1].gx / DISPLAYS[1].gy).toFixed(5)} : ${(DISPLAYS[2].gx / DISPLAYS[2].gy).toFixed(5)};
    vec2 q = vec2(u.x, 1.0 - u.y), gx = vec2(dFdx(u.x), -dFdx(u.y)), gy = vec2(dFdy(u.x), -dFdy(u.y)); vec2 w = abs(gx) + abs(gy);
    float broke = k == 0 ? uCrack.x : k == 1 ? uCrack.y : uCrack.z, fr = floor(uTime * 24.0), sk = float(k) * 3.7;
    vec2 pit = k == 0 ? vec2(0.78, 0.30) : k == 1 ? vec2(0.30, 0.62) : vec2(0.36, 0.40);
    vec2 ck = crackAt(vec2(q.x * A, q.y), vec2(pit.x * A, pit.y), broke * 0.95, 5.0 + sk);
    // A failing driver shifts whole lines, and now and then the lot rolls.
    float roll = uFlicker * smoothstep(0.35, 0.8, vnoise(vec2(uTime * 1.7, 3.0 + sk))); if (roll > 0.02) q.y = fract(q.y + roll * uTime * 1.35);
    float tear = step(0.9998 - 0.18 * (uFlicker + uDead.z), h21(vec2(floor(q.y * 34.0) + sk, fr))); q.x += tear * (h11(fr + sk) - 0.5) * 0.10 + (h21(vec2(floor(q.y * 150.0), fr)) - 0.5) * 0.020 * uFlicker;
    vec3 c = vec3(0.0);
    if (k == 0) {
      vec3 a = atlas(${PL('flight')}, q, gx, gy); c = a.r * WHITE + a.g * TEAL * 0.85 + a.b * AMBER;
      vec2 p = (q - vec2(${SCR.flight.dial[0]}, ${SCR.flight.dial[1]})) * vec2(A, 1.0) / ${SCR.flight.dial[2].toFixed(4)}; float e = w.y / ${SCR.flight.dial[2].toFixed(4)};
      float th = mix(${SCR.flight.sweep[0].toFixed(5)}, ${SCR.flight.sweep[1].toFixed(5)}, uGauge[0]); vec2 d = vec2(sin(th), -cos(th));
      float nd = min(seg(p, vec2(0.0), d * 0.70) - 0.016, length(p) - 0.060); c = mix(c, AMBER * 1.15, clamp(0.5 - nd / e, 0.0, 1.0));
      c += WHITE * 1.1 * number(uNum.x, 3, false, q, vec2(${SCR.flight.speed[0]} + 1.5 * ${(DIGIT.w / DIGIT.cap * SCR.flight.speed[2]).toFixed(5)} / A, ${SCR.flight.speed[1]}), ${SCR.flight.speed[2]}, A, gx, gy);
      c += AMBER * 1.1 * number(uNum.y, 3, true, q, vec2(${SCR.flight.thrust[0]}, ${SCR.flight.thrust[1]}), ${SCR.flight.thrust[2]}, A, gx, gy);
      { // thrust, asked for
        const vec4 b = vec4(${SCR.flight.ladder.slice(0, 4).map((v) => v.toFixed(4)).join(', ')}); const float N = ${SCR.flight.ladder[4]}.0; float s = (b.w - q.y) / (b.w - b.y) * N, i = floor(s);
        if (i >= 0.0 && i < N) { float x = span(q.x, b.x, b.z, w.x) * span(fract(s), 0.16, 0.84, w.y / (b.w - b.y) * N), on = step(i + 0.5, uGauge[2] * N); c += x * mix(TEAL * 0.13, uGauge[7] > 0.3 ? AMBER : vec3(0.36, 0.86, 0.72), on); }
      }
      float bad = uSay[1].y, blink = bad > 1.5 ? step(0.35, fract(uTime * 1.9)) : 1.0;
      c += (bad > 0.5 ? AMBER * 1.2 : WHITE) * blink * word(uSay[0].x, q, vec2(0.962, ${SCR.flight.foot}), 0.038, A, 1.0, gx, gy);
    } else if (k == 1) {
      vec3 a = atlas(${PL('audio')}, q, gx, gy); c = a.r * WHITE + a.g * TEAL * 0.85 + a.b * AMBER;
      { // six channels, in the order signature.js keeps them
        float x = (q.x - ${SCR.audio.col[0]}) / ${SCR.audio.col[1]}, i = floor(x), N = ${SCR.audio.bars[2]}.0, s = (${SCR.audio.bars[1]} - q.y) / ${(SCR.audio.bars[1] - SCR.audio.bars[0]).toFixed(4)} * N, j = floor(s);
        if (i >= 0.0 && i < 6.0 && j >= 0.0 && j < N) {
          float cell = span((x - i) * ${SCR.audio.col[1]}, 0.5 * ${(SCR.audio.col[1] - SCR.audio.col[2]).toFixed(4)}, 0.5 * ${(SCR.audio.col[1] + SCR.audio.col[2]).toFixed(4)}, w.x) * span(fract(s), 0.18, 0.82, w.y / ${(SCR.audio.bars[1] - SCR.audio.bars[0]).toFixed(4)} * N);
          float val = uGauge[8 + int(i)] * N + (h21(vec2(i, floor(uTime * 12.0))) - 0.5) * 0.5, on = step(j + 0.5, val), hot = step(uNum.w * N, j + 0.5);
          if (uDead.y > 0.5 && i == 3.0) on *= step(0.5, h11(j + floor(uTime * 3.0)));
          c += cell * mix(TEAL * 0.115, mix(vec3(0.36, 0.86, 0.72), AMBER * 1.15, hot), on);
        }
      }
      { // the trace: bearing across, port to starboard, and how much of the hull is ringing
        const vec4 b = vec4(${SCR.audio.trace.map((v) => v.toFixed(4)).join(', ')}); float x = (q.x - b.x) / (b.y - b.x) * ${NWAVE - 1}.0; int i = int(floor(x));
        if (x > 0.0 && x < ${NWAVE - 1}.0 && q.y > b.z - 0.02 && q.y < b.w + 0.03) {
          vec2 sc = vec2((b.y - b.x) * A / ${NWAVE - 1}.0, b.w - b.z), p = vec2(fract(x) * sc.x, b.w - q.y); float d = 9.0;
          for (int j = -1; j <= 1; j++) d = min(d, seg(p, vec2(float(j) * sc.x, wave(i + j) * sc.y), vec2(float(j + 1) * sc.x, wave(i + j + 1) * sc.y)));
          float y = p.y / sc.y; c += mix(vec3(0.30, 0.80, 0.66), AMBER * 1.2, smoothstep(0.42, 0.75, y)) * (clamp(0.5 - (d - 0.0022) / w.y, 0.0, 1.0) + 0.14 * exp(-d * 70.0));
        }
      }
      float bad = uSay[1].z; c += (bad > 0.5 ? AMBER * 1.2 : WHITE) * (bad > 1.5 ? step(0.35, fract(uTime * 1.9)) : 1.0) * word(uSay[0].y, q, vec2(0.960, ${SCR.audio.foot}), 0.034, A, 1.0, gx, gy);
    } else if (uAft < 0.5) {
      vec3 a = atlas(${PL('cloud')}, q, gx, gy); c = a.r * WHITE + a.g * TEAL * 0.85 + a.b * AMBER;
      c += (uSay[0].z > ${SAY.ON}.0 - 0.5 ? WHITE : TEAL) * word(uSay[0].z, q, vec2(0.945, ${SCR.cloud.row[0]}), 0.036, A, 1.0, gx, gy);
      c += (uSay[0].w > ${SAY.SCAN}.0 + 0.5 ? AMBER * 1.1 : WHITE) * word(uSay[0].w, q, vec2(0.945, ${SCR.cloud.row[1]}), 0.036, A, 1.0, gx, gy);
      c += (uNum.z < 20.0 ? AMBER * 1.2 : WHITE) * number(uNum.z, 3, true, q, vec2(0.945, ${SCR.cloud.row[2]}), 0.038, A, gx, gy);
      const vec4 b = vec4(${SCR.cloud.bar.slice(0, 4).map((v) => v.toFixed(4)).join(', ')}); const float N = ${SCR.cloud.bar[4]}.0; float s = (q.x - b.x) / (b.z - b.x) * N, i = floor(s);
      if (i >= 0.0 && i < N) { float v = uGauge[3] * N + (h11(floor(uTime * 9.0)) - 0.5) * 0.8 + 0.6; c += span(q.y, b.y, b.w, w.y) * span(fract(s), 0.18, 0.82, w.x / (b.z - b.x) * N) * mix(TEAL * 0.16, vec3(0.30, 0.80, 0.66), step(i + 0.5, v)); }
      c += WHITE * word(uSay[1].x, q, vec2(${SCR.cloud.word[0]}, ${SCR.cloud.word[1]}), 0.044, A, 0.0, gx, gy);
    } else {
      // It has cut to the camera on the tail, by itself. Hard cut, picture not
      // yet locked: a frame of nothing, then two rolls, slowing.
      const vec4 b = vec4(${SCR.aft.box.map((v) => v.toFixed(4)).join(', ')}); vec2 p = (q - b.xy) / (b.zw - b.xy); float t = uCut;
      vec3 a = atlas(${PL('aft')}, q, gx, gy); c = a.r * WHITE + a.g * TEAL * 0.6 + a.b * AMBER * 1.1;
      if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) {
        float slip = 2.3 * exp(-t * 3.4) * step(t, 2.0); p.y = fract(p.y + slip); float bar = slip > 0.01 ? smoothstep(0.055, 0.040, abs(p.y - 0.96)) : 0.0;
        p.x += (h21(vec2(floor(p.y * 120.0), fr)) - 0.5) * (0.0040 + 0.05 * exp(-t * 6.0) + 0.03 * uFlicker);
        vec2 su = vec2(mix(p.x, 1.0 - p.x, uScopeMirror), 1.0 - p.y), tx = vec2(1.0 / 256.0, 1.0 / 160.0); vec3 g = vec3(0.0);
        if (uScopeOn > 0.5) {
          g = textureLod(uScope, su, 0.0).rgb * 0.52 + (textureLod(uScope, su + tx * vec2(1.6, 0.0), 0.0).rgb + textureLod(uScope, su - tx * vec2(1.6, 0.0), 0.0).rgb) * 0.15 + (textureLod(uScope, su + tx * vec2(0.0, 1.8), 0.0).rgb + textureLod(uScope, su - tx * vec2(0.0, 1.8), 0.0).rgb) * 0.09;
          vec3 hb = textureLod(uScope, su + tx * vec2(5.0, 4.0), 0.0).rgb + textureLod(uScope, su + tx * vec2(-5.0, 4.0), 0.0).rgb + textureLod(uScope, su + tx * vec2(5.0, -4.0), 0.0).rgb + textureLod(uScope, su + tx * vec2(-5.0, -4.0), 0.0).rgb;
          g = mix(g * vCrtGain, hb * 0.25 * vCrtGain, 0.24);
          // Crushed blacks, a shoulder that clips, gain noise in the dark.
          g = max(g - 0.035, 0.0); g = g * g * 3.4 / (g * g * 2.6 + g * 1.5 + 0.10);
        } else c += WHITE * word(${SAY.NOPIC}.0, q, vec2(0.40, 0.55), 0.040, A, 0.0, gx, gy);
        g = crtPhosphor(g) * (1.0 - bar) + snow(p, uTime) * (0.045 + 0.55 * uDead.w + 0.5 * uFlicker + (uScopeOn > 0.5 ? 0.0 : 0.30) + 0.8 * exp(-t * 9.0));
        float ln = p.y * 132.0; g *= 1.0 - 0.40 * (0.5 + 0.5 * cos(ln * 6.2832)) * smoothstep(1.0, 0.35, w.y / (b.w - b.y) * 132.0);
        c += g * 0.72 * (1.0 - 0.25 * dot(p - 0.5, p - 0.5) * 2.0);
      }
    }
    // Faults: dead lines, snow, and a pool of nothing round the pit of a crack.
    c = mix(c, vec3(0.0), step(0.5, uDead.x) * smoothstep(0.010, 0.005, abs(q.y - 0.31 - 0.17 * float(k)))); c += snow(u + sk, uTime).x * TEAL * (0.35 * uDead.w + 0.22 * uFlicker);
    if (broke > 0.0) { float dead = smoothstep(0.20, 0.13, ck.y + 0.06 * vnoise(q * 40.0)), bleed = step(0.90 - 0.10 * broke, h11(floor(q.x * 120.0) + sk)) * smoothstep(0.9, 0.2, ck.y); c = mix(c, TEAL * 0.22, bleed * 0.8); c *= 1.0 - dead; }
    c *= 0.965 + 0.035 * sin((q.y + uTime * 0.13) * 6.2832);
    emi = (c * 0.80 + vec3(0.0010, 0.0036, 0.0032)) * juice; alb = vec3(0.012, 0.014, 0.014); rough = 0.35;
  } else if (id >= ${INST.GLOW} && id < ${INST.GLOW + EMITTERS}) {
    // A lens with a lamp behind it. How it looks is capped; what it throws is not.
    vec3 e = uEmit[id - ${INST.GLOW}]; float L = max(e.r, max(e.g, e.b)); bool red = id == ${INST.GLOW + EMIT.ALARM};
    float hot = red ? 0.72 + 0.28 * cos(u.x * 40.0 * 6.2832) : 0.55 + 1.7 * smoothstep(0.1, 0.9, 1.0 - abs(u.y * 2.0 - 1.0));
    alb = red ? vec3(0.075, 0.010, 0.008) : vec3(0.24, 0.19, 0.13); coat = 1.0; rough = 0.28;
    emi = e / max(L, 1e-3) * (red ? 5.0 : 1.55) * (1.0 - exp(-L / (red ? 160.0 : 40.0))) * hot;
  } else {
    vec4 a = texture(uAtlas, u); vec4 s = det(vP.xy * 5.0 + vP.z, ${DETAIL.SCRATCH}.0), b = det(vP.yx * 2.7 + vP.z, ${DETAIL.HAMMER}.0); float worn = smoothstep(0.86, 0.58, b.a * 0.6 + det(vP.xy * 7.0, ${DETAIL.CHIP}.0).b * 0.5);
    vec3 base = vec3(0.022, 0.022, 0.023), ink = vec3(0.56, 0.54, 0.47); rough = 0.46; float cover = a.r * mix(0.35, 1.0, worn);
    if (id == ${INST.STENCIL_GREEN}) { base = ${vecOf('green')} * (0.86 + 0.28 * b.a); ink = vec3(0.026, 0.030, 0.026); }
    else if (id == ${INST.STENCIL_NAVY}) { base = ${vecOf('navy')} * (0.86 + 0.28 * b.a); ink = vec3(0.30, 0.31, 0.31); cover *= 0.8; }
    else if (id == ${INST.PLATE_ALU}) { base = vec3(0.50, 0.50, 0.485) * (0.75 + 0.35 * s.a); ink = vec3(0.030); metal = 1.0 - cover; rough = 0.36 + 0.2 * (b.a - 0.5); }
    alb = mix(base, ink, cover); bump = (s.xy * 2.0 - 1.0) * 0.15;
  }
#endif

  n = normalize(n + T * bump.x + Bt * bump.y);
  float dim = steady(); Light L = gather(n, ng, dim);

  // Dirt lives where the baker says nothing can reach, and dust where it falls.
#ifndef INST
  float corner = 1.0 - smoothstep(0.25, 0.92, L.ao);
#ifdef LITE
  vec4 gd = blot;
#else
  vec4 gd = det(vP.xz * 2.3 + vP.y, ${DETAIL.CHIP}.0);
#endif
  float gr = clamp(corner * (0.55 + 0.9 * gd.b) , 0.0, 1.0) * film; alb = mix(alb, vec3(0.018, 0.016, 0.013), gr * 0.72); rough = mix(rough, 0.92, gr * 0.7); metal *= 1.0 - gr * 0.6; coat *= 1.0 - gr;
  float dust = smoothstep(0.45, 0.95, ng.y) * smoothstep(0.35, 0.75, gd.a + 0.25) * (kind == 1 ? 0.10 : 0.14) * (1.0 - 0.7 * vWet) * (1.0 - vWear); alb = mix(alb, vec3(0.215, 0.205, 0.180), dust); rough = mix(rough, 0.95, dust); coat *= 1.0 - dust;
#endif
  rough = clamp(rough, 0.07, 1.0);
  // Normals that vary inside a pixel are roughness. This is what stops bevels sparkling.
  vec3 dnx = dFdx(n), dny = dFdy(n); float kr = min(0.5 * (dot(dnx, dnx) + dot(dny, dny)), 0.18); rough = sqrt(sqrt(clamp(rough * rough * rough * rough + kr, 0.0, 1.0)));
  float nv = clamp(dot(n, V), 0.02, 1.0); vec3 f0 = mix(vec3(0.04), alb, metal), diff = alb * (1.0 - metal) * cav;

  float open = clamp(L.vis * 14.0, 0.0, 1.0);
  vec3 sky = L.sky * uSkyGain, bnc = L.bounce * uSkyGain, col = diff * (sky + bnc + L.lamp);

  // Mirror term: the windows where the ray finds one, the room where it does not.
  float so = clamp(pow(nv + L.ao, exp2(-16.0 * rough - 1.0)) - 1.0 + L.ao, 0.0, 1.0);
  vec3 nr = n; if (aniso > 0.0) { vec3 bn = normalize(cross(cross(Bt, V), Bt)); nr = normalize(mix(n, bn, aniso * 0.5)); }
  vec3 R = reflect(-V, nr); R = normalize(mix(R, n, rough * rough * 0.6));
  vec3 room = bnc * 1.15 + L.lamp * 0.8;
#ifdef LITE
  float pv = rough > 0.55 ? 0.35 * open : portals(vP, R, 0.02 + rough * rough * 1.1) * open;
#else
  float pv = portals(vP, R, 0.02 + rough * rough * 1.1) * open;
#endif
  vec3 mir = mix(room, env_radiance(R, rough) * uSpecGain + skylight(R, dim), pv);
  vec2 ab = envBRDF(rough, nv); col += mir * (f0 * ab.x + ab.y) * so * mix(cav, 1.0, 0.5);
  // What the light version leaves out is a second and third look for the window:
  // varnish and water take the answer the paint under them got.
#ifdef LITE
  if (coat + sheen > 0.01) {
    float F = 0.04 + 0.96 * pow(1.0 - nv, 5.0), k = clamp(coat + sheen * 1.6, 0.0, 1.0) * F; vec3 Rc = reflect(-V, n);
    col = col * (1.0 - F * coat) + mix(room, env_radiance(Rc, 0.16) * uSpecGain + skylight(Rc, dim), pv) * k * so;
  }
#else
  if (coat > 0.01) {
    float nc = clamp(dot(ng, V), 0.02, 1.0), F = (0.04 + 0.96 * pow(1.0 - nc, 5.0)) * coat; vec3 Rc = reflect(-V, normalize(mix(ng, n, 0.25)));
    col = col * (1.0 - F) + mix(room, env_radiance(Rc, 0.12) * uSpecGain + skylight(Rc, dim), portals(vP, Rc, 0.03) * open) * F * so;
  }

  // Water on the paint, over everything: it takes the window at a shallow angle
  // and breaks it up on whatever is under it. This is what says wet.
  if (sheen > 0.01) {
    float F = 0.035 + 0.965 * pow(1.0 - nv, 4.0); vec3 Rw = reflect(-V, n);
    col += (env_radiance(Rw, 0.22) * uSpecGain + skylight(Rw, dim)) * portals(vP, Rw, 0.10) * open * F * so * sheen * 1.6;
  }
#endif

  for (int i = 0; i < ${NLUM}; i++) {
    float up = max(uLCol[i].r, max(uLCol[i].g, uLCol[i].b)); float nl = dot(n, uLDir[i]), gl = dot(ng, uLDir[i]);
    if (up < 0.004 || gl <= 0.0 || L.vis < 0.0004) continue;
#ifdef LITE
    // The shadow map has the hull in it, so the window frames are in the shadow.
    float s = shadow(i, vP, ng, gl);
#else
    float s = portals(vP, uLDir[i], 0.022); if (s > 0.003) s *= shadow(i, vP, ng, gl);
#endif
    if (s < 0.003) continue;
    s *= smoothstep(0.0, 0.10, gl); nl = max(nl, 0.0);
    float sp = ggx(n, V, uLDir[i], max(rough * rough, 0.02)); vec3 F = f0 + (1.0 - f0) * pow(1.0 - max(dot(normalize(V + uLDir[i]), V), 0.0), 5.0);
    vec3 c = diff * nl + F * min(sp, 24.0) * PI * 0.35;
    if (coat > 0.01) c += vec3(0.04) * coat * min(ggx(ng, V, uLDir[i], 0.02), 40.0) * PI * 0.35;
    col += c * uLCol[i] * s;
  }
  // Highlights of the lamps. Each is a line; the point of it nearest the
  // reflected ray stands for the rest. Seen or not is the baker's word.
  vec3 Rm = reflect(-V, n);
#ifdef LITE
  const int LAMPS = ${NHOOD};
#else
  const int LAMPS = ${NHOOD + NSIDE};
#endif
  for (int i = 0; i < LAMPS; i++) {
    int j = i < ${NHOOD} || vP.x < 0.0 ? i : i + ${NSIDE}; vec4 a = uLamps[j * 2], b = uLamps[j * 2 + 1]; int g = int(b.w + 0.5); vec3 e = uEmit[g] * dim;
    if (L.E[g] < 2e-4 || e.r < 0.01) continue;
    vec3 l0 = a.xyz - vP, ld = b.xyz - a.xyz; float rl = dot(Rm, ld), ll = dot(ld, ld), t = clamp((dot(Rm, l0) * rl - dot(l0, ld)) / max(ll - rl * rl, 1e-6), 0.0, 1.0);
    vec3 l = l0 + ld * t, x = dot(l, Rm) * Rm - l; l += x * clamp(a.w / max(length(x), 1e-5), 0.0, 1.0); float d = length(l); l /= d; float up = dot(ng, l); if (up <= 0.0) continue;
    float al = rough * rough, om = min(2.0 * a.w * sqrt(ll) / (d * d), 1.5), seen = clamp(L.E[g] * 12.0 / om, 0.0, 1.0) * smoothstep(0.0, 0.12, up) * so;
    float k = ggx(n, V, l, clamp(al + a.w / (2.0 * d), 0.02, 1.0)) * om * al / (al + sqrt(ll) / (3.0 * d)); vec3 Fl = f0 + (1.0 - f0) * pow(1.0 - max(dot(normalize(V + l), V), 0.0), 5.0);
    col += e * Fl * min(k, 1.0) * seen;
    if (coat > 0.15) col += e * (0.04 * coat) * min(ggx(ng, V, l, clamp(0.02 + a.w / (2.0 * d), 0.02, 1.0)) * om * 0.02 / (0.02 + sqrt(ll) / (3.0 * d)), 1.0) * seen;
  }
  fragColor = vec4(max(col + emi * dim, vec3(0.0)), 1.0);
}
`;
function vecOf(name) { const m = MATERIALS.find((x) => x.name === name); return `vec3(${m.albedo.map((v) => v.toFixed(4)).join(', ')})`; }

// ---------------------------------------------------------------------------
// Glass
// ---------------------------------------------------------------------------

export const GLASS_VERT = /* glsl */`
in vec4 info;
out vec3 vP; out vec3 vN; out vec2 vUv; flat out float vKind; flat out float vSeed;
void main() { vP = position; vN = normal; vUv = uv; vKind = info.x; vSeed = info.w; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
export const GLASS_FRAG = /* glsl */`
in vec3 vP; in vec3 vN; in vec2 vUv; flat in float vKind; flat in float vSeed;
layout(location = 0) out vec4 fragColor;
${ENV_GLSL}
${COMMON}
uniform sampler2DArray uDetail; uniform vec3 uEmit[${EMITTERS}]; uniform vec3 uEmitP[${EMITTERS}]; uniform vec3 uCrack;
void main() {
  vec3 n = normalize(vN), V = normalize(uEye - vP); if (dot(n, V) < 0.0) n = -n;
  vec3 R = reflect(-V, n); float nv = clamp(dot(n, V), 0.0, 1.0), F = 0.042 + 0.958 * pow(1.0 - nv, 5.0); vec3 c = vec3(0.0); float a = 0.0;
  if (vKind > 1.5) {
    // A display's front glass: fingerprints, a tide line of dust, the window if
    // it can be seen in there, and cracks, which catch whatever light there is.
    int k = int(vKind + 0.5) - 2; float A = k == 0 ? ${(DISPLAYS[0].gx / DISPLAYS[0].gy).toFixed(5)} : k == 1 ? ${(DISPLAYS[1].gx / DISPLAYS[1].gy).toFixed(5)} : ${(DISPLAYS[2].gx / DISPLAYS[2].gy).toFixed(5)}, broke = k == 0 ? uCrack.x : k == 1 ? uCrack.y : uCrack.z;
    vec4 s = texture(uDetail, vec3(vUv * vec2(A, 1.0) * 0.55 + float(k) * 0.37, ${DETAIL.HAMMER}.0)), h = texture(uDetail, vec3(vUv * vec2(A, 1.0) * 0.9 + float(k) * 0.31, ${DETAIL.SCRATCH}.0));
    float smear = smoothstep(0.42, 0.80, s.a); vec2 e2 = abs(vUv * 2.0 - 1.0); float rim = smoothstep(0.90, 1.0, max(e2.x, e2.y));
    float pv = portals(vP, R, 0.010 + 0.05 * smear); c = env_radiance(R, 0.10 + 0.25 * smear) * pv * F * (0.6 + 1.4 * smear);   // coated
    vec3 amb = max(env_irradiance(n), vec3(0.0)) * 0.12 + (uEmit[${EMIT.HOOD_L} + k] * 0.0022 + uEmit[${EMIT.ALARM}] * 0.00002) * steady();
    float d = 0.010 + 0.024 * smear + 0.08 * rim * (0.5 + s.b) + 0.10 * smoothstep(0.44, 0.30, h.b); c += amb * d * 0.8; a = d * 0.30;
    vec2 pit = k == 0 ? vec2(0.78, 0.70) : k == 1 ? vec2(0.30, 0.38) : vec2(0.36, 0.60); vec2 ck = crackAt(vUv * vec2(A, 1.0), pit * vec2(A, 1.0), broke * 0.95, 5.0 + float(k) * 3.7);
    float cr = max(ck.x, smoothstep(0.10, 0.02, ck.y) * step(0.5, vnoise(vUv * 160.0)) * step(0.001, broke)); c += (amb * 1.4 + vec3(0.006, 0.018, 0.016) * steady()) * cr; a = max(a, cr * 0.55);
    for (int i = 0; i < ${NLUM}; i++) { float p = portals(vP, uLDir[i], 0.02); c += uLCol[i] * p * (0.04 * min(ggx(n, V, uLDir[i], 0.012 + 0.03 * smear), 60.0) + (d + cr) * 0.10 * max(dot(n, uLDir[i]), 0.0)); }
  } else {
    // Panes. The outside is already drawn, wet and scratched, by the pipeline;
    // what is added here is the inside of the ship hanging faintly in front of it.
    float film = texture(uDetail, vec3(vP.xy * 1.3 + vP.z, ${DETAIL.HAMMER}.0)).a;
    // A red room is a red window.
    c += uEmit[${EMIT.ALARM}] * 0.000040 * steady() * (0.92 + 0.16 * film) * (0.5 + 5.0 * F);
  }
  fragColor = vec4(c, a);
}
`;

// ---------------------------------------------------------------------------
// Shadow
// ---------------------------------------------------------------------------

export const SHADOW_VERT = /* glsl */`
in vec4 info; uniform mat4 uParts[${NPART}]; uniform mat4 uLightVP;
void main() { gl_Position = uLightVP * uParts[int(info.z + 0.5)] * vec4(position, 1.0); }
`;
export const SHADOW_FRAG = /* glsl */`
layout(location = 0) out vec4 fragColor;
void main() { fragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0); }
`;
