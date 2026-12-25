// The Choir, made visible. Contract 10.4.
//
//   views.register('Choir', (c, o) => new ChoirView(c, o));
//
// Tens of thousands of slivers, forty centimetres long, that do nothing but
// repeat. There is no body to draw, so what has to have a shape is the motion:
// flocks that thicken, fold through themselves and thin out again, and that all
// turn over at once and flash.
//
// And every so often, where one of its echoes is, a flock pours together into
// the outline of the thing it is quoting. It holds it for a few seconds. It is
// not very good at it. Then it lets go. A ship is one of the things it has heard.
//
// Nothing is stepped per animal. Where each one is, is a function of its number
// and the time, worked out in the vertex shader, so a shoal costs one draw and
// the CPU moves seven points. Each instance beyond a few hundred metres stands
// for a knot of animals too small to resolve and is never drawn thinner than a
// pixel and a half; near the ship they are true to size, and they get out of its
// way.
//
// An echo also sends a flash out through the shoal from where it was made, the
// same colour whatever channel it was on. The instruments are where the player
// finds out whether something is real. This only says where to look.
//
// Read, never written: `position`, `radiusM`, `density01`, `echoes.live()`.

import * as THREE from 'three';
import { CreatureView } from '../creatures.js';
import { clamp01, lerp, smoothstep, approach, TAU } from '../../core/math.js';
import { BodyLighting, LocalLight, skinMaterial, trackPixels, PIXEL_GLSL } from './skin.js';
import { hash2 } from './detail.js';

/** Most there are ever drawn, and how they are shared out. */
const COUNT = 52000, FLOCKS = 5, PULSES = 4;
/** One in this many keeps company with the camera instead of a flock. */
const NEAR_EVERY = 10;
/** Points to an outline, and outlines. */
const POINTS = 1024, SHAPES = 4;
const SHAPE = { ship: 0, Listener: 1, Lantern: 2, WakeHunter: 3 };
/** How long a flock takes to become something, stays it, and stops. Seconds. */
const GATHER = 9, HOLD = 7, LOOSE = 6;
/** Metres across, as the shoal remembers it. Bigger than life if it was loud. */
const SIZE = [165, 260, 230, 150];

// ---------------------------------------------------------------------------
// What it has heard, as points in a unit box facing +z
// ---------------------------------------------------------------------------

