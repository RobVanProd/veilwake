// What the animals are made of.
//
//   const mat = skinMaterial({ lighting, vertex, surface, uniforms });
//   lighting.sync(clouds);                 // once per step, shared
//   const local = new LocalLight(lighting); local.sync(clouds, position, dt);
//
// One lighting model for every body in the game: wet hide over something soft.
// GGX under a clearcoat, back-scatter through whatever is thin enough, ambient
// and reflection from the light probe the pipeline marches around the ship, and
// the ship's own lamps evaluated on the skin, because a lamp finding wet hide in
// the dark is the moment this game exists for.
//
// Nothing here casts a shadow map. Two things stand in for it: folds carry baked
// occlusion, and `LocalLight` marches the cloud between the body and each
// luminary, so an animal inside a mass goes dark with the mass around it.

import * as THREE from 'three';
import { ENV_GLSL } from '../shaders/frame.glsl.js';
import { bakeDetail } from './detail.js';

/** Lamps, strikes and lures a single body can be lit by at once. */
export const BODY_LIGHTS = 4;
/** Radiance to irradiance for the lamps: the gain main.js gives the scene's lights. */
const LIGHT_GAIN = 5.0;
/**
 * And for the luminaries, less than half that. At the full figure a body on the
 * lit side of a cloud came out brighter than the cloud, and an animal you can
 * see that well is a specimen. Darker than its background from anywhere, with
 * the wet edges and whatever a lamp finds doing the rest.
 */
const SKY_GAIN = 2.0;

const shared = new WeakMap();
let detail = null;
const detailTexture = () => detail || (detail = bakeDetail());

/** The part of the light every body agrees on. One per CloudSystem. */
export class BodyLighting {
  static for(clouds) {
    const key = clouds || BodyLighting;
    let l = shared.get(key);
    if (!l) { l = new BodyLighting(clouds); shared.set(key, l); }
    return l;
  }

  constructor(clouds) {
    const env = clouds && clouds.pipeline && clouds.pipeline.env;
    const blank = () => { const t = new THREE.DataTexture(new Uint8Array([10, 14, 18, 255]), 1, 1); t.needsUpdate = true; return t; };
    this.uniforms = {
      uEnvMap: env ? env.uEnvMap : { value: blank() },
      uEnvSH: env ? env.uEnvSH : { value: blank() },
      uEnvFromWorld: env ? env.uEnvFromWorld : { value: new THREE.Matrix3() },
      uDetail: { value: detailTexture() },
      uSunDir3: { value: [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0)] },
      uSunCol3: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
      /** 0 the picture, 1 silhouette, 2 normals, 3 occlusion. Captures only. */
      uDebug: { value: 0 },
    };
  }

  sync(clouds) {
    const ls = clouds && clouds.sky && clouds.sky.lights;
    if (!ls) return this;
    for (let i = 0; i < 3; i++) {
      const L = ls[i], d = this.uniforms.uSunDir3.value[i], c = this.uniforms.uSunCol3.value[i];
      if (!L) { c.set(0, 0, 0); continue; }
      d.copy(L.dir); c.copy(L.color).multiplyScalar(L.intensity * SKY_GAIN);
    }
    return this;
  }
}

/**
 * The part of the light that belongs to one body: how much of each luminary gets
 * through the cloud to where it is, and which lamps can reach it.
 */
export class LocalLight {
  constructor(lighting) {
    this.lighting = lighting;
    const v4 = () => new THREE.Vector4();
    this.uniforms = {
      uShade: { value: new THREE.Vector3(1, 1, 1) },
      uBodyLights: { value: 0 },
      uBLPos: { value: Array.from({ length: BODY_LIGHTS }, v4) },
      uBLCol: { value: Array.from({ length: BODY_LIGHTS }, v4) },
      uBLDir: { value: Array.from({ length: BODY_LIGHTS }, v4) },
    };
    this._want = new THREE.Vector3(1, 1, 1);
    this._tick = 0;
    this._last = new THREE.Vector3(1e9, 0, 0);
    this._pick = Array.from({ length: BODY_LIGHTS }, () => ({ l: null, e: 0 }));
    this._trans = new Map();
  }

