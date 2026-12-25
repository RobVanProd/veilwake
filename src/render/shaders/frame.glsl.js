// Everything between the volumetric march and the glass of the monitor.
//
//   ENV_GLSL       read the light probe: radiance and irradiance around the ship
//   PROBE_SH_FRAG  project the probe onto nine spherical harmonics
//   CANOPY_FRAG    the world as seen through wet, scratched, cracked glass
//   DOWN_FRAG / UP_FRAG   the bloom pyramid
//   FINISH_FRAG    exposure, bloom, lens, tone map, grain

/**
 * The light probe, as a chunk any material can paste in.
 *
 * `uEnvMap` is an octahedral picture of everything around the ship — cloud, sky,
 * lightning, a Lantern glowing inside a bank — marched by the same shader that
 * draws the view, once per frame, at 64 x 64. `uEnvSH` is that picture reduced
 * to nine coefficients. Both are in SHIP space: the interior is welded to the
 * ship, and baked transfer dotted with a ship-space environment needs no
 * rotation. Anything working in world space rotates its direction with
 * uEnvFromWorld first.
 */
export const ENV_GLSL = /* glsl */`
uniform sampler2D uEnvMap;
uniform sampler2D uEnvSH;
uniform mat3 uEnvFromWorld;

vec2 env_oct(vec3 d) {
  d /= abs(d.x) + abs(d.y) + abs(d.z);
  vec2 e = d.y >= 0.0 ? d.xz : (1.0 - abs(d.zx)) * vec2(d.x >= 0.0 ? 1.0 : -1.0, d.z >= 0.0 ? 1.0 : -1.0);
  return e * 0.5 + 0.5;
}
/** Radiance from ship-space direction d. rough 0 is the sharp probe, 1 a wide blur. */
vec3 env_radiance(vec3 d, float rough) {
  return textureLod(uEnvMap, env_oct(normalize(d)), clamp(rough, 0.0, 1.0) * 5.0).rgb;
}
/** Raw radiance coefficient i, order: 1, y, z, x, xy, yz, 3zz-1, xz, xx-yy. */
vec3 env_sh(int i) { return texelFetch(uEnvSH, ivec2(i, 0), 0).rgb; }
/** The nine basis functions, in the same order. */
void env_basis(vec3 n, out float Y[9]) {
  Y[0] = 0.282095;
  Y[1] = 0.488603 * n.y; Y[2] = 0.488603 * n.z; Y[3] = 0.488603 * n.x;
  Y[4] = 1.092548 * n.x * n.y; Y[5] = 1.092548 * n.y * n.z;
  Y[6] = 0.315392 * (3.0 * n.z * n.z - 1.0);
  Y[7] = 1.092548 * n.x * n.z; Y[8] = 0.546274 * (n.x * n.x - n.y * n.y);
}
/** Cosine-convolved irradiance over pi for an unoccluded ship-space normal: multiply by albedo. */
vec3 env_irradiance(vec3 n) {
  float Y[9]; env_basis(n, Y);
  vec3 e = env_sh(0) * Y[0];
  e += (env_sh(1) * Y[1] + env_sh(2) * Y[2] + env_sh(3) * Y[3]) * 0.6666667;
  e += (env_sh(4) * Y[4] + env_sh(5) * Y[5] + env_sh(6) * Y[6] + env_sh(7) * Y[7] + env_sh(8) * Y[8]) * 0.25;
  return max(e, vec3(0.0));
}
`;

export const OCT_DECODE = /* glsl */`
vec3 vw_octDecode(vec2 uv) {
  vec2 e = uv * 2.0 - 1.0;
  vec3 d = vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (d.y < 0.0) d.xz = (1.0 - abs(d.zx)) * vec2(d.x >= 0.0 ? 1.0 : -1.0, d.z >= 0.0 ? 1.0 : -1.0);
  return normalize(d);
}
`;