function outlines() {
  const data = new Float32Array(POINTS * SHAPES * 4);
  const r = (k, i, s) => hash2(k * 3 + i, s, 701);
  const put = (s, k, x, y, z) => { const o = (s * POINTS + k) * 4; data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = r(k, 9, s); };
  for (let k = 0; k < POINTS; k++) {
    const a = r(k, 0, 1), b = r(k, 1, 2), c = r(k, 2, 3), d = r(k, 3, 4), th = d * TAU, sg = c > 0.5 ? 1 : -1;
    // A small ship: a hull that comes to a nose, swept wings, two engines, a fin.
    if (a < 0.36) { const z = b - 0.5, w = 0.095 * Math.pow(smoothstep(0.52, 0.02, z), 0.7) * (z < -0.34 ? 0.7 : 1); put(0, k, Math.cos(th) * w, Math.sin(th) * w * 0.85 + (z > -0.05 && z < 0.2 && Math.sin(th) > 0.6 ? 0.03 : 0), z); }
    else if (a < 0.66) { const x = 0.08 + 0.40 * b; put(0, k, sg * x, -0.02 - 0.10 * b, 0.02 - 0.36 * b - d * 0.26 * (1 - 0.6 * b)); }
    else if (a < 0.86) put(0, k, sg * (0.20 + 0.055 * Math.cos(th)), -0.05 + 0.055 * Math.sin(th), -0.52 + 0.36 * b);
    else put(0, k, 0, 0.07 + 0.22 * b, -0.30 - 0.14 * b - 0.17 * d * (1 - 0.5 * b));
    // The Listener: an eel with a dish for a head, and ears.
    if (a < 0.62) {
      const s = Math.pow(b, 1.15), R = 0.055 * Math.pow(Math.max(0, 1 - s), 0.55) * (1 + 0.3 * Math.sin(s * 7));
      put(1, k, Math.cos(th) * R * 0.8 + 0.05 * Math.sin(s * 8), Math.sin(th) * R + 0.035 * Math.sin(s * 6), 0.42 - s);
    } else if (a < 0.84) { const u = b, w = 0.075 * Math.sin(Math.PI * Math.pow(u, 0.7)), t = (d - 0.5) * 2; put(1, k, sg * (0.04 + 0.17 * u) + t * w * 0.8, 0.04 + 0.33 * u - sg * t * w * 0.5, 0.36 - 0.05 * u); }
    else { const u = Math.sqrt(b), f = (d - 0.5) * 4.6 + Math.PI * 1.5; put(1, k, Math.cos(f) * (0.05 + 0.13 * u), Math.sin(f) * (0.05 + 0.13 * u), 0.36); }
    // The Lantern: the ring, and what holds it.
    const limb = Math.floor(b * 11), la = (limb + 0.5) / 11 * TAU;
    if (a < 0.34) put(2, k, Math.sin(la) * 0.5 + Math.cos(th) * 0.03, -0.02 + 0.06 * (d - 0.5), Math.cos(la) * 0.5 + Math.sin(th) * 0.03);
    else if (a < 0.82) { const u = d, h = 0.27 * Math.sin(Math.PI * Math.pow(u, 0.85)); put(2, k, Math.sin(la) * 0.5 * u, h + 0.02 * u, Math.cos(la) * 0.5 * u); }
    else { const y = c; put(2, k, Math.cos(th) * 0.045 * (1 - y * 0.8), -0.03 + 0.2 * y, Math.sin(th) * 0.045 * (1 - y * 0.8)); }
    // A Wake Hunter: a lance, two wings, a forked tail.
    if (a < 0.5) { const w = 0.045 * Math.sin(Math.PI * Math.pow(b, 0.8)) + 0.008; put(3, k, Math.cos(th) * w * 0.7, Math.sin(th) * w, 0.5 - b); }
    else if (a < 0.86) put(3, k, sg * (0.03 + 0.31 * b), 0.02 * b, 0.20 - 0.24 * b - 0.10 * d * (1 - b * 0.8));
    else put(3, k, 0, sg * 0.15 * b, -0.46 - 0.12 * b + 0.04 * d);
  }
  const t = new THREE.DataTexture(data, POINTS, SHAPES, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true; return t;
}
let shapes = null, sliver = null;

/** One animal: a blade creased down the middle, so half of it is always turned away. */
function sliverGeometry() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0.55, 0.17, 0, 0.08, 0, 0.05, -0.62, -0.17, 0, 0.08]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const PARS = /* glsl */`
uniform float uTime, uRadius, uThick;
uniform vec3 uCentre;                 // world
uniform vec4 uFlock[FLOCKS];          // from the centre, metres; length
uniform vec4 uCourse[FLOCKS];         // velocity, m/s; how thick it is running
uniform vec4 uForm[FLOCKS];           // how much of a shape, which, facing, metres
uniform vec4 uFormAt[FLOCKS];         // where, world; how hard it is letting go
uniform vec4 uPulse[PULSES];          // an echo: where, world; seconds since
uniform highp sampler2D uShapes;
out vec4 vFish;                       // flash, coverage, near, dark
${PIXEL_GLSL}

uvec3 mixed(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 hash3(uint a, uint b) { return vec3(mixed(uvec3(a, b, a ^ 0x9E3779B9u)) >> 8u) / 16777216.0; }
/** Something that swirls, with no source and no memory. */
vec3 swirl(vec3 p, float t) { return vec3(sin(p.y * 1.7 + t) + cos(p.z * 1.3 - t * 0.7), sin(p.z * 1.9 + t * 0.8) + cos(p.x * 1.1 + t * 0.6), sin(p.x * 1.5 - t * 0.9) + cos(p.y * 1.4 + t * 0.5)) * 0.5; }

/** Where number \`h\` of flock f is at time t, in the world. */
vec3 bird(vec3 h, vec3 k, int f, float t) {
  vec4 F = uFlock[f], C = uCourse[f]; float L = F.w, ff = float(f), dt = t - uTime;
  // A sheet, thickest in the middle, stirred so that nobody keeps a neighbour.
  float r = pow(h.x, 0.75), a = h.y * 6.2831853 + t * (0.11 - 0.07 * r) + ff; vec3 q = vec3(r * cos(a), (h.z - 0.5) * 0.24 * (1.2 - r), 0.62 * r * sin(a));
  // Folded over itself, and the fold travels.
  q.y += 0.34 * sin(q.x * 2.1 + t * 0.19 + ff * 2.0) * (0.6 + 0.4 * sin(t * 0.07 + ff)) + 0.17 * sin(q.z * 4.3 - t * 0.27 + ff);
  float tw = 1.5 * q.x * sin(t * 0.083 + ff * 1.7); q.yz = mat2(cos(tw), sin(tw), -sin(tw), cos(tw)) * q.yz;
  // Pressure runs through it in bands.
  q.x += 0.085 * sin(q.x * 9.0 - t * 0.9 + ff) ; q.z += 0.06 * sin(q.z * 11.0 + q.x * 4.0 - t * 1.1);
  q += 0.13 * swirl(q * 2.6 + ff, t * 0.21) + 0.045 * swirl(q * 8.0 - ff, t * 0.43);
  vec3 d = normalize(vec3(C.x, C.y * 0.4, C.z) + 1e-4), s = normalize(vec3(d.z, 0.0, -d.x)), u = cross(d, s);
  vec3 p = uCentre + F.xyz + C.xyz * dt + (d * q.x + u * q.y + s * q.z) * L * mix(1.25, 0.85, C.w);
  p += 2.5 * swirl(k * 40.0, t * 1.3);

  vec4 M = uForm[f];
  if (M.x > 0.0) {
    // Poured into an outline. They arrive one after another and cannot quite keep still.
    vec4 g = texelFetch(uShapes, ivec2(int(k.x * float(POINTS - 1)), int(M.y + 0.5)), 0);
    float cs = cos(M.z), sn = sin(M.z); vec3 w = vec3(g.x * cs + g.z * sn, g.y, -g.x * sn + g.z * cs) * M.w;
    w += (k - 0.5) * M.w * 0.028 + 0.012 * M.w * swirl(g.xyz * 9.0, t * 1.1);
    float m = smoothstep(0.0, 1.0, clamp(M.x * 1.6 - 0.6 * g.w, 0.0, 1.0));
    vec3 way = uFormAt[f].xyz + C.xyz * dt * 0.05 + w; float loose = uFormAt[f].w;
    p = mix(p, way, m) + swirl(w * 0.03 + k * 2.0, t * 0.8) * (0.35 * M.w * m * (1.0 - m) * 2.0 + loose * M.w * 0.5);
  }
  return p;
}
/** The ones that are only ever passing. A lattice that wraps round the eye. */
vec3 mote(vec3 h, vec3 k, float t, vec3 eye) {
  const float W = 230.0; vec3 v = vec3(9.0, 0.6, 5.0) + 5.0 * swirl(floor(k * 5.0) * 1.7, t * 0.05);
  vec3 p = h * W + v * t; p += 16.0 * swirl(p * 0.018, t * 0.13) + 1.8 * swirl(k * 40.0, t * 1.4);
  // Drawn toward sheets, so that they pass in companies.
  float lay = p.y / 23.0 + 0.8 * sin(p.x * 0.031) + 0.7 * sin(p.z * 0.027); p.y -= 23.0 * 0.40 * sin(6.2831853 * lay) / 6.2831853 * 2.2;
  p = eye + mod(p - eye + W * 0.5, W) - W * 0.5;
  // And out of the way of the ship.
  vec3 e = p - eye; float r = length(e); return p + e / max(r, 0.1) * 26.0 * exp(-r * r / 420.0);
}
`;

