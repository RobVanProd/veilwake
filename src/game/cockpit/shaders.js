// How the cockpit is lit and what it is made of.
//
//   SURF_VERT / SURF_FRAG   everything solid; with INST defined, also every
//                           instrument face, placard, lamp and screen
//   GLASS_VERT / GLASS_FRAG watch-glasses and window panes: reflections only
//   SHADOW_*                the cabin seen from a luminary
//
// Light arrives five ways and they are summed, not blended:
//
//   sky, first hit   nine baked coefficients dotted with the light probe
//   sky, bounced     baked colour times the probe's mean, tilted by three more
//   luminaries       a shadow map each; their bounce is folded into the probe
//   lamps, screens   six baked scalars times whatever each group is emitting
//   mirrors          the probe again, seen through the actual window openings

import { ENV_GLSL } from '../../render/shaders/frame.glsl.js';
import { MATERIALS } from './materials.js';
import { INST, EMITTERS, LAMPS, PART } from './model.js';
import { SWEEP } from './placards.js';
import { ATLAS, PLACE } from './placards.js';

export const NMAT = MATERIALS.length, NPART = Object.keys(PART).length, NLUM = 3, NOPEN = 5, HISTORY = 16;

const COMMON = /* glsl */`
#define PI 3.14159265
uniform float uTime, uPower, uFlicker, uHull, uAlarm;
uniform vec3 uEye;                       // ship space
uniform vec3 uOpO[${NOPEN}], uOpX[${NOPEN}], uOpY[${NOPEN}], uOpZ[${NOPEN}], uOpE[${NOPEN * 4}];
uniform float uOpR[${NOPEN}];
uniform vec3 uLDir[${NLUM}], uLCol[${NLUM}];
uniform float uSkyGain;
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; return fract(p * (p + p)); }
float h21(vec2 p) { vec3 a = fract(vec3(p.xyx) * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }

/** How much of a cone from p toward d leaves through a window. soft is its half
 *  width per metre. This is the reflection of the windows in everything shiny. */
float portals(vec3 p, vec3 d, float soft) {
  float v = 0.0;
  for (int i = 0; i < ${NOPEN}; i++) {
    float dn = dot(d, uOpZ[i]);
    if (dn > -1e-3) continue;
    float t = dot(uOpO[i] - p, uOpZ[i]) / dn;
    if (t < 0.0) continue;
    vec3 q = p + d * t - uOpO[i]; vec3 a = vec3(dot(q, uOpX[i]), dot(q, uOpY[i]), 1.0);
    vec4 e = vec4(dot(a, uOpE[i * 4]), dot(a, uOpE[i * 4 + 1]), dot(a, uOpE[i * 4 + 2]), dot(a, uOpE[i * 4 + 3]));
    float x = min(e.x, e.z), y = min(e.y, e.w), r = uOpR[i];
    float s = min(min(x, y), r - length(max(vec2(r) - vec2(x, y), 0.0)));
    float w = soft * t + 0.0015;
    v = max(v, smoothstep(-w, w, s));
  }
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
/** Tube colour of the rear monitor for a linear signal. */
vec3 crtPhosphor(vec3 c) { float l = dot(c, vec3(0.25, 0.60, 0.15)); return mix(vec3(l) * vec3(0.62, 0.98, 0.94), c, 0.34); }
`;

export const SURF_VERT = /* glsl */`
in vec4 tangent; in vec2 uv1; in vec4 info;
uniform mat4 uParts[${NPART}]; uniform vec4 uMatA[${NMAT}], uMatB[${NMAT}];
out vec3 vP; out vec3 vN; out vec4 vT; out vec4 vUv; out float vWear;
flat out vec4 vAlb; flat out vec4 vPrm; flat out vec4 vId; flat out vec3 vCrt; flat out float vCrtGain;
uniform sampler2D uEnvMap;
void main() {
  mat4 M = uParts[int(info.z + 0.5)];
  vec4 p = M * vec4(position, 1.0);
  vP = p.xyz; vN = mat3(M) * normal; vT = vec4(mat3(M) * tangent.xyz, tangent.w);
  vUv = vec4(uv, uv1); vWear = info.y / 255.0; vId = vec4(info.x, info.z, info.w, 0.0);
  int m = int(info.x + 0.5);
#ifdef INST
  vAlb = vec4(0.05, 0.05, 0.05, 0.5); vPrm = vec4(0.0);
#else
  vAlb = uMatA[m]; vPrm = uMatB[m];
#endif
  // What the rear monitor is showing, on average: the probe, looking aft.
  vec3 aft = textureLod(uEnvMap, vec2(0.5, 1.0), 4.0).rgb;
  float mean = dot(aft, vec3(0.25, 0.6, 0.15));
  vCrtGain = 0.30 / (mean + 0.035); vCrt = aft * vCrtGain;
  gl_Position = projectionMatrix * modelViewMatrix * p;
}
`;

const PL = (k) => { const p = PLACE[k]; return `vec4(${(p.x / ATLAS).toFixed(6)}, ${(p.y / ATLAS).toFixed(6)}, ${(p.w / ATLAS).toFixed(6)}, ${(p.h / ATLAS).toFixed(6)})`; };