export const PROBE_SH_FRAG = /* glsl */`
in vec2 vUv;
layout(location = 0) out vec4 fragColor;
uniform sampler2D uProbeMap;
${OCT_DECODE}
void main() {
  int k = int(gl_FragCoord.x);
  vec3 sum = vec3(0.0); float w = 0.0;
  // 32 x 32 is one mip down from the probe: four rays averaged per sample.
  for (int j = 0; j < 32; j++) for (int i = 0; i < 32; i++) {
    vec2 uv = (vec2(i, j) + 0.5) / 32.0;
    vec3 n = vw_octDecode(uv);
    // Solid angle of an octahedral texel, up to a constant the weight removes.
    vec3 a = abs(n); float l1 = a.x + a.y + a.z; float dw = l1 * l1 * l1;
    float Y;
    if (k == 0) Y = 0.282095;
    else if (k == 1) Y = 0.488603 * n.y;
    else if (k == 2) Y = 0.488603 * n.z;
    else if (k == 3) Y = 0.488603 * n.x;
    else if (k == 4) Y = 1.092548 * n.x * n.y;
    else if (k == 5) Y = 1.092548 * n.y * n.z;
    else if (k == 6) Y = 0.315392 * (3.0 * n.z * n.z - 1.0);
    else if (k == 7) Y = 1.092548 * n.x * n.z;
    else Y = 0.546274 * (n.x * n.x - n.y * n.y);
    sum += min(textureLod(uProbeMap, uv, 1.0).rgb, vec3(24.0)) * (Y * dw);
    w += dw;
  }
  fragColor = vec4(sum * (12.566371 / w), 1.0);
}
`;

// ---------------------------------------------------------------------------
// The canopy
// ---------------------------------------------------------------------------