const VERTEX = /* glsl */`
  uint id = uint(gl_InstanceID); vec3 h = hash3(id, 1u), k = hash3(id, 7u);
  bool passing = id % NEAR_EVERY == 0u; int f = int(mixed(uvec3(id, 11u, 5u)).x % uint(FLOCKS));
  const float D = 0.25; vec3 a, b; float size;
  if (passing) { a = mote(h, k, uTime, cameraPosition); b = mote(h, k, uTime + D, cameraPosition); if (distance(a, b) > 40.0) b = a + vec3(1.0, 0.0, 0.3); }
  else { a = bird(h, k, f, uTime); b = bird(h, k, f, uTime + D); }
  vec3 fwd = b - a; float going = length(fwd) / D; fwd = normalize(fwd + vec3(1e-4, 0.0, 0.0));

  // Turning over. It runs through them as a wave, and it runs out from an echo.
  vec3 at = a - uCentre; float roll = 0.35 * sin(uTime * 0.7 + k.y * 6.28), flash = 0.0;
  float w = dot(at, vec3(0.0115, 0.004, 0.0083)) - uTime * 1.25 + 1.4 * sin(at.y * 0.01 + uTime * 0.13), gate = smoothstep(0.25, 0.9, sin(uTime * 0.17 + float(f) * 2.4));
  flash = pow(0.5 + 0.5 * sin(w), 14.0) * gate;
  for (int i = 0; i < PULSES; i++) { float age = uPulse[i].w; if (age > 9.0) continue; float x = (distance(a, uPulse[i].xyz) - age * 190.0) / 46.0; flash = max(flash, exp(-x * x) * (1.0 - age / 9.0)); }
  float held = passing ? 0.0 : uForm[f].x; flash *= 1.0 - held; roll += 2.6 * flash;

  vec3 sx = normalize(cross(vec3(0.0, 1.0, 0.0), fwd)), up = cross(fwd, sx), sr = sx * cos(roll) + up * sin(roll); up = cross(fwd, sr);
  float far = distance(a, cameraPosition), px = pixel_at(a);
  // A blade seen edge on is nothing. A knot of them has no edge.
  vec3 flat_ = normalize(cross(fwd, cameraPosition - a) + 1e-4); float lie = smoothstep(60.0, 260.0, far); sr = normalize(mix(sr * sign(dot(sr, flat_) + 1e-4), flat_, lie)); up = cross(fwd, sr);
  // True to size within reach of a lamp. Past that, one of these is a knot of them.
  float true_ = 0.42 * mix(0.75, 1.35, k.z), knot = mix(true_, 3.0 * mix(0.6, 1.4, k.z), smoothstep(40.0, 380.0, far)), len = max(knot, 1.55 * px), cover = clamp(knot / len, 0.0, 1.0);
  if (passing) { len = true_; cover = clamp(len / (1.1 * px), 0.0, 1.0); len = max(len, 1.1 * px) * step(length(at), uRadius) * smoothstep(114.0, 92.0, far); }
  float tail = position.z < -0.3 ? 0.30 * sin(uTime * 17.0 + k.x * 50.0) : 0.0, fat = mix(1.0, 2.1, smoothstep(250.0, 1500.0, far));
  vec3 p = sr * (position.x * fat + tail * 0.3) + up * position.y + fwd * position.z;
  vP = a + p * len; vN = normalize(up + sr * position.x * 2.0); vPose = vec4(0.0, 0.0, 0.0, 1.0);
  vRest = position; vRestN = vec3(0.0, 1.0, 0.0); vPart = vec4(0.0); vSkin = vec4(1.0, 0.0, 0.0, 0.0); vTone = vec4(0.0);
  vFish = vec4(flash, cover, smoothstep(170.0, 45.0, far), k.x);
`;

