// A body that bends without stretching.
//
//   const spine = new Spine({ nodes: 28, length: 240, anchor: 0.5 });
//   spine.begin(); spine.yaw[i] += ...; spine.solve();
//
// The pose is authored as angles along the body and integrated into positions,
// from the anchor out both ways. That is the difference between an animal and a
// displaced mesh: a sine wave added to x makes the body longer every time it
// bends, and at 240 m the eye reads that as rubber. Vertices carry the station
// they belong to (0 at the head, 1 at the tail) and the shader rides them on the
// result, so all of it costs one uniform upload however many triangles there are.

import * as THREE from 'three';
import { shortestAngle } from '../../core/math.js';

export class Spine {
  constructor({ nodes = 24, length = 1, anchor = 0.5 } = {}) {
    this.n = nodes; this.length = length; this.anchor = anchor;
    this.yaw = new Float32Array(nodes); this.pitch = new Float32Array(nodes); this.roll = new Float32Array(nodes);
    this.p = Array.from({ length: nodes }, () => new THREE.Vector4());
    this.q = Array.from({ length: nodes }, () => new THREE.Vector4(0, 0, 0, 1));
    this.uniforms = { uSpineP: { value: this.p }, uSpineQ: { value: this.q }, uSpineL: { value: length } };
    this.defines = { SPINE_N: nodes };
    this.solve();
  }

  begin() { this.yaw.fill(0); this.pitch.fill(0); this.roll.fill(0); return this; }
  s(i) { return i / (this.n - 1); }

  solve() {
    const { n, yaw, pitch, roll, p, q } = this, ds = this.length / (n - 1);
    // Forward is +z at yaw 0, matching azimuthDir in the simulation.
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        const a = (yaw[i] + yaw[i - 1]) * 0.5, b = (pitch[i] + pitch[i - 1]) * 0.5, c = Math.cos(b);
        x -= Math.sin(a) * c * ds; y -= Math.sin(b) * ds; z -= Math.cos(a) * c * ds;
      }
      p[i].set(x, y, z, 0);
      // yaw about y, then pitch about x (nose up is negative x), then roll about z.
      const sy = Math.sin(yaw[i] / 2), cy = Math.cos(yaw[i] / 2);
      const sp = Math.sin(-pitch[i] / 2), cp = Math.cos(-pitch[i] / 2);
      const sr = Math.sin(roll[i] / 2), cr = Math.cos(roll[i] / 2);
      const ax = cy * sp, ay = sy * cp, az = -sy * sp, aw = cy * cp;
      q[i].set(ax * cr + ay * sr, ay * cr - ax * sr, az * cr + aw * sr, aw * cr - az * sr);
      if (i > 0 && q[i].dot(q[i - 1]) < 0) q[i].multiplyScalar(-1);
    }
    const f = this.anchor * (n - 1), k = Math.min(Math.floor(f), n - 2), t = f - k;
    const ox = p[k].x + (p[k + 1].x - p[k].x) * t, oy = p[k].y + (p[k + 1].y - p[k].y) * t, oz = p[k].z + (p[k + 1].z - p[k].z) * t;
    for (let i = 0; i < n; i++) { p[i].x -= ox; p[i].y -= oy; p[i].z -= oz; }
    return this;
  }

  /** Station s, offset (x, y, z) in its own frame, to object space. */
  at(s, x, y, z, out) {
    const { n, p, q } = this, f = Math.min(Math.max(s, 0), 1) * (n - 1), i = Math.min(Math.floor(f), n - 2), t = f - i;
    const a = p[i], b = p[i + 1], u = q[i], v = q[i + 1];
    let qx = u.x + (v.x - u.x) * t, qy = u.y + (v.y - u.y) * t, qz = u.z + (v.z - u.z) * t, qw = u.w + (v.w - u.w) * t;
    const l = 1 / Math.hypot(qx, qy, qz, qw); qx *= l; qy *= l; qz *= l; qw *= l;
    const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
    return out.set(
      a.x + (b.x - a.x) * t + x + qw * tx + qy * tz - qz * ty,
      a.y + (b.y - a.y) * t + y + qw * ty + qz * tx - qx * tz,
      a.z + (b.z - a.z) * t + z + qw * tz + qx * ty - qy * tx);
  }
}