export const CANOPY_FRAG = /* glsl */`
in vec2 vUv;
layout(location = 0) out vec4 fragColor;
uniform sampler2D uWorld;      // linear HDR, no interior
uniform sampler2D uSoft;       // the same, an eighth size and blurred
uniform sampler2D uMask;       // depth: 0..1, interior already in it
uniform vec3 uCamFwd, uCamRight, uCamUp;
uniform vec2 uTanHalf;
uniform mat3 uShipFromWorld;
uniform vec3 uEyeShip;         // eye in ship space
uniform vec4 uGlass;           // wetness, frost, airspeed 0..1, time
uniform vec4 uCrack[4];        // xy on the glass, z size, w seed; z 0 is no crack
uniform vec3 uGlassLight;      // what scratches and dust catch
uniform float uAspect;
uniform vec3 uRim[4];          // the pane's edge as half planes on (abs x, y), inward

float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; return fract(p * (p + p)); }
vec2 h22(vec2 p) { vec3 a = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); a += dot(a, a.yzx + 33.33); return fract((a.xx + a.yz) * a.zy); }
float h21(vec2 p) { vec3 a = fract(vec3(p.xyx) * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }

// Water standing on the glass. Each cell may hold one bead; which cells do, and
// how big, drifts slowly, and the airflow drags the whole sheet outward from the
// nose, so beads crawl away from the middle of the view and faster at speed.
// Returns surface slope in xy and coverage in z.
vec3 beads(vec2 g, float scale, float wet, float t, float seed) {
  float r = length(g) + 1e-4;
  vec2 dir = g / r;
  float ang = atan(g.y, g.x);
  // Polar cells, stretched along the flow.
  float lanes = floor(6.2831853 * scale * 0.5);
  float lane = floor((ang / 6.2831853 + 0.5) * lanes);
  float speed = (0.03 + 0.55 * uGlass.z * uGlass.z) * (0.4 + h11(lane + seed) * 0.9);
  float along = log(r + 0.12) * scale * 0.9 - t * speed * (h11(lane * 3.1 + seed) > 0.55 ? 1.0 : 0.06);
  vec2 c = vec2(fract((ang / 6.2831853 + 0.5) * lanes) - 0.5, fract(along) - 0.5);
  vec2 id = vec2(lane, floor(along)) + seed * 17.0;
  vec2 rnd = h22(id);
  float live = smoothstep(1.0 - wet * 0.75, 1.02 - wet * 0.55, rnd.x);
  vec2 o = c - (rnd - 0.5) * vec2(0.45, 0.5);
  o.y *= mix(1.0, 0.55, uGlass.z);
  float rad = (0.10 + 0.24 * rnd.y) * live;
  float d = length(o) / max(rad, 1e-3);
  if (live <= 0.0 || d > 1.0) return vec3(0.0);
  vec2 tang = vec2(-dir.y, dir.x);
  vec2 slope = (tang * o.x + dir * o.y) / max(rad, 1e-3) * d;
  return vec3(slope, smoothstep(1.0, 0.72, d));
}

// What the gasket holds. Water that has run to the edge of a pane stays there:
// fine and still, thick against the frame and gone a hand's breadth in, whether
// or not it is raining in the middle. Slope in xy, coverage in z.
vec3 dew(vec2 g, float scale, float much, float seed) {
  vec2 p = g * scale, i = floor(p), f = fract(p) - 0.5, r = h22(i + seed);
  if (h21(i * 1.7 + seed) > much) return vec3(0.0);
  vec2 o = f - (r - 0.5) * 0.55; o.y *= 0.86;
  float rad = 0.07 + 0.27 * r.x * r.y, d = length(o) / rad;
  return d > 1.0 ? vec3(0.0) : vec3(o / rad * d, smoothstep(1.0, 0.65, d));
}

// And what the top rail lets go of: threads that wander down from it, each with
// a drop at the end that gets heavier, hangs, and goes.
vec3 runs(vec2 g, float below, float t, float seed) {
  float lane = floor(g.x * 26.0 + seed), h = h11(lane * 1.3 + seed);
  if (h > 0.42) return vec3(0.0);
  float life = fract(t * (0.012 + 0.03 * h11(lane + 3.0)) + h * 7.0), len = (0.05 + 0.34 * h11(lane * 2.1 + seed)) * (life < 0.85 ? pow(life / 0.85, 0.35) : 1.0);
  float x = (fract(g.x * 26.0 + seed) - 0.5 - (vn(vec2(below * 14.0, lane)) - 0.5) * 0.45) / 26.0;
  float s = below / len; if (s > 1.12) return vec3(0.0);
  float w = 0.0011 + 0.0007 * h11(lane * 5.0), thread = smoothstep(w, w * 0.4, abs(x)) * smoothstep(1.0, 0.9, s) * step(0.30, vn(vec2(below * 60.0, lane * 3.0)));
  vec2 e = vec2(x, (below - len) * 0.7) / 0.0052; float d = length(e);
  if (d < 1.0) return vec3(e.x, -e.y, 1.0) * vec3(d, d, smoothstep(1.0, 0.7, d));
  return vec3(clamp(x / w, -1.0, 1.0) * thread, 0.0, thread * 0.8);
}

// Laminated glass, struck: straight radials that jink where they meet a flaw,
// short chords between them, and a crushed white pit. Glass breaks in straight
// lines; bending these with noise is what made the first version look drawn.
// x is how much this point is on a crack, yz slope.
vec3 crack(vec2 g, vec4 c) {
  if (c.z <= 0.0) return vec3(0.0);
  vec2 q = g - c.xy; float r = length(q) / c.z;
  if (r > 1.0) return vec3(0.0);
  float a = atan(q.y, q.x) + (floor(vn(vec2(r * 9.0, c.w + floor(atan(q.y, q.x) * 3.0))) * 5.0) * 0.2 - 0.4) * 0.10;
  float n = 13.0 + floor(h11(c.w) * 8.0);
  float s = a / 6.2831853 * n + c.w; float k = floor(s);
  float w = (abs(fract(s) - 0.5 - (h11(k + c.w * 7.0) - 0.5) * 0.7)) / n * 6.28 * r * c.z;
  float h = h11(k * 1.7 + c.w), len = 0.16 + 0.84 * h * h;
  float line = smoothstep(0.0030 * (1.1 - r * 0.6), 0.0003, w) * smoothstep(len, len * 0.7, r) * (0.55 + 0.45 * h11(k * 9.1));
  // A chord is straight in the sector between two radials, so its distance from
  // the pit goes as one over the cosine of the angle off its middle.
  float off = (fract(s) - 0.5) / n * 6.2831853;
  float ring = 0.0;
  for (int j = 0; j < 3; j++) {
    float f = float(j), rr = (0.07 + 0.11 * f + 0.05 * h11(f * 4.1 + c.w)) * (0.92 + 0.16 * h11(k * 2.3 + f));
    float tilt = (h11(k * 3.7 + f + c.w) - 0.5) * 0.5;
    ring = max(ring, smoothstep(0.0045, 0.0008, abs(r * cos(off) + r * sin(off) * tilt - rr)) * step(0.35 + 0.2 * f, h11(k * 5.3 + f * 2.0 + c.w)));
  }
  ring *= 0.7;
  float dust = smoothstep(0.075, 0.0, r) * (0.35 + 0.65 * step(0.45, vn(q * 240.0)));
  float v = max(max(line, ring), dust);
  return vec3(v, normalize(q + 1e-4) * v);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float mask = texture(uMask, vUv).r;
  vec3 rw = normalize(uCamFwd + uCamRight * (ndc.x * uTanHalf.x) + uCamUp * (ndc.y * uTanHalf.y));
  vec3 rd = uShipFromWorld * rw;
  // The glass is a shell a metre and a half around a point near the headrest, so
  // what is on it shifts against the world when the head moves, and not when the
  // ship does.
  vec3 ro = uEyeShip - vec3(0.0, 0.55, 1.9);
  float b = dot(ro, rd), t = -b + sqrt(max(b * b - dot(ro, ro) + 2.25, 0.0));
  vec3 q = (ro + rd * t) / 1.5;
  vec2 g = q.xy / max(-q.z, 0.15);

  vec2 slope = vec2(0.0); float cover = 0.0;
  float wet = uGlass.x;
  if (wet > 0.004 && q.z < 0.0) {
    vec3 a = beads(g, 9.0, wet, uGlass.w, 1.0);
    vec3 c = beads(g * 1.13 + 0.07, 21.0, wet * 0.95, uGlass.w * 0.8, 5.0);
    vec3 e = beads(g * 0.97 - 0.05, 46.0, wet * 0.9, uGlass.w * 0.3, 9.0);
    slope = a.xy * a.z + c.xy * c.z * 0.7 * (1.0 - a.z) + e.xy * e.z * 0.45 * (1.0 - max(a.z, c.z));
    cover = max(a.z, max(c.z, e.z * 0.7));
  }
  if (q.z < 0.0) {
    vec2 m = vec2(abs(g.x), g.y);
    float in_ = 9.0, held = 0.0, k = mix(20.0, 7.5, vn(g * 3.1 + 4.0));
    for (int i = 0; i < 4; i++) { float e = dot(uRim[i].xy, m) + uRim[i].z; in_ = min(in_, e); held += exp(-max(e, 0.0) * k); }
    if (in_ > 0.0) {
      // Never an even border: the corners get it from both sides, and it pools.
      held *= (0.35 + 1.1 * vn(g * 6.0)) * (0.75 + 0.5 * wet);
      vec3 a = dew(g, 34.0, held * 0.34, 3.0), c = dew(g + 0.013, 74.0, held * 0.6, 11.0), e = dew(g - 0.021, 150.0, held * 0.95, 23.0);
      // Straight down from whichever part of the rail is overhead.
      float below = min((dot(uRim[0].xy, m) + uRim[0].z) / -uRim[0].y, (dot(uRim[1].xy, m) + uRim[1].z) / -uRim[1].y);
      vec3 r = runs(g, below, uGlass.w, 2.0);
      vec3 w = r.z > 0.05 ? r : a.z > 0.05 ? a : c.z > 0.05 ? c : e;
      if (w.z > cover) { slope = mix(slope, w.xy, w.z); cover = max(cover, w.z * 0.95); }
    }
  }
  // Breath and rime: creeps in from the frame, thins where the beads have run.
  float edge = smoothstep(0.45, 1.5, length(g * vec2(0.85, 1.25)));
  float fr = uGlass.y * clamp(edge * 1.3 + (vn(g * 5.0) - 0.45) * 0.7 + (vn(g * 31.0) - 0.5) * 0.35, 0.0, 1.0);
  fr *= 1.0 - cover * 0.8;

  vec3 cr = vec3(0.0);
  for (int i = 0; i < 4; i++) { vec3 k = crack(g, uCrack[i]); if (k.x > cr.x) cr = k; }

  vec2 bend = (slope * 0.055 + cr.yz * 0.02) * vec2(1.0 / uAspect, 1.0);
  vec2 uv = clamp(vUv - bend, vec2(0.001), vec2(0.999));
  // A bead that would have refracted the interior shows the world instead; the
  // interior is drawn over all of this anyway.
  vec3 sharp = texture(uWorld, uv).rgb;
  vec3 soft = texture(uSoft, uv).rgb;
  vec3 col = mix(sharp, soft, clamp(fr * 0.94 + cover * 0.25, 0.0, 1.0));
  col *= 1.0 - cover * 0.10;
  if (cover > 0.0) {
    // A drop is a fisheye: it holds the whole scene upside down, so on dark
    // glass it is as bright as the brightest thing ahead of the ship.
    vec3 sky = max(max(texture(uSoft, vec2(0.25, 0.42)).rgb, texture(uSoft, vec2(0.75, 0.42)).rgb), texture(uSoft, vec2(0.5, 0.68)).rgb);
    vec3 held = mix(texture(uSoft, clamp(vUv - slope * 0.42, vec2(0.02), vec2(0.98))).rgb, sky, 0.25);
    float limb = pow(clamp(length(slope), 0.0, 1.0), 3.0);
    col = mix(col, held, cover * 0.55);
    col += sky * cover * limb * smoothstep(0.3, -0.8, slope.y) * 0.8;
    col += (sky * 2.2 + uGlassLight * 0.10) * cover * smoothstep(0.17, 0.03, distance(slope, vec2(-0.10, 0.15)));
  }

  // Wear. Hairlines that only exist when something bright is behind them.
  // Wiped in arcs, because that is how glass gets scratched.
  float arc = length(g - vec2(0.35, -2.6)), arc2 = length(g - vec2(-1.9, 1.4));
  float along = atan(g.y + 2.6, g.x - 0.35), along2 = atan(g.y - 1.4, g.x + 1.9);
  float hair = pow(vn(vec2(arc * 300.0, along * 9.0)), 18.0) + pow(vn(vec2(arc2 * 260.0, along2 * 7.0) + 9.0), 20.0);
  col += (soft * 0.10 + uGlassLight * 0.015) * hair;
  col += (soft * 0.10 + uGlassLight * 0.01) * fr;
  col = mix(col, soft * 1.6 + uGlassLight * 0.06, cr.x * 0.75);
  fragColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Bloom, and the end of the chain
// ---------------------------------------------------------------------------

export const DOWN_FRAG = /* glsl */`
in vec2 vUv;
layout(location = 0) out vec4 fragColor;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 o) { return min(texture(uSrc, vUv + o * uTexel).rgb, vec3(60.0)); }
float k(vec3 c) { return uFirst > 0.5 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b))) : 1.0; }
void main() {
  // Thirteen taps in five overlapping boxes. The first level is weighted by
  // inverse brightness so one hot pixel cannot make a pulsing blob.
  vec3 a = s(vec2(-2, 2)), b = s(vec2(0, 2)), c = s(vec2(2, 2)), d = s(vec2(-2, 0)), e = s(vec2(0)), f = s(vec2(2, 0));
  vec3 g = s(vec2(-2, -2)), h = s(vec2(0, -2)), i = s(vec2(2, -2));
  vec3 j = s(vec2(-1, 1)), l = s(vec2(1, 1)), m = s(vec2(-1, -1)), n = s(vec2(1, -1));
  vec3 g0 = (j + l + m + n) * 0.25, g1 = (a + b + d + e) * 0.25, g2 = (b + c + e + f) * 0.25, g3 = (d + e + g + h) * 0.25, g4 = (e + f + h + i) * 0.25;
  float w0 = 0.5 * k(g0), w1 = 0.125 * k(g1), w2 = 0.125 * k(g2), w3 = 0.125 * k(g3), w4 = 0.125 * k(g4);
  fragColor = vec4((g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);
}
`;

export const UP_FRAG = /* glsl */`
in vec2 vUv;
layout(location = 0) out vec4 fragColor;
uniform sampler2D uSrc; uniform sampler2D uPrev; uniform vec2 uTexel; uniform float uMix;
void main() {
  vec3 c = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    float w = (2.0 - abs(float(i))) * (2.0 - abs(float(j))) / 16.0;
    c += texture(uSrc, vUv + vec2(i, j) * uTexel).rgb * w;
  }
  fragColor = vec4(mix(texture(uPrev, vUv).rgb, c, uMix), 1.0);
}
`;

export const FINISH_FRAG = /* glsl */`
in vec2 vUv;
layout(location = 0) out vec4 fragColor;
uniform sampler2D uFrame;
uniform sampler2D uBloom;
uniform sampler2D uEnvSH;
uniform sampler2D uBlueNoise;
uniform float uExposure;
uniform float uDitherPhase;
uniform vec4 uFilm;        // bloom, vignette, aberration, grain
uniform vec4 uNerve;       // dread 0..1, shock 0..1, heartbeat 0..1, blackout 0..1
uniform float uAdapt;      // how far the eye opens in the dark
uniform float uAspect;