const SURFACE_PARS = /* glsl */`
in vec4 vFish;
`;
const SURFACE = /* glsl */`
  // Dark above, a mirror along the side. Which you get depends which way it is
  // facing, and they are all facing the same way.
  s.N = normalize(dot(vN, s.V) < 0.0 ? -vN : vN);
  float flash = vFish.x, near = vFish.z, c = vFish.y;
  vec3 back = env_radiance(uEnvFromWorld * -s.V, 0.3) * 0.5, sky = env_radiance(uEnvFromWorld * reflect(-s.V, s.N), 0.4), sun = vec3(0.0);
  for (int i = 0; i < 3; i++) sun += uSunCol3[i] * uShade[i];
  vec3 silver = sky * 0.9 + 0.16 * sun + 0.30 * env_irradiance(uEnvFromWorld * vec3(0.0, 1.0, 0.0));
  // Far off there is no facing to see, only how many of them have turned.
  vec3 body = mix(vec3(0.004, 0.005, 0.007) + 0.10 * sky, silver, flash * mix(1.0, 0.65, near));
  s.emit = mix(back, body, c * (1.0 - 0.8 * near)); s.albedo = vec3(0.030, 0.034, 0.038) * near; s.f0 = 0.42 * near; s.rough = 0.34; s.coat = 0.0; s.thin = 0.0; s.ao = near;
`;

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

