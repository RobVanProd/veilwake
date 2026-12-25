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
  /** Total exposure, and the worst single channel (the warning lamp). */
  EXPOSURE: 14, ALERT: 15,
};
export const SIG_BASE = GAUGE.SIG_ACOUSTIC;

/** A small private generator: the recorder's errors must not consume the game's. */
class Hiss { constructor(s) { this.s = s; } next() { this.s = (Math.imul(this.s, 1664525) + 1013904223) | 0; return (this.s >>> 8) / 16777216; } }

/**
 * The hydrophone recorder.
 *
 * `trace` is a ring of the last sixteen readings, newest first, as a uniform the
 * dial draws outside in. A reading is taken every `every` seconds, from a
 * low-passed bearing, with an error that shrinks as the contact gets louder but
 * never goes away. With nothing out there it still, occasionally, thinks there
 * is: a player who trusts it completely should be wrong about once a minute.
 */
export class Recorder {
  constructor(n, make) {
    this.trace = Array.from({ length: n }, make);
    this.every = 0.62; this.t = 0; this.level = 0; this.bearing = 0; this.ghost = 0; this.ghostAt = 0; this.rng = new Hiss(31);
  }
  update(dt, contact, power, hull) {
    const want = contact ? clamp01(contact.strength) : 0;
    this.level = approach(this.level, want, want > this.level ? 0.9 : 0.45, dt);
    if (want > 0.02) this.bearing += shortestAngle(this.bearing, contact.bearing) * (1 - Math.exp(-0.85 * dt));
    this.ghost = Math.max(0, this.ghost - dt * 0.35);
    this.t += dt;
    if (this.t < this.every) return;
    this.t -= this.every;
    const r = this.rng, T = this.trace;
    for (let i = T.length - 1; i > 0; i--) T[i].copy(T[i - 1]);
    if (r.next() < 0.010 + 0.03 * (1 - hull)) { this.ghost = 0.30 + 0.35 * r.next(); this.ghostAt = r.next() * TAU; }
    const useGhost = this.ghost > this.level, s = useGhost ? this.ghost : this.level, b = useGhost ? this.ghostAt : this.bearing;
    const err = (r.next() + r.next() + r.next() - 1.5) * (0.62 - 0.40 * s);
    const drop = r.next() < 0.16 ? 0.25 : 1;                     // a missed beat
    T[0].set(b + err, s * drop * (0.75 + 0.5 * r.next()) * power);
  }
}