  /**
   * @param {number} reach how far from `p` the body extends, metres
   * @param {string} skip prefix of light keys this body should ignore (its own)
   */
  sync(clouds, p, dt, reach = 0, skip = null) {
    if (!clouds) return this;
    const jump = Math.abs(p.x - this._last.x) + Math.abs(p.y - this._last.y) + Math.abs(p.z - this._last.z) > 40;
    this._last.set(p.x, p.y, p.z);
    // Twelve density samples per luminary is not free, so a body takes its turn.
    const due = jump || (this._tick++ % 12) === 0;
    if (due && clouds.sky && clouds.transmittance) {
      const ls = clouds.sky.lights, R = 1100;
      const at = (i) => {
        const L = ls[i];
        if (!L || L.intensity <= 0.001) return 0;
        const d = L.dir;
        const t = clouds.transmittance(p.x + d.x * 20, p.y + d.y * 20, p.z + d.z * 20, p.x + d.x * R, p.y + d.y * R, p.z + d.z * R, 12);
        // Cloud lit from outside glows inside; nothing in it is ever at zero.
        return 0.05 + 0.95 * Math.sqrt(t);
      };
      this._want.set(at(0), at(1), at(2));
    }
    const s = this.uniforms.uShade.value;
    if (jump) s.copy(this._want); else s.lerp(this._want, 1 - Math.exp(-2.5 * dt));

    const reg = clouds.lights;
    if (!reg || !reg.lights) return this;
    const best = this._pick;
    for (const b of best) { b.l = null; b.e = 0; }
    for (const l of reg.lights.values()) {
      if (!l.on || l.intensity <= 0 || (skip && l.key && l.key.startsWith(skip))) continue;
      const dx = l.position[0] - p.x, dy = l.position[1] - p.y, dz = l.position[2] - p.z;
      const d = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz) - reach, 1);
      if (d > l.range()) continue;
      const e = l.luminance() / (1 + (d / l.radius) * (d / l.radius));
      if (e < 0.004) continue;
      let worst = 0;
      for (let i = 1; i < best.length; i++) if (best[i].e < best[worst].e) worst = i;
      if (e > best[worst].e) { best[worst].l = l; best[worst].e = e; }
    }
    let n = 0;
    const u = this.uniforms;
    for (const b of best) {
      const l = b.l;
      if (!l) continue;
      const spot = l.kind === 'spot', r = l.range();
      u.uBLPos.value[n].set(l.position[0], l.position[1], l.position[2], 1 / Math.max(l.radius, 0.01));
      u.uBLCol.value[n].set(l.color[0] * l.intensity * LIGHT_GAIN, l.color[1] * l.intensity * LIGHT_GAIN, l.color[2] * l.intensity * LIGHT_GAIN, 1 / (r * r));
      u.uBLDir.value[n].set(l.direction[0], l.direction[1], l.direction[2], spot ? Math.cos(l.cone.outer) : -2);
      n++;
    }
    u.uBodyLights.value = n;
    return this;
  }
}

/** Height in pixels of whatever is being drawn into, for things thinner than one. */
const _vp = new THREE.Vector4();
export function trackPixels(mesh, uniform) {
  mesh.onBeforeRender = (renderer) => {
    const rt = renderer.getRenderTarget();
    uniform.value = rt ? rt.height : renderer.getCurrentViewport(_vp).w;
  };
}
/** Metres per pixel at a world position. Needs uViewH. */
export const PIXEL_GLSL = /* glsl */`
uniform float uViewH;
float pixel_at(vec3 p) { return 2.0 * distance(p, cameraPosition) / (projectionMatrix[1][1] * uViewH); }
`;

/** Shared by every body's vertex shader: what the fragment side expects. */
export const SKIN_VARYINGS = /* glsl */`
OUTIN vec3 vRest;      // undeformed position, metres: detail is glued to this
OUTIN vec3 vRestN;
OUTIN vec4 vPose;      // rest to world rotation, as a quaternion
OUTIN vec3 vN;         // world
OUTIN vec3 vP;         // world
OUTIN vec4 vPart;      // along the body 0..1, kind, u, v
OUTIN vec4 vSkin;      // occlusion, thinness, gum, bone
OUTIN vec4 vTone;      // growth, scar, vein, spare
`;

export const QUAT_GLSL = /* glsl */`
vec3 q_rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec4 q_mul(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
vec4 q_axis(vec3 a, float t) { return vec4(a * sin(t * 0.5), cos(t * 0.5)); }
`;