export class ChoirView extends CreatureView {
  build(ctx) {
    super.build(ctx);
    const c = this.creature, v4 = (n, w = 0) => Array.from({ length: n }, () => new THREE.Vector4(0, 0, 0, w));
    this.lighting = BodyLighting.for(this.opts.clouds); this.local = new LocalLight(this.lighting);
    shapes = shapes || outlines(); sliver = sliver || sliverGeometry();
    const u = this.uniforms = {
      uTime: { value: 0 }, uRadius: { value: c.radiusM || 1500 }, uThick: { value: 0 }, uCentre: { value: new THREE.Vector3() },
      uFlock: { value: v4(FLOCKS) }, uCourse: { value: v4(FLOCKS) }, uForm: { value: v4(FLOCKS) }, uFormAt: { value: v4(FLOCKS) }, uPulse: { value: v4(PULSES, 99) },
      uShapes: { value: shapes }, uViewH: { value: 1080 },
    };
    this.material = skinMaterial({
      lighting: this.lighting, local: this.local, pars: PARS, vertex: VERTEX, surfacePars: SURFACE_PARS, surface: SURFACE,
      uniforms: u, defines: { FLOCKS, PULSES, POINTS, NEAR_EVERY: `${NEAR_EVERY}u` }, side: THREE.DoubleSide,
    });
    const g = this.geometry = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', sliver.attributes.position); g.setIndex(sliver.index);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), (c.radiusM || 1500) * 1.4 + 300);
    this.mesh = new THREE.Mesh(g, this.material); trackPixels(this.mesh, u.uViewH);
    this.object3D.add(this.mesh);
    const id = Number(String(c.id ?? 0).replace(/\D/g, '')) || 0;
    this.seed = hash2(id, 3, 727) * 1000;
    this.thick = c.density01 || 0;
    /** What each flock is busy being, if anything. */
    this.acts = Array.from({ length: FLOCKS }, () => ({ echo: 0, at: -1e9, shape: 0, face: 0, x: 0, y: 0, z: 0 }));
    this.seen = 0; this.pulse = 0; this.pulses = Array.from({ length: PULSES }, () => -1e9);
    this._lit = { x: 0, y: 0, z: 0 };
  }

  /** Where flock f would be if it had nothing to say. */
  _path(f, t, R, out, i) {
    const a = this.seed + f * 17.3, w = 0.011 + 0.0035 * hash2(f, 1, 733), e = 14 / (R * 0.55);
    const p = t * e + a, q = t * w + a * 1.7, r = 0.34 + 0.26 * hash2(f, 2, 733);
    out[i] = R * r * (Math.cos(p * (f & 1 ? -1 : 1) + f) + 0.28 * Math.sin(q));
    out[i + 1] = R * 0.15 * (Math.sin(q * 0.8 + f * 2.1) + (hash2(f, 3, 733) - 0.5) * 2.2);
    out[i + 2] = R * r * (Math.sin(p * (f & 1 ? -1 : 1) + f) + 0.28 * Math.cos(q * 1.1));
  }