/**
 * Where the head has been pointing, by distance travelled.
 *
 * A long body does not turn, it follows: the shoulder goes round the corner the
 * head went round, where the head went round it. Heading is kept against metres
 * and not seconds, so an animal that stops keeps the bend it stopped in.
 */
export class Wake {
  constructor(length, slots = 96) {
    this.slots = slots; this.step = length / (slots - 8);
    this.yaw = new Float32Array(slots); this.pitch = new Float32Array(slots);
    this.head = 0; this.over = 0; this.x = NaN; this.y = 0; this.z = 0;
  }
  /** Lay the whole trail straight behind the current heading. */
  reset(yaw, pitch) { this.yaw.fill(yaw); this.pitch.fill(pitch); this.head = 0; this.over = 0; return this; }

  push(p, yaw, pitch) {
    const d = Math.hypot(p.x - this.x, p.y - this.y, p.z - this.z);
    this.x = p.x; this.y = p.y; this.z = p.z;
    if (!(d < 60)) return this.reset(yaw, pitch);   // first call, or it was moved rather than swam
    this.over += d;
    while (this.over >= this.step) {
      this.over -= this.step;
      this.head = (this.head + 1) % this.slots;
      this.yaw[this.head] = yaw; this.pitch[this.head] = pitch;
    }
    this.now = yaw; this.nowPitch = pitch;
    return this;
  }

  /** Heading `d` metres back, relative to `yaw`; and pitch. Writes this.a, this.b. */
  at(d, yaw) {
    const f = Math.min((d + this.step - this.over) / this.step, this.slots - 2), i = Math.floor(f), t = f - i, n = this.slots;
    // Slot -1 is the heading now; the newest stored slot is `over` metres old.
    const g = (k) => (k <= 0 ? this.now ?? yaw : this.yaw[(this.head - k + 1 + n * 2) % n]);
    const h = (k) => (k <= 0 ? this.nowPitch ?? 0 : this.pitch[(this.head - k + 1 + n * 2) % n]);
    const a = shortestAngle(yaw, g(i)), b = shortestAngle(yaw, g(i + 1));
    this.a = a + shortestAngle(a, b) * t; this.b = h(i) + (h(i + 1) - h(i)) * t;
    return this;
  }
}

export const SPINE_GLSL = /* glsl */`
uniform vec4 uSpineP[SPINE_N];
uniform vec4 uSpineQ[SPINE_N];
uniform float uSpineL;
/** Position and orientation at station s. Past either end it carries straight on. */
void spine_at(float s, out vec3 p, out vec4 q) {
  float x = clamp(s, 0.0, 1.0) * float(SPINE_N - 1);
  int i = min(int(x), SPINE_N - 2); float t = x - float(i);
  vec3 a = uSpineP[max(i - 1, 0)].xyz, b = uSpineP[i].xyz, c = uSpineP[i + 1].xyz, d = uSpineP[min(i + 2, SPINE_N - 1)].xyz;
  if (i == 0) a = 2.0 * b - c;
  if (i == SPINE_N - 2) d = 2.0 * c - b;
  p = 0.5 * ((2.0 * b) + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t + (3.0 * b - a - 3.0 * c + d) * t * t * t);
  // Smoothstep would stall the twist at every node; a quadratic blend of three does not.
  float h = t - 0.5; int j = clamp(h < 0.0 ? i : i + 1, 0, SPINE_N - 1);
  float w = h < 0.0 ? h + 1.0 : h;
  vec4 q0 = uSpineQ[max(j - 1, 0)], q1 = uSpineQ[j], q2 = uSpineQ[min(j + 1, SPINE_N - 1)];
  float e = (h < 0.0 ? t : t - 1.0);           // signed distance from node j, -0.5..0.5
  q = normalize(q0 * (0.5 * (0.5 - e) * (0.5 - e)) + q1 * (0.75 - e * e) + q2 * (0.5 * (0.5 + e) * (0.5 + e)));
  float over = s - clamp(s, 0.0, 1.0);
  if (over != 0.0) p += q_rot(q, vec3(0.0, 0.0, -over * uSpineL));
}
`;