export const SKIN_LIGHT_GLSL = /* glsl */`
#define BODY_LIGHTS ${BODY_LIGHTS}
uniform vec3 uSunDir3[3];
uniform vec3 uSunCol3[3];
uniform vec3 uShade;
uniform int  uBodyLights;
uniform vec4 uBLPos[BODY_LIGHTS];
uniform vec4 uBLCol[BODY_LIGHTS];
uniform vec4 uBLDir[BODY_LIGHTS];
uniform int  uDebug;
${ENV_GLSL}

struct Skin {
  vec3 p, N, V;
  vec3 albedo;
  vec3 inside;     // what light looks like once it has been through the flesh
  float thin;      // 0 solid, 1 a membrane you can see a lamp through
  float rough;     // of the hide
  float coat;      // how wet
  float coatRough;
  float ao;
  float f0;
  vec3 emit;
};

float sk_ggx(float nh, float a2) { float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (3.14159265 * d * d); }
float sk_vis(float nl, float nv, float a) { return 0.5 / max(mix(2.0 * nl * nv, nl + nv, a), 1e-3); }
float sk_fres(float f0, float c) { return f0 + (1.0 - f0) * pow(1.0 - c, 5.0); }
/** Karis' fit to the split-sum integral. */
vec2 sk_brdf(float rough, float nv) {
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a + r.zw;
}

vec3 sk_direct(Skin s, vec3 L, vec3 E, float a2, float a, float c2, float ca) {
  float ndl = dot(s.N, L), nl = max(ndl, 0.0), nv = max(dot(s.N, s.V), 0.04);
  vec3 H = normalize(L + s.V);
  float nh = max(dot(s.N, H), 0.0), vh = max(dot(s.V, H), 0.0);
  // Flesh: light bleeds round the terminator and comes out the colour of blood.
  float w = 0.28 + 0.3 * s.thin;
  float wrap = max(ndl + w, 0.0) / ((1.0 + w) * (1.0 + w));
  vec3 body = s.albedo * mix(vec3(nl), mix(vec3(wrap), s.inside * wrap * 2.0, clamp(1.0 - nl * 3.0, 0.0, 1.0)), 0.65);
  // Through it: broad where the far side is lit, sharp when you look at the lamp.
  float through = max(-ndl, 0.0) * 0.55 + 1.7 * pow(max(dot(s.V, -normalize(L + s.N * 0.35)), 0.0), 7.0);
  body += s.inside * (s.thin * through);
  float spec = sk_ggx(nh, a2) * sk_vis(nl, nv, a) * sk_fres(s.f0, vh);
  float coat = sk_ggx(nh, c2) * sk_vis(nl, nv, ca) * sk_fres(0.04, vh) * s.coat;
  return E * (body * 0.3183 * s.ao + (spec + coat) * nl * s.ao);
}

vec3 sk_light(Skin s) {
  // Normals that turn faster than the pixels do are roughness, not sparkle.
  vec3 dx = dFdx(s.N), dy = dFdy(s.N);
  float var = min(0.35 * (dot(dx, dx) + dot(dy, dy)), 0.25);
  float a = clamp(s.rough * s.rough, 0.02, 1.0), ca = clamp(s.coatRough * s.coatRough, 0.012, 1.0);
  float a2 = min(a * a + var, 1.0), c2 = min(ca * ca + var, 1.0);
  a = sqrt(a2); ca = sqrt(c2);

  vec3 sum = s.emit;
  for (int i = 0; i < 3; i++) {
    vec3 E = uSunCol3[i] * uShade[i];
    if (E.x + E.y + E.z > 0.001) sum += sk_direct(s, uSunDir3[i], E, a2 + 0.004, a, c2 + 0.004, ca);
  }
  for (int i = 0; i < BODY_LIGHTS; i++) {
    if (i >= uBodyLights) break;
    vec3 d = uBLPos[i].xyz - s.p; float r2 = dot(d, d), r = sqrt(r2);
    float win = clamp(1.0 - r2 * uBLCol[i].w, 0.0, 1.0);
    float x = r * uBLPos[i].w, att = win * win / (1.0 + x * x);
    vec3 L = d / max(r, 1e-3);
    if (uBLDir[i].w > -1.5) {
      // A real lamp spills. The beam is where the player aims; the spill is what
      // tells them there is something beside it.
      float c = dot(-L, uBLDir[i].xyz);
      att *= smoothstep(uBLDir[i].w - 0.02, 1.0, c) + 0.05 * smoothstep(0.1, 1.0, c);
    }
    if (att > 1e-5) sum += sk_direct(s, L, uBLCol[i].rgb * att, a2, a, c2, ca);
  }

  // Everything else is the weather.
  float nv = max(dot(s.N, s.V), 0.02);
  vec3 n = uEnvFromWorld * s.N;
  vec3 irr = env_irradiance(n);
  sum += s.albedo * irr * s.ao;
  sum += s.inside * s.thin * env_irradiance(-n) * 0.8;
  vec3 R = uEnvFromWorld * reflect(-s.V, s.N);
  float so = clamp(pow(nv + s.ao, exp2(-16.0 * a - 1.0)) - 1.0 + s.ao, 0.0, 1.0);
  vec2 b = sk_brdf(sqrt(a), nv), c = sk_brdf(sqrt(ca), nv);
  sum += env_radiance(R, sqrt(a)) * (s.f0 * b.x + b.y) * so;
  sum += env_radiance(R, sqrt(ca)) * (0.04 * c.x + c.y) * s.coat * so;
  return sum;
}
`;