  step(dt, d, ctx) {
    const c = this.creature, u = this.uniforms, t = ctx.simTime || 0, R = c.radiusM || 1500, P = c.position, cam = this._v;
    this.object3D.rotation.y = 0;
    this.thick = approach(this.thick, clamp01(c.density01 || 0), 0.5, dt);
    u.uTime.value = t; u.uRadius.value = R; u.uThick.value = this.thick; u.uCentre.value.set(P.x, P.y, P.z);

    const o = this._o || (this._o = new Float32Array(6));
    for (let f = 0; f < FLOCKS; f++) {
      this._path(f, t, R, o, 0); this._path(f, t + 0.5, R, o, 3);
      u.uFlock.value[f].set(o[0], o[1], o[2], lerp(120, 0.17 * R, 0.6) * (0.75 + 0.6 * hash2(f, 4, 733)));
      u.uCourse.value[f].set((o[3] - o[0]) * 2, (o[4] - o[1]) * 2, (o[5] - o[2]) * 2, this.thick);
    }

    // New echoes. Each one flashes; now and then one near a flock is acted out.
    const live = c.echoes && c.echoes.live ? c.echoes.live() : null;
    if (live) for (let i = 0; i < live.length; i++) {
      const e = live[i]; if (e.id <= this.seen || (e.choirId !== undefined && c.id !== undefined && e.choirId !== c.id)) continue;
      this.seen = e.id;
      u.uPulse.value[this.pulse].set(e.x, e.y, e.z, 0); this.pulses[this.pulse] = t; this.pulse = (this.pulse + 1) % PULSES;
      const shape = SHAPE[e.sourceKind] ?? (e.sourceKind && /ship/i.test(e.sourceKind) ? 0 : -1);
      if (shape < 0 || !(e.scan || e.large || hash2(e.id, 1, 739) < 0.4)) continue;
      let best = -1, near = 1100;
      for (let f = 0; f < FLOCKS; f++) {
        if (t - this.acts[f].at < GATHER + HOLD + LOOSE + 12) continue;
        const F = u.uFlock.value[f], x = Math.hypot(P.x + F.x - e.x, P.y + F.y - e.y, P.z + F.z - e.z); if (x < near) { near = x; best = f; }
      }
      if (best < 0) continue;
      // Between the flock and the place, or they would have to teleport to it.
      const A = this.acts[best], F = u.uFlock.value[best], C = u.uCourse.value[best], w = Math.min(1, 420 / Math.max(near, 1)), k = GATHER + 2;
      A.echo = e.id; A.at = t; A.shape = shape;
      A.x = lerp(P.x + F.x + C.x * k, e.x, w); A.y = lerp(P.y + F.y + C.y * k, e.y, w * 0.6); A.z = lerp(P.z + F.z + C.z * k, e.z, w);
      // Side on, so that it can be recognised.
      A.face = Math.atan2(cam.x, cam.z) + (hash2(e.id, 2, 739) < 0.5 ? 1 : -1) * 1.15;
    }
    for (let f = 0; f < FLOCKS; f++) {
      const A = this.acts[f], a = t - A.at, on = a < 0 || a > GATHER + HOLD + LOOSE ? 0 : a < GATHER ? smoothstep(0, GATHER, a) : a < GATHER + HOLD ? 1 : 1 - smoothstep(GATHER + HOLD, GATHER + HOLD + LOOSE, a);
      u.uForm.value[f].set(on, A.shape, A.face, SIZE[A.shape]);
      u.uFormAt.value[f].set(A.x, A.y, A.z, on > 0 ? smoothstep(GATHER + HOLD - 0.4, GATHER + HOLD + 1.2, a) * on : 0);
    }
    for (let i = 0; i < PULSES; i++) u.uPulse.value[i].w = Math.min(t - this.pulses[i], 99);

    // Fewer as it thins, and fewer as it gets small enough that they would pile up.
    const angle = clamp01(0.8 * R / Math.max(d, 1));
    this.geometry.instanceCount = Math.round(COUNT * lerp(0.42, 1, this.thick) * lerp(0.12, 1, angle));
    this.lighting.sync(ctx.clouds);
    // Lit as it is near the eye, if the eye is inside it, else as it is at its edge.
    const L = this._lit, k = Math.min(1, 0.6 * R / Math.max(d, 1)); L.x = P.x - cam.x * k; L.y = P.y - cam.y * k; L.z = P.z - cam.z * k;
    this.local.sync(ctx.clouds, L, dt, 60);
  }

  dispose() { if (this.material) this.material.dispose(); if (this.geometry) this.geometry.dispose(); }
}

/** For the simulation, the tests and anything placing a camera. */
export const CHOIR_BODY = { count: COUNT, flocks: FLOCKS, shapes: SHAPE, gather: GATHER, hold: HOLD, loose: LOOSE };