float vw_blue(vec2 p) { ivec2 sz = textureSize(uBlueNoise, 0); return texelFetch(uBlueNoise, ivec2(p) % sz, 0).r; }
vec3 vw_aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 vw_srgb(vec3 c) {
  vec3 lo = c * 12.92, hi = 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}
void main() {
  vec2 c = vUv - 0.5; vec2 cc = c * vec2(uAspect, 1.0); float r2 = dot(cc, cc);
  // A blow lands as the image being struck, not as the image being moved.
  vec2 uv = vUv + c * (uNerve.y * 0.05 * sin(sqrt(r2) * 40.0 - uDitherPhase * 6.0) * exp(-r2 * 3.0) - uNerve.z * 0.006);
  float ab = uFilm.z * (0.35 + r2) + uNerve.y * 0.010;
  vec3 col = vec3(texture(uFrame, uv + c * ab).r, texture(uFrame, uv).g, texture(uFrame, uv - c * ab).b);
  vec3 bl = texture(uBloom, uv).rgb;
  col = mix(col, bl, uFilm.x);

  // The eye. The probe's mean radiance is what this room is lit by, so it is
  // what the pupil answers to; partial, because a dark cloud must stay dark.
  float amb = max(dot(texelFetch(uEnvSH, ivec2(0), 0).rgb, vec3(0.2126, 0.7152, 0.0722)) * 0.282095, 1e-4);
  float eye = clamp(pow(0.10 / amb, uAdapt), 0.60, 1.9);
  col *= uExposure * eye;

  float vig = exp(-r2 * (uFilm.y + uNerve.x * 0.9 + uNerve.z * 0.5));
  col *= vig;
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(lum) * vec3(0.93, 1.0, 1.05), uNerve.x * 0.35);
  col *= 1.0 - uNerve.w;

  col = vw_srgb(vw_aces(col));
  float n = fract(vw_blue(gl_FragCoord.xy) + uDitherPhase) - 0.5;
  // Grain sits in the shadows, where film and frightened eyes both put it.
  col += n * (1.0 / 255.0 + (uFilm.w + uNerve.x * 0.03) * (1.0 - smoothstep(0.0, 0.55, lum)) * 0.6);
  fragColor = vec4(col, 1.0);
}
`;
