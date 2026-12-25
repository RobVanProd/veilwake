// What the panel is told, and when.
//
// Gauge addresses keep the meaning they have always had: airspeed is the only
// number the pilot steers by; energy is what boost and lights are spent from;
// throttle is what was asked for, so it can disagree with airspeed; medium is
// the density of the vapour the ship is inside, the one readout about the world
// and not the machine; turbulence is what the medium is doing to the hull.
//
// The instruments are limited, honest and slightly behind reality. They are not
// a HUD. The acoustic recorder is the nearest thing here to a contact display
// and it is late, a hand's breadth wide, and sometimes simply wrong.

import { approach, clamp01, shortestAngle, TAU } from '../../core/math.js';

export const GAUGE = {
  AIRSPEED: 0, ENERGY: 1, THROTTLE: 2, MEDIUM: 3, TURBULENCE: 4, STALL: 5, LAMPS: 6, BOOST: 7,
  // The six channels from signature.js, in CHANNELS order, written by walking it.
  SIG_ACOUSTIC: 8, SIG_THERMAL: 9, SIG_PHOTIC: 10, SIG_EM: 11, SIG_WAKE: 12, SIG_RELSPEED: 13,
  /** Total exposure, and how far past caution the worst single channel is. */
  EXPOSURE: 14, ALERT: 15,
};
export const SIG_BASE = GAUGE.SIG_ACOUSTIC;

/** A small private generator: the recorder's errors must not consume the game's. */
class Hiss { constructor(s) { this.s = s; } next() { this.s = (Math.imul(this.s, 1664525) + 1013904223) | 0; return (this.s >>> 8) / 16777216; } }

/**
 * The hull-vibration trace.
 *
 * The hull is the ear. `trace` is a ring of the last sixteen readings, newest
 * first. A reading is taken every `every` seconds, from a low-passed bearing,
 * with an error that shrinks as the contact gets louder but never goes away.
 * With nothing out there it still, occasionally, thinks there is: a player who
 * trusts it completely should be wrong about once a minute.
 *
 * `wave` is what is drawn: bearing from port astern, through dead ahead in the
 * middle, to starboard astern, and how hard the hull is ringing there. Each
 * reading raises a hump that fades over the next ten. The ship's own racket
 * lifts the whole line, so a loud ship listens badly.
 */
export class Recorder {
  constructor(n, points) {
    this.trace = Array.from({ length: n }, () => ({ x: 0, y: 0 }));
    this.wave = new Float32Array(points); this.jag = new Float32Array(points).fill(0.3); this.points = points;
    this.every = 0.62; this.t = 0; this.level = 0; this.bearing = 0; this.ghost = 0; this.ghostAt = 0; this.rng = new Hiss(31);
    this.drawEvery = 1 / 15; this.drawT = 0; this.hiss = new Hiss(977);
  }
  update(dt, contact, power, hull, racket = 0) {
    const want = contact ? clamp01(contact.strength) : 0;
    this.level = approach(this.level, want, want > this.level ? 0.9 : 0.45, dt);
    if (want > 0.02) this.bearing += shortestAngle(this.bearing, contact.bearing) * (1 - Math.exp(-0.85 * dt));
    this.ghost = Math.max(0, this.ghost - dt * 0.35);
    this.t += dt; this.drawT += dt;
    if (this.t >= this.every) this._read(power, hull);
    if (this.drawT >= this.drawEvery) { this.drawT -= this.drawEvery; this._draw(power, clamp01(racket)); }
  }
  _read(power, hull) {
    this.t -= this.every;
    const r = this.rng, T = this.trace;
    for (let i = T.length - 1; i > 0; i--) { T[i].x = T[i - 1].x; T[i].y = T[i - 1].y; }
    if (r.next() < 0.010 + 0.03 * (1 - hull)) { this.ghost = 0.30 + 0.35 * r.next(); this.ghostAt = r.next() * TAU; }
    const useGhost = this.ghost > this.level, s = useGhost ? this.ghost : this.level, b = useGhost ? this.ghostAt : this.bearing;
    const err = (r.next() + r.next() + r.next() - 1.5) * (0.62 - 0.40 * s);
    const drop = r.next() < 0.16 ? 0.25 : 1;                     // a missed beat
    T[0].x = b + err; T[0].y = s * drop * (0.75 + 0.5 * r.next()) * power;
  }
  _draw(power, racket) {
    const N = this.points, T = this.trace, h = this.hiss, ease = this.t / this.every;
    for (let i = 0; i < N; i++) {
      const at = (i / (N - 1) * 2 - 1) * Math.PI; let hump = 0;
      for (let k = 0; k < T.length; k++) {
        if (T[k].y < 0.01) continue;
        const d = shortestAngle(T[k].x, at), w = 0.44 - 0.20 * T[k].y;
        // The newest reading swells in; the old ones sink.
        const v = Math.exp(-d * d / (w * w)) * T[k].y * (k ? Math.exp(-(k - 1 + ease) * 0.24) : ease); if (v > hump) hump = v;
      }
      // Rough, and restless rather than new every time: each point wanders.
      const n = h.next(); this.jag[i] += (n * n * n - this.jag[i]) * 0.38;
      const j = this.jag[i];
      this.wave[i] = Math.min(1, (0.035 + j * (0.24 + 0.55 * racket + 0.75 * hump) + hump * 0.62) * power);
    }
  }
}