/** Detail: four layers of a baked array, triplanar in rest space. */
export const DETAIL_GLSL = /* glsl */`
uniform mediump sampler2DArray uDetail;
#define D_HIDE 0.0
#define D_GROWTH 1.0
#define D_VEIN 2.0
#define D_FLESH 3.0

/** xyz is a surface gradient in rest space, w is height. */
struct Detail { vec3 g; float h; float a; };

Detail detail3(vec3 p, vec3 n, float layer) {
  vec3 w = abs(n); w = max(w - 0.25, 0.0); w /= max(w.x + w.y + w.z, 1e-4);
  vec4 x = texture(uDetail, vec3(p.zy, layer)), y = texture(uDetail, vec3(p.xz, layer)), z = texture(uDetail, vec3(p.xy, layer));
  Detail d;
  vec2 gx = x.xy * 2.0 - 1.0, gy = y.xy * 2.0 - 1.0, gz = z.xy * 2.0 - 1.0;
  d.g = vec3(0.0, gx.y, gx.x) * w.x + vec3(gy.x, 0.0, gy.y) * w.y + vec3(gz, 0.0) * w.z;
  d.h = x.z * w.x + y.z * w.y + z.z * w.z;
  d.a = x.w * w.x + y.w * w.y + z.w * w.z;
  return d;
}
Detail detail2(vec2 uv, float layer) {
  vec4 t = texture(uDetail, vec3(uv, layer));
  Detail d; d.g = vec3(t.xy * 2.0 - 1.0, 0.0); d.h = t.z; d.a = t.w; return d;
}
/** Tilt a world normal by a rest-space gradient. */
vec3 tilt(vec3 N, vec3 g) { return normalize(N - (g - N * dot(g, N))); }
/** Tilt it by a height that only exists in this fragment, metres. */
vec3 bump(vec3 N, vec3 P, float h) {
  vec3 dx = dFdx(P), dy = dFdy(P), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1);
  return normalize(abs(det) * N - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}
`;

/**
 * @param {object} o
 * @param {string} o.pars    vertex declarations, including attributes
 * @param {string} o.vertex  body of `void pose()`: must write vRest .. vTone and
 *                           leave the world position in vP
 * @param {string} o.surface body of `void surface(inout Skin s)` plus anything it needs above it
 */
export function skinMaterial({ lighting, local, pars, vertex, surfacePars = '', surface, uniforms = {}, defines = {}, side = THREE.FrontSide, ...rest }) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    defines, side,
    uniforms: { ...lighting.uniforms, ...(local ? local.uniforms : {}), ...uniforms },
    vertexShader: /* glsl */`
${SKIN_VARYINGS.replaceAll('OUTIN', 'out')}
${QUAT_GLSL}
${pars}
void main() {
${vertex}
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
    fragmentShader: /* glsl */`
precision highp float;
precision highp sampler2DArray;
${SKIN_VARYINGS.replaceAll('OUTIN', 'in')}
layout(location = 0) out vec4 fragColor;
${QUAT_GLSL}
${SKIN_LIGHT_GLSL}
${DETAIL_GLSL}
${surfacePars}
void main() {
  Skin s;
  s.p = vP; s.V = normalize(cameraPosition - vP);
  s.N = normalize(gl_FrontFacing ? vN : -vN);
  s.albedo = vec3(0.05); s.inside = vec3(0.3, 0.1, 0.08); s.thin = vSkin.y;
  s.rough = 0.55; s.coat = 0.8; s.coatRough = 0.28; s.ao = vSkin.x; s.f0 = 0.035; s.emit = vec3(0.0);
${surface}
  // Detail can lean a normal past the horizon, where it would reflect the sky at
  // full strength. Bring it back to grazing.
  float facing_ = dot(s.N, s.V); if (facing_ < 0.06) s.N = normalize(s.N + s.V * (0.06 - facing_));
  vec3 lit_ = uDebug == 0 ? sk_light(s) : uDebug == 1 ? vec3(0.0) : uDebug == 2 ? s.N * 0.5 + 0.5 : vec3(s.ao);
  fragColor = vec4(min(lit_, vec3(60.0)), 1.0);
}`,
    ...rest,
  });
}