export const SURF_FRAG = /* glsl */`
in vec3 vP; in vec3 vN; in vec4 vT; in vec4 vUv; in float vWear;
flat in vec4 vAlb; flat in vec4 vPrm; flat in vec4 vId; flat in vec3 vCrt; flat in float vCrtGain;
layout(location = 0) out vec4 fragColor;
${ENV_GLSL}
${COMMON}
uniform sampler2DArray uXfer; uniform float uXferOn; uniform vec4 uXferA; uniform vec4 uXferB;   // scales: direct, bounce, emit 0..5
uniform sampler2DArray uDetail;
uniform sampler2DShadow uShadow; uniform sampler2D uShadowZ; uniform mat4 uShadowM[${NLUM}];
uniform vec3 uLumSH[4]; uniform vec3 uEmit[${EMITTERS}]; uniform vec3 uEmitP[${EMITTERS}];
#ifdef INST
uniform sampler2D uAtlas; uniform sampler2D uScope; uniform float uScopeOn; uniform float uScopeMirror;
uniform float uGauge[16]; uniform vec4 uLamp[2]; uniform mat3 uAttitude; uniform float uHeading; uniform vec2 uTrace[${HISTORY}]; uniform float uTraceT;
uniform vec4 uDead;       // display faults: dead line, dead column, tear, snow
#endif

// --- baked light -----------------------------------------------------------

struct Light { vec3 sky, bounce, lamp, bent; float ao, vis; };

Light gather(vec3 n, vec3 ng) {
  Light o; float D[9]; vec3 B0, B1; float E[6];
  if (uXferOn > 0.5) {
    vec4 a = textureLod(uXfer, vec3(vUv.zw, 0.0), 0.0), b = textureLod(uXfer, vec3(vUv.zw, 1.0), 0.0), c = textureLod(uXfer, vec3(vUv.zw, 2.0), 0.0);
    vec4 d = textureLod(uXfer, vec3(vUv.zw, 3.0), 0.0), e = textureLod(uXfer, vec3(vUv.zw, 4.0), 0.0), f = textureLod(uXfer, vec3(vUv.zw, 5.0), 0.0);
    D[0] = a.r * a.r * uXferA.x; float k = D[0] * 2.0, k2 = D[0] * 2.4;
    vec3 q = (a.gba * 2.0 - 1.0) * 1.7321 * D[0]; D[1] = q.x; D[2] = q.y; D[3] = q.z;
    D[4] = (b.r * 2.0 - 1.0) * k; D[5] = (b.g * 2.0 - 1.0) * k; D[7] = (b.b * 2.0 - 1.0) * k; D[8] = (b.a * 2.0 - 1.0) * k; D[6] = (c.r * 2.0 - 1.0) * k2;
    o.ao = c.g; B0 = d.rgb * d.rgb * uXferA.y; B1 = (e.rgb * 2.0 - 1.0) * 1.7321;
    E[0] = c.b * c.b * uXferA.z; E[1] = c.a * c.a * uXferA.w; E[2] = d.a * d.a * uXferB.x; E[3] = e.a * e.a * uXferB.y; E[4] = f.r * f.r * uXferB.z; E[5] = f.g * f.g * uXferB.w;
  } else {
    // No bake yet: a cabin-shaped guess. Light comes from ahead and is a tenth of the sky.
    float w = 0.10 + 0.10 * max(dot(ng, normalize(vec3(0.0, 0.3, -1.0))), 0.0), l = 0.282095 * w;
    D[0] = l; D[1] = 0.1 * l; D[2] = -1.2 * l; D[3] = 0.0; for (int i = 4; i < 9; i++) D[i] = 0.0;
    B0 = vec3(0.022); B1 = vec3(0.0, -0.6, 0.0); o.ao = 0.8;
    for (int i = 0; i < 6; i++) { vec3 r = uEmitP[i] - vP; E[i] = 0.004 * max(dot(ng, normalize(r)), 0.0) / (dot(r, r) + 0.02); }
  }
  o.vis = D[0] / 0.282095;
  o.bent = normalize(vec3(D[3], D[1], D[2]) + ng * 0.02 * D[0]);
  vec3 s = vec3(0.0); for (int i = 0; i < 9; i++) s += env_sh(i) * D[i];
  // Relief in light that has no direction of its own: compare the bumped normal
  // with the smooth one against where the light is mostly coming from.
  float g0 = 0.30 + max(dot(ng, o.bent), 0.0), g1 = 0.30 + max(dot(n, o.bent), 0.0);
  float r = clamp(g1 / g0, 0.25, 2.4);
  o.sky = max(s, vec3(0.0)) * r;
  vec3 L0 = env_sh(0) + uLumSH[0];
  vec3 t = L0 + (env_sh(1) + uLumSH[1]) * B1.x + (env_sh(2) + uLumSH[2]) * B1.y + (env_sh(3) + uLumSH[3]) * B1.z;
  o.bounce = max(t, L0 * 0.15) * B0 * sqrt(r);
  o.lamp = vec3(0.0);
  for (int i = 0; i < ${EMITTERS}; i++) {
    vec3 dl = normalize(uEmitP[i] - vP); vec3 col = uEmit[i];
    if (i == 2) col *= crtPhosphor(vCrt);
    o.lamp += col * E[i] * clamp((0.35 + max(dot(n, dl), 0.0)) / (0.35 + max(dot(ng, dl), 0.0)), 0.3, 2.2);
  }
  return o;
}

// --- luminaries ------------------------------------------------------------

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float shadow(int k, vec3 p, vec3 ng, float nl) {
  vec4 q = uShadowM[k] * vec4(p + ng * (0.0016 + 0.0050 * (1.0 - nl)), 1.0);
  vec2 c = q.xy; float lo = float(k) / 3.0;
  if (c.x < lo + 0.004 || c.x > lo + 0.3293 || c.y < 0.004 || c.y > 0.996) return 0.0;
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
}

// --- material --------------------------------------------------------------

vec4 det(vec2 uv, float layer) { return texture(uDetail, vec3(uv, layer)); }

#ifdef INST
vec2 place(vec4 r, vec2 u) { return r.xy + r.zw * vec2(u.x, 1.0 - u.y); }
vec3 dialArt(vec4 r, vec2 u) { return texture(uAtlas, place(r, clamp(u * 0.5 + 0.5, 0.002, 0.998))).rgb; }
float seg(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
float hand(vec2 p, float a, float len, float tail, float w) {       // coverage of a tapered needle
  float c = cos(a), s = sin(a); vec2 q = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
  float t = clamp((q.y + tail) / (len + tail), 0.0, 1.0), d = abs(q.x) - mix(w * 1.35, w * 0.42, t);
  d = max(d, max(q.y - len, -tail - q.y)); float f = fwidth(p.x) + fwidth(p.y); return smoothstep(f * 0.6, -f * 0.6, d);
}
vec3 snow(vec2 uv, float t) { float n = h21(floor(uv * vec2(190.0, 130.0)) + floor(t * 24.0) * 17.3); return vec3(n * n); }
#endif

void main() {
  vec3 ng = normalize(vN); vec3 V = normalize(uEye - vP);
  if (!gl_FrontFacing) ng = -ng;
  vec3 T = normalize(vT.xyz - ng * dot(vT.xyz, ng)), Bt = cross(ng, T) * vT.w;
  vec3 alb = vAlb.rgb, emi = vec3(0.0); float rough = vAlb.a, metal = vPrm.x, coat = vPrm.z, aniso = 0.0, seed = vId.z;
  int kind = int(vPrm.y + 0.5); vec3 n = ng; vec2 bump = vec2(0.0);
  float cav = 1.0, film = 1.0;            // cavity darkening, and how much grime may settle
  vec2 uv = vUv.xy + vec2(h11(seed + 1.0), h11(seed + 7.0)) * 0.7;

#ifndef INST
  float sc = vPrm.w;
  vec4 blot = det(uv * 1.7, 0.0);
  if (kind == 0) {                        // painted steel
    vec4 h = det(uv * sc, 0.0), c = det(uv * sc, 5.0), s = det(uv * sc * 1.15, 1.0);
    bump = (h.xy * 2.0 - 1.0) * 0.22 + (s.xy * 2.0 - 1.0) * 0.5;
    vec4 big = det(uv * sc * 0.45 + 0.37, 5.0);                // flakes a few centimetres apart, nibbled by smaller ones
    float wear = vWear * 0.50 + big.b * 0.50 + c.b * 0.20 + (blot.a - 0.5) * 0.10;
    float primer = smoothstep(0.735, 0.765, wear), bare = smoothstep(0.770, 0.800, wear);
    float sk = smoothstep(0.46, 0.30, s.b);
    alb *= 0.86 + 0.28 * blot.a; alb = mix(alb, alb * 1.5 + 0.02, sk * 0.55);
    alb = mix(alb, vec3(0.21, 0.10, 0.055), primer); alb = mix(alb, vec3(0.44, 0.42, 0.39) * (0.65 + 0.35 * s.a), bare);
    metal = bare * 0.9; rough = mix(rough + (blot.a - 0.5) * 0.22, 0.38, bare); coat *= 1.0 - primer;
    bump = bump * (1.0 - 0.6 * bare) + (big.xy * 2.0 - 1.0) * (primer - bare) * 0.8;
  } else if (kind == 1) {                 // bare metal, brushed along u
    vec4 s = det(uv * vec2(sc * 0.6, sc * 2.0), 1.0);
    bump = (s.xy * 2.0 - 1.0) * 0.35; alb *= 0.74 + 0.36 * s.a; rough = clamp(rough + (s.a - 0.5) * 0.18 + (blot.a - 0.5) * 0.25, 0.12, 0.9);
    alb = mix(alb, alb * vec3(0.62, 0.55, 0.46), smoothstep(0.45, 0.85, blot.a) * 0.55); aniso = 0.55;
  } else if (kind == 2) {                 // leather, polished where it is handled
    vec4 l = det(uv * sc, 2.0); float worn = clamp(vWear * 0.9 + (l.a - 0.5) * 0.9, 0.0, 1.0);
    bump = (l.xy * 2.0 - 1.0) * mix(0.95, 0.45, worn); cav = 0.45 + 0.55 * l.b;
    alb = mix(alb, vec3(0.190, 0.105, 0.060), worn * 0.62 * l.b); rough = mix(rough + 0.14, rough - 0.10, worn); rough += (1.0 - l.b) * 0.2;
  } else if (kind == 3) {                 // canvas
    vec4 w = det(uv * sc * 0.30, 3.0); bump = (w.xy * 2.0 - 1.0) * 0.75; cav = 0.5 + 0.5 * w.b;
    alb *= 0.72 + 0.5 * blot.a; alb = mix(alb, alb * vec3(0.55, 0.47, 0.36), smoothstep(0.52, 0.80, w.a) * 0.8);
  } else if (kind == 4) {                 // wrinkle enamel
    vec4 w = det(uv * sc, 4.0), c = det(uv * 3.0, 5.0); bump = (w.xy * 2.0 - 1.0) * 0.62; cav = 0.62 + 0.38 * w.b;
    float bare = smoothstep(0.80, 0.84, vWear * 0.52 + det(uv * 1.4 + 0.21, 5.0).b * 0.48 + c.b * 0.20);
    alb *= 0.8 + 0.5 * blot.a; alb = mix(alb, vec3(0.40, 0.39, 0.37), bare); metal = bare * 0.9; rough = mix(rough - (w.b - 0.5) * 0.18, 0.36, bare); bump *= 1.0 - bare * 0.7;
  } else if (kind == 5) {                 // rubber, jacket
    vec4 h = det(uv * sc, 0.0); bump = (h.xy * 2.0 - 1.0) * 0.18; alb *= 0.8 + 0.5 * blot.a; rough += (blot.a - 0.5) * 0.2;
  } else if (kind == 6) {
    vec4 h = det(uv * sc, 0.0); bump = (h.xy * 2.0 - 1.0) * 0.12; alb *= mix(vec3(1.0), vec3(0.86, 0.74, 0.55), smoothstep(0.4, 0.9, blot.a) * 0.6);
  } else if (kind == 7) {                 // Bakelite, old plastic
    vec4 s = det(uv * sc, 1.0); bump = (s.xy * 2.0 - 1.0) * 0.25; coat *= 0.75 + 0.25 * s.b; rough += (blot.a - 0.5) * 0.2; alb = mix(alb, alb * 1.9 + 0.01, smoothstep(0.5, 0.95, vWear) * 0.5);
  }
#else
  int id = int(vId.x + 0.5);
  // Axes of the face itself, from how its own coordinates run across the screen.
  vec3 dpx = dFdx(vP), dpy = dFdy(vP); vec2 dux = dFdx(vUv.xy), duy = dFdy(vUv.xy);
  vec3 fx = normalize(cross(dpy, ng) * dux.x + cross(ng, dpx) * duy.x), fy = normalize(cross(dpy, ng) * dux.y + cross(ng, dpx) * duy.y);
  vec3 vt = vec3(dot(V, fx), dot(V, fy), max(dot(V, ng), 0.15)); vec2 par = vt.xy / vt.z;     // shift per unit of height
  vec2 u = vUv.xy; float px = fwidth(u.x) + fwidth(u.y);
  float juice = uPower * (1.0 - uFlicker * step(0.55, h11(floor(uTime * 23.0)))), glim = juice * (0.94 + 0.06 * sin(uTime * 41.0));
  const vec3 AMBER = vec3(1.0, 0.50, 0.12), GLOW = vec3(1.0, 0.60, 0.30);
  coat = 0.0; rough = 0.55;
  if (id >= ${INST.AIR} && id <= ${INST.DENSITY} && id != ${INST.ATTITUDE}) {
    // Needle dials. The face is at the bottom of the well; the needle floats
    // above it and moves against it when the head does.
    vec4 r = id == ${INST.AIR} ? ${PL('d_air')} : id == ${INST.ENERGY} ? ${PL('d_energy')} : id == ${INST.TURB} ? ${PL('d_turb')} : ${PL('d_density')};
    float val = id == ${INST.AIR} ? uGauge[0] : id == ${INST.ENERGY} ? uGauge[1] : id == ${INST.TURB} ? uGauge[4] : uGauge[3];
    bool big = id < ${INST.TURB}; float w = big ? 0.030 : 0.060;
    vec3 art = dialArt(r, u); float a = mix(${SWEEP[0].toFixed(4)}, ${SWEEP[1].toFixed(4)}, val);
    float nd = hand(u + par * 0.085, a, 0.80, 0.24, w), sh = hand(u + vec2(0.018, 0.050), a, 0.80, 0.24, w * 1.7);
    vec2 hq = u + par * 0.10; float hub = smoothstep(0.125 + px, 0.125 - px, length(hq));
    alb = vec3(0.016, 0.016, 0.017) * (0.8 + 0.4 * det(vP.xy * 3.0, 0.0).a); alb = mix(alb, vec3(0.62, 0.58, 0.48), art.r); alb = mix(alb, vec3(0.55, 0.05, 0.02), art.g);
    emi = (art.r * GLOW * 0.085 + art.g * vec3(1.0, 0.10, 0.03) * 0.075) * glim;
    alb *= 1.0 - 0.75 * sh; emi *= 1.0 - 0.6 * sh;
    // Second hand on the airspeed: what was asked for, against what there is.
    if (id == ${INST.AIR}) { float a2 = mix(${SWEEP[0].toFixed(4)}, ${SWEEP[1].toFixed(4)}, uGauge[2] * 0.76); vec2 q = u + par * 0.05; float s2 = sin(a2), c2 = cos(a2); vec2 k = vec2(q.x * c2 - q.y * s2, q.x * s2 + q.y * c2); float bug = smoothstep(px, -px, abs(k.x) - (k.y - 0.80) * 0.55) * step(0.80, k.y) * step(k.y, 0.93); alb = mix(alb, vec3(0.60, 0.30, 0.03), bug); emi = mix(emi, AMBER * 0.12 * glim, bug); }
    alb = mix(alb, vec3(0.66, 0.58, 0.42), nd); emi = mix(emi, GLOW * 0.115 * glim, nd);
    alb = mix(alb, vec3(0.030), hub); emi *= 1.0 - hub;
  } else if (id == ${INST.ATTITUDE}) {
    // A painted ball in a bath. The front of it always shows what is dead ahead.
    vec3 ro = vec3(u, 0.10), rd = -normalize(vec3(vt.xy, vt.z)); vec3 c = vec3(0.0, 0.0, -0.80); float R = 0.86;
    vec3 oc = ro - c; float b = dot(oc, rd), q = b * b - dot(oc, oc) + R * R; vec3 s = (oc + rd * (-b - sqrt(max(q, 0.0)))) / R;
    vec3 w = uAttitude * vec3(s.x, s.y, -s.z); float el = asin(clamp(w.y, -1.0, 1.0)), az = atan(w.x, -w.z), e = max(fwidth(el), 1e-4), f = max(fwidth(s.x) + fwidth(s.y), 1e-4);
    vec3 sky = vec3(0.20, 0.27, 0.29), gnd = vec3(0.042, 0.026, 0.018); vec3 k = mix(gnd, sky, smoothstep(-e, e, el));
    float g = abs(fract(el / 0.17453 - 0.5) - 0.5) * 0.17453, lad = smoothstep(0.011 + e, 0.011 - e, g) * step(0.05, abs(el)) * smoothstep(0.30, 0.28, abs(s.x)) ;
    float hz = smoothstep(0.020 + e, 0.020 - e, abs(el)); float mer = smoothstep(0.02, 0.0, abs(fract(az / 0.5236 + 0.5) - 0.5) * 0.5236 * cos(el)) * 0.35;
    k = mix(k, vec3(0.62, 0.58, 0.48), max(max(lad, hz), mer)); float in_ = q > 0.0 ? 1.0 : 0.0;
    float edge = smoothstep(0.79 + px, 0.79 - px, length(u)); vec3 art = dialArt(${PL('d_attitude')}, u);
    alb = mix(vec3(0.018), k, edge * in_); alb = mix(alb, vec3(0.62, 0.58, 0.48), art.r);
    float rim = smoothstep(0.52, 0.80, length(u)); alb *= 1.0 - 0.62 * rim * edge;
    emi = alb * GLOW * 0.16 * glim;
    // Fixed aircraft symbol, floating.
    vec2 p = u + par * 0.12; float d = min(min(seg(p, vec2(-0.50, 0.0), vec2(-0.20, 0.0)), seg(p, vec2(0.20, 0.0), vec2(0.50, 0.0))), min(seg(p, vec2(-0.20, 0.0), vec2(-0.12, -0.085)), seg(p, vec2(0.20, 0.0), vec2(0.12, -0.085)))); d = min(d, length(p) - 0.012);
    float m = smoothstep(0.026 + px, 0.026 - px, d); alb = mix(alb, vec3(0.62, 0.33, 0.03), m); emi = mix(emi, AMBER * 0.20 * glim, m);
    ng = normalize(ng + (fx * s.x + fy * s.y) * 0.8 * edge); n = ng; coat = edge * 0.6; rough = 0.45;
  } else if (id == ${INST.SCOPE}) {
    // The rear monitor. Everything wrong with it is wrong with it on purpose.
    vec2 q = u; float fr = floor(uTime * 24.0);
    float roll = uFlicker * smoothstep(0.35, 0.8, vnoise(vec2(uTime * 1.7, 3.0))); q.y = fract(q.y + roll * uTime * 1.35 + 0.004 * sin(uTime * 3.1));
    float tear = step(0.985 - 0.20 * (uFlicker + uDead.z), h21(vec2(floor(q.y * 34.0), fr))); q.x += (h21(vec2(floor(q.y * 150.0), fr)) - 0.5) * (0.0045 + 0.03 * uFlicker) + tear * (h11(fr) - 0.5) * 0.12;
    vec2 su = vec2(mix(q.x, 1.0 - q.x, uScopeMirror), q.y); vec2 tx = vec2(1.0 / 256.0, 1.0 / 160.0);
    vec3 c = vec3(0.0);
    if (uScopeOn > 0.5) {
      c = texture(uScope, su).rgb * 0.52;
      c += (texture(uScope, su + tx * vec2(1.6, 0.0)).rgb + texture(uScope, su - tx * vec2(1.6, 0.0)).rgb) * 0.15 + (texture(uScope, su + tx * vec2(0.0, 1.8)).rgb + texture(uScope, su - tx * vec2(0.0, 1.8)).rgb) * 0.09;
      vec3 hb = texture(uScope, su + tx * vec2(5.0, 4.0)).rgb + texture(uScope, su + tx * vec2(-5.0, 4.0)).rgb + texture(uScope, su + tx * vec2(5.0, -4.0)).rgb + texture(uScope, su + tx * vec2(-5.0, -4.0)).rgb;
      c = c * vCrtGain; c = mix(c, hb * 0.25 * vCrtGain, 0.24);
      // An old tube: crushed blacks, a shoulder that clips, and gain noise in the dark.
      c = max(c - 0.035, 0.0); c = c * c * 3.4 / (c * c * 2.6 + c * 1.5 + 0.10);
    }
    float bar = 0.5 + 0.5 * sin((u.y + uTime * 0.11) * 6.2832); c *= 0.93 + 0.10 * bar;
    vec3 sn = snow(u, uTime); c += sn * (0.045 + 0.55 * uDead.w + 0.5 * uFlicker + (uScopeOn > 0.5 ? 0.0 : 0.35));
    float ln = u.y * 150.0, fl = fwidth(ln); c *= 1.0 - 0.42 * (0.5 + 0.5 * cos(ln * 6.2832)) * smoothstep(1.0, 0.35, fl);
    c = mix(c, vec3(0.0), step(0.5, uDead.x) * smoothstep(0.012, 0.006, abs(u.y - 0.31)));
    vec2 v2 = u * 2.0 - 1.0; float vg = 1.0 - 0.34 * dot(v2 * v2, v2 * v2); float md = length(max(abs(v2) - vec2(0.965, 0.945), 0.0) * vec2(1.6, 1.0)); vg *= smoothstep(0.035, 0.0, md);
    emi = (crtPhosphor(c) * 0.62 + vec3(0.0045, 0.0075, 0.0075)) * vg * juice; alb = vec3(0.022, 0.026, 0.025); rough = 0.35;
  } else if (id == ${INST.SIGNATURE}) {
    // Six columns of how loud the ship is. Long-persistence amber.
    float c = 0.0, e = px; vec2 q = u; q.x += (h21(vec2(floor(q.y * 90.0), floor(uTime * 24.0))) - 0.5) * 0.02 * uFlicker;
    float X = (q.x - 0.055) / 0.735;
    if (X > 0.0 && X < 1.0) {
      float lx = X * 125.0, k = clamp(floor(lx / 22.0), 0.0, 5.0), cx = (lx - k * 22.0 - 7.5) / 7.5; int ki = int(k);
      if (q.y > 0.05 && q.y < 0.17) c += texture(uAtlas, place(${PL('s_sig')}, vec2(0.05 + 0.90 * X, (q.y - 0.05) / 0.12))).r * 0.75;
      float y = (q.y - 0.215) / 0.70, val = uGauge[8 + ki] + (h21(vec2(k, floor(uTime * 12.0))) - 0.5) * 0.018;
      if (y > 0.0 && y < 1.0) {
        float s = y * 14.0, i = floor(s), f = fract(s), on = step((i + 0.35) / 14.0, val);
        float cell = smoothstep(0.98, 0.90, abs(cx)) * smoothstep(0.10, 0.20, f) * smoothstep(0.96, 0.86, f);
        float hot = step(10.0, i); if (uDead.y > 0.5 && ki == 3) on *= step(0.5, h11(i + floor(uTime * 3.0)));
        c += cell * (on * (0.75 + 0.55 * hot) + 0.050);
      }
    }
    // Total exposure: a tall bar on its own at the right, with a mark where it starts to matter.
    float bx = abs(q.x - 0.885) / 0.040, by = (q.y - 0.10) / 0.815; if (by > 0.0 && by < 1.0) { c += smoothstep(1.0, 0.86, bx) * (step(by, uGauge[14]) * (0.70 + 0.4 * by) + 0.045); c += smoothstep(1.9, 1.8, bx) * step(1.15, bx) * smoothstep(0.012, 0.004, abs(by - 0.55)) * 0.8; }
    float ln = u.y * 96.0; c *= 1.0 - 0.38 * (0.5 + 0.5 * cos(ln * 6.2832)) * smoothstep(1.0, 0.35, fwidth(ln));
    c += 0.030 * vnoise(u * vec2(300.0, 200.0) + uTime * 40.0);
    vec2 v2 = u * 2.0 - 1.0; float vg = 1.0 - 0.30 * dot(v2 * v2, v2 * v2);
    emi = (AMBER * c * 0.44 + vec3(1.0, 0.75, 0.35) * c * c * 0.10 + AMBER * 0.010) * vg * juice; alb = vec3(0.020, 0.016, 0.012); rough = 0.35;
  } else if (id == ${INST.BEARING}) {
    // The hydrophone recorder: bearing around, time inward. Newest at the rim. A
    // contact is a thickening in the hiss, seconds old, a hand wide, and wrong.
    float r = length(u), th = atan(u.x, u.y); float ring = (0.93 - r) / 0.72 * ${(HISTORY - 1).toFixed(1)} + uTraceT; float k = floor(ring);
    float c = 0.0;
    if (r < 0.945 && r > 0.16) {
      float hiss = vnoise(vec2(th * 9.0 + 40.0, k * 7.7)) * 0.6 + vnoise(vec2(th * 34.0 + 90.0, k * 3.1 + 5.0)) * 0.4; hiss = pow(hiss, 3.2) * 0.62;
      int i0 = clamp(int(k), 0, ${HISTORY - 1}); vec2 h = uTrace[i0]; vec2 h1 = uTrace[min(i0 + 1, ${HISTORY - 1})]; h = mix(h, h1, 0.35 * fract(ring));
      float d = abs(mod(th - h.x + PI, 2.0 * PI) - PI), wd = mix(0.50, 0.24, h.y);
      float lobe = exp(-d * d / (wd * wd)) * h.y; float grain = vnoise(vec2(th * 26.0, k * 11.0 + 3.0));
      c = hiss * (0.34 + 0.5 * h.y) + lobe * (0.70 + 1.60 * grain); c *= mix(1.0, 0.22, clamp((ring) / ${(HISTORY - 1).toFixed(1)}, 0.0, 1.0));
      c *= 0.72 + 0.28 * smoothstep(0.0, 0.25, fract(ring));
      float sw = fract(uTime * 0.21) * 6.2832 - PI, ds = mod(sw - th, 6.2832); c += exp(-ds * 3.0) * 0.10 + exp(-ds * 40.0) * 0.22;
    }
    vec3 art = dialArt(${PL('d_bearing')}, u + par * 0.03); c *= 1.0 - 0.5 * uFlicker * h11(floor(uTime * 30.0));
    vec3 ph = mix(vec3(0.16, 0.92, 0.40), vec3(0.45, 0.85, 1.0), clamp(c * 0.7 - 0.2, 0.0, 0.7));
    emi = (ph * c * 0.42 + vec3(0.003, 0.010, 0.006) + art.r * GLOW * 0.050) * juice * smoothstep(0.985, 0.965, r); alb = mix(vec3(0.030, 0.040, 0.034), vec3(0.55, 0.52, 0.44), art.r); rough = 0.35;
  } else if (id == ${INST.COMPASS}) {
    vec4 r = ${PL('d_card')}; vec3 art = texture(uAtlas, r.xy + r.zw * vec2(fract((uHeading + u.x * 0.80) / 6.2832), clamp(1.0 - u.y, 0.02, 0.98))).rgb;
    alb = mix(vec3(0.022), vec3(0.60, 0.56, 0.46), art.r); emi = art.r * GLOW * 0.10 * glim;
    float lub = smoothstep(0.030 + px, 0.030 - px, abs(u.x + par.x * 0.10)); alb = mix(alb, vec3(0.6, 0.3, 0.03), lub); emi = mix(emi, AMBER * 0.10 * glim, lub);
  } else if (id >= ${INST.LAMP} && id < ${INST.LAMP + LAMPS.length}) {
    int k = id - ${INST.LAMP}; float on = (k < 4 ? uLamp[0][k] : uLamp[1][k - 4]) * juice;
    vec3 c = k == 0 || k == 3 ? vec3(1.0, 0.075, 0.020) : k == 1 ? vec3(1.0, 0.36, 0.05) : k == 2 ? vec3(0.90, 0.95, 0.85) : k == 4 ? vec3(0.20, 1.0, 0.36) : vec3(1.0, 0.52, 0.10);
    float fac = 0.78 + 0.22 * cos(atan(u.y, u.x) * 6.0) * length(u); float core = 0.55 + 0.75 * pow(max(1.0 - length(u + par * 0.25), 0.0), 1.5);
    alb = c * 0.16 + 0.010; emi = c * on * fac * core * (k == 3 ? 1.5 : 0.85) + c * 0.004; coat = 1.0; rough = 0.3;
  } else if (id == ${INST.ALARM}) {
    // Ribbed red glass over a turning reflector.
    float rib = 0.70 + 0.30 * cos(u.x * 28.0 * 6.2832); vec3 L = normalize(vec3(cos(uTime * 5.4), 0.2, sin(uTime * 5.4))); float beam = pow(max(dot(ng, L), 0.0), 3.0);
    float face = pow(max(dot(ng, V), 0.0), 1.4);
    alb = vec3(0.150, 0.010, 0.006); emi = vec3(1.0, 0.040, 0.012) * (uAlarm * (0.55 + 1.9 * beam + 1.6 * face) * rib + 0.006); coat = 1.0; rough = 0.25;
  } else if (id == ${INST.BULB}) {
    alb = vec3(0.4); emi = vec3(1.0, 0.63, 0.30) * 5.5 * juice; coat = 1.0; rough = 0.2;
  } else if (id == ${INST.FLOOD}) {
    alb = vec3(0.3); emi = vec3(1.0, 0.56, 0.24) * 1.1 * juice;
  } else {
    vec4 a = texture(uAtlas, u); vec4 s = det(vP.xy * 5.0 + vP.z, 1.0), b = det(vP.yx * 2.7 + vP.z, 0.0); float worn = smoothstep(0.80, 0.55, b.a * 0.6 + det(vP.xy * 7.0, 5.0).b * 0.5);
    vec3 base = vec3(0.022, 0.022, 0.023), ink = vec3(0.56, 0.54, 0.47); rough = 0.46; float cover = a.r * mix(0.55, 1.0, worn);
    if (id == ${INST.STENCIL_SAGE}) { base = ${vecOf('sage')} * (0.86 + 0.28 * b.a); ink = vec3(0.030, 0.034, 0.034); rough = 0.55; }
    else if (id == ${INST.PLATE_ALU}) { base = vec3(0.50, 0.50, 0.485) * (0.75 + 0.35 * s.a); ink = vec3(0.030); metal = 1.0 - cover; rough = 0.36 + 0.2 * (b.a - 0.5); }
    else if (id == ${INST.PLATE_YELLOW}) { base = vec3(0.52, 0.33, 0.035) * (0.7 + 0.45 * b.a); ink = vec3(0.022); }
    else if (id == ${INST.PLATE_RED}) { base = vec3(0.33, 0.030, 0.018) * (0.7 + 0.45 * b.a); ink = vec3(0.60, 0.57, 0.50); }
    else if (id == ${INST.CHART}) { base = vec3(0.60, 0.545, 0.415) * mix(vec3(1.0), vec3(0.80, 0.66, 0.46), smoothstep(0.45, 0.85, b.a) * 0.6); base = mix(base, vec3(0.085, 0.10, 0.14), a.b * 0.62); ink = vec3(0.42, 0.032, 0.022); cover = a.g * (0.55 + 0.45 * s.a); rough = 0.88; }
    else if (id == ${INST.TAPE}) { base = vec3(0.56, 0.50, 0.36) * (0.8 + 0.3 * b.a); ink = vec3(0.045, 0.05, 0.10); cover = a.r; rough = 0.8; }
    else if (id == ${INST.PHOTO}) { base = vec3(0.60, 0.53, 0.40); vec2 e = u; ink = vec3(0.55, 0.42, 0.28) * a.r; cover = step(0.012, a.r); rough = 0.35; coat = 0.35; }
    // Overhead legends are lit from behind, badly.
    if (id == ${INST.PLATE_BLACK} && vP.y > 0.9) emi = a.r * GLOW * 0.050 * glim;
    alb = mix(base, ink, cover); bump = (s.xy * 2.0 - 1.0) * 0.15;
  }
#endif

  n = normalize(n + T * bump.x + Bt * bump.y);
  Light L = gather(n, ng);

  // Dirt lives where the baker says nothing can reach, and dust where it falls.
#ifndef INST
  float corner = 1.0 - smoothstep(0.25, 0.92, L.ao); vec4 gd = det(vP.xz * 2.3 + vP.y, 5.0);
  float gr = clamp(corner * (0.55 + 0.9 * gd.b) , 0.0, 1.0) * film; alb = mix(alb, vec3(0.018, 0.016, 0.013), gr * 0.72); rough = mix(rough, 0.92, gr * 0.7); metal *= 1.0 - gr * 0.6; coat *= 1.0 - gr;
  float dust = smoothstep(0.45, 0.95, ng.y) * smoothstep(0.35, 0.75, gd.a + 0.25) * (kind == 1 ? 0.12 : 0.26) * (1.0 - vWear); alb = mix(alb, vec3(0.215, 0.205, 0.180), dust); rough = mix(rough, 0.95, dust); coat *= 1.0 - dust;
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
  float pv = portals(vP, R, 0.02 + rough * rough * 1.1) * open;
  vec3 mir = mix(room, env_radiance(R, rough) * uSkyGain, pv);
  vec2 ab = envBRDF(rough, nv); col += mir * (f0 * ab.x + ab.y) * so * mix(cav, 1.0, 0.5);
  if (coat > 0.01) {
    float nc = clamp(dot(ng, V), 0.02, 1.0), F = (0.04 + 0.96 * pow(1.0 - nc, 5.0)) * coat; vec3 Rc = reflect(-V, normalize(mix(ng, n, 0.25)));
    col = col * (1.0 - F) + mix(room, env_radiance(Rc, 0.12) * uSkyGain, portals(vP, Rc, 0.03) * open) * F * so;
  }

  for (int i = 0; i < ${NLUM}; i++) {
    float up = max(uLCol[i].r, max(uLCol[i].g, uLCol[i].b)); float nl = dot(n, uLDir[i]), gl = dot(ng, uLDir[i]);
    if (up < 0.004 || gl <= 0.0 || L.vis < 0.0004) continue;
    float s = portals(vP, uLDir[i], 0.022); if (s > 0.003) s *= shadow(i, vP, ng, gl); if (s < 0.003) continue;
    s *= smoothstep(0.0, 0.10, gl); nl = max(nl, 0.0);
    float sp = ggx(n, V, uLDir[i], max(rough * rough, 0.02)); vec3 F = f0 + (1.0 - f0) * pow(1.0 - max(dot(normalize(V + uLDir[i]), V), 0.0), 5.0);
    vec3 c = diff * nl + F * min(sp, 24.0) * PI * 0.35;
    if (coat > 0.01) c += vec3(0.04) * coat * min(ggx(ng, V, uLDir[i], 0.02), 40.0) * PI * 0.35;
    col += c * uLCol[i] * s;
  }
  // Highlights of the lamps themselves, on anything smooth enough to show one.
  for (int i = 2; i < ${EMITTERS}; i++) {
    vec3 e = uEmit[i]; if (i == 2) e *= crtPhosphor(vCrt); if (max(e.r, max(e.g, e.b)) < 0.003 || i == 5) continue;
    vec3 l = uEmitP[i] - vP; float d2 = dot(l, l); l *= inversesqrt(d2); float a = clamp(rough * rough + 0.03 / sqrt(d2), 0.03, 1.0);
    float k = ggx(n, V, l, a) * (i == 2 ? 0.0140 : i == 3 ? 0.0024 : 0.0006) / d2; col += e * f0 * k * smoothstep(0.0, 0.25, dot(ng, l)) * so;
  }
  fragColor = vec4(max(col + emi, vec3(0.0)), 1.0);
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
uniform sampler2DArray uDetail; uniform vec3 uEmit[${EMITTERS}]; uniform vec3 uEmitP[${EMITTERS}];
void main() {
  vec3 n = normalize(vN), V = normalize(uEye - vP); if (dot(n, V) < 0.0) n = -n;
  vec3 R = reflect(-V, n); float nv = clamp(dot(n, V), 0.0, 1.0), F = 0.042 + 0.958 * pow(1.0 - nv, 5.0); vec3 c = vec3(0.0); float a = 0.0;
  if (vKind < 0.5 || vKind > 1.5) {
    // Watch-glass: the windows, bent by its dome; fingerprints; a tide line of dust.
    vec4 s = texture(uDetail, vec3(vUv * 0.35 + vSeed * 0.13, 0.0)), k = texture(uDetail, vec3(vUv * 0.6 + vSeed * 0.31, 1.0));
    float smear = smoothstep(0.42, 0.80, s.a), rim = smoothstep(0.72, 1.0, length(vUv));
    float pv = portals(vP, R, 0.010 + 0.05 * smear);
    c = env_radiance(R, 0.10 + 0.25 * smear) * uSkyGain * pv * F * 1.6;
    vec3 amb = max(env_irradiance(n), vec3(0.0)) * uSkyGain * 0.10 
      // Levels the baker found at the dials and at the tube. The tube has to stay legible in a red room.
      + uEmit[5] * (vKind > 1.5 ? 0.00002 : 0.004) + uEmit[3] * 0.00005;
    float d = 0.012 + 0.030 * smear + 0.11 * rim * (0.5 + s.b) + 0.16 * smoothstep(0.44, 0.30, k.b); c += amb * d * 0.8; a = d * 0.35;
    for (int i = 0; i < ${NLUM}; i++) { float p = portals(vP, uLDir[i], 0.02); c += uLCol[i] * p * (0.04 * min(ggx(n, V, uLDir[i], 0.012 + 0.03 * smear), 60.0) + d * 0.10 * max(dot(n, uLDir[i]), 0.0)); }
  } else {
    // Panes. The outside is already drawn, wet and scratched, by the pipeline;
    // what is added here is the inside of the ship hanging faintly in front of it.
    float film = texture(uDetail, vec3(vP.xy * 1.3 + vP.z, 0.0)).a; vec3 e;
    { // the red lamp's own ghost, small and soft
      vec3 q = uEmitP[3] - vP; float t = dot(q, R), d = length(q - R * t), r = 0.030;
      if (t > 0.0) c += uEmit[3] * 0.0035 * F * (smoothstep(r, r * 0.3, d) + 0.10 * exp(-d * d / (r * r * 9.0)));
    }
    // A red room is a red window.
    c += uEmit[3] * 0.000030 * (0.92 + 0.16 * film) * (0.5 + 5.0 * F);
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
