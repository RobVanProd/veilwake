// How the creatures attack.
//
//   creature.strikes = new Breach({ rng })      // Listener
//   creature.strikes = new Dart({ rng })        // Wake Hunter
//   creature.strikes = new Discharge()          // Lantern
//
// Until this file existed nothing in the game could touch the player. The
// Listener reached COMMITTED and then followed at 20 m/s a ship that cannot fly
// slower than 60, and "taken" was a timer running while it stood nearby. The
// attention ladder, the acoustics, the silence: all of it was a very careful way
// of deciding whether to do nothing.
//
// One rule keeps an attack fair, and every class here obeys it: **a strike goes
// where the creature believes you are, and it stops learning before it leaves.**
// The Listener aims at a dead-reckoned line drawn through the last things it
// heard, so a pilot who cuts their engines in the silence watches a 240 m animal
// come through the cloud exactly where they would have been.
//
// Off unless asked for, like carving, so the contract tests can study a creature
// that is not also trying to kill something. Everything that happens is pushed
// onto `ctx.events`; nothing here knows there is a hull, a camera or a sound.

import { STATE, STATE_ORDER, vec, vcopy, vdist, azimuthDir, wrapAngle } from './creature.js';
import { clamp, clamp01, lerp, approach, shortestAngle, smoothstep } from '../../core/math.js';

const rank = (s) => STATE_ORDER.indexOf(s);
const emit = (ctx, ev) => { if (ctx.events) ctx.events.push(ev); return ev; };

/**
 * Where a dead-reckoned track says something will be at time t.
 *
 * `quiet` is how long since it was last heard. A thing that has stopped making
 * noise is a thing that has stopped pushing, and an animal that has hunted for
 * long enough knows that; it guesses long, because it has never met anything as
 * draggy as a ship, and that is the pilot's margin.
 */
export const COAST = { afterSec: 0.7, tauSec: 7 };
export function predict(track, t, out = vec(), quiet = 0) {
  let dt = Math.max(0, t - track.t);
  if (quiet > COAST.afterSec) dt = COAST.tauSec * (1 - Math.exp(-dt / COAST.tauSec));
  out.x = track.x + track.vx * dt; out.y = track.y + track.vy * dt; out.z = track.z + track.vz * dt;
  return out;
}

/** Yaw and pitch toward a direction, rate limited. Returns the pointing vector. */
function face(c, dx, dy, dz, rate, dt, out) {
  const want = Math.atan2(dx, dz), wp = Math.atan2(dy, Math.max(Math.hypot(dx, dz), 1e-3));
  c.heading = wrapAngle(c.heading + clamp(shortestAngle(c.heading, want), -rate * dt, rate * dt));
  c.pitch = (c.pitch || 0) + clamp(wp - (c.pitch || 0), -rate * dt, rate * dt);
  const d = azimuthDir(c.heading), cp = Math.cos(c.pitch);
  out.x = d.x * cp; out.y = Math.sin(c.pitch); out.z = d.z * cp;
  return out;
}

// ---------------------------------------------------------------------------
// The Listener
// ---------------------------------------------------------------------------

/**
 * The shape of one attack: dive, hush, swell, lunge, overrun.
 *
 * Contract §10.1a. The timings are the design. From the start of the hush to
 * contact is about eight seconds, and only the first three of them are spent
 * listening; from the moment it commits to a line the pilot has a shade under
 * five, which at cruise is long enough for a hard turn to clear the jaws by a
 * hundred metres and not long enough to think about it first.
 */
export const BREACH = {
  reachM: 3400,            // it will not start on something further off than this
  staleSec: 14,            // or that it has not heard for this long
  standoffM: 940,
  /**
   * Radians off the bow it likes to come from, best first. Close to head on is
   * what makes a miss worth having: a pilot who cuts their engines stops short
   * of the aim by a few hundred metres, and how much of that is sideways, and so
   * how far away it goes past, is the sine of this.
   */
  bow: [0.14, 0.24, 0.38, 0.60],
  diveMps: 340, diveAccel: 320, diveMaxSec: 10,
  diveGain: 3.2,           // or this many times what it is chasing
  hushSec: [2.6, 3.8],
  swellSec: 1.7,
  warnSec: 3.4,            // swell to contact, at the least
  lungeMps: 320, lungeRampSec: 0.55,
  maxLungeM: 2600,
  overrunM: 1150, overrunSec: 2.4,
  restSec: [9, 14],
  restLoudSec: [3.5, 6],   // while it can still hear you: nothing to stop for
  jawsM: 46,               // half the gape: inside this you are in its mouth
  shockM: 230,             // the pressure wave off its flank
  /**
   * How far it can bend its line toward something it can still hear, rad/s.
   * Small, and the whole price of leaving the engine running: over a three
   * second lunge it is worth about two hundred metres, which is a turn's worth.
   */
  homing: 0.15,
  /**
   * dB(V) at the ear below which it hears nothing while it is lunging. Its own
   * rush deafens it. Cruise carries over this from about five hundred metres,
   * full power from a kilometre, and a ship with its engines cut only once it is
   * already inside the mouth, so the throttle decides how good its aim gets.
   */
  lungeDeafDb: 26,
  /**
   * The vapour it drives in front of it. A lunge across open air used to be a
   * dot getting larger from a kilometre out, and where to come up from could not
   * mend that, because half of the time there was no cover anywhere near. So it
   * brings its own: a front `frontM` ahead of its middle, which it outruns and
   * bursts out of `breakM` short of where it is going. A pilot who cut
   * their engines is well short of that themselves.
   */
  frontM: 250, frontR: 215, breakM: 60, frontStepM: 40,
  // What a miss teaches it. Losing something that went silent costs it a rung.
  missLoud: 0.05, missQuiet: 0.26,
};

export class Breach {
  constructor({ rng = null, cfg = {} } = {}) {
    this.cfg = { ...BREACH, ...cfg };
    this.rng = rng;
    this.phase = 'idle';
    this.age = 0;
    this.readyAt = 0;
    this.count = 0;
    this.scripted = false;
    this.from = vec(); this.aim = vec(); this.dir = vec(0, 0, 1);
    this._p = vec(); this._off = vec(); this._v = 0; this._dv = this.cfg.diveMps; this._gone = 0; this._need = 0; this._span = 0;
    this._passed = false; this._hit = false; this._least = Infinity;
    this._wall = { x: 0, y: 0, z: 0, n: 0 }; this._lobe = vec();
  }

  _draw([a, b]) { return this.rng ? this.rng.range(a, b) : (a + b) * 0.5; }
  _to(phase, sec = 0) { this.phase = phase; this.age = 0; this._need = sec; }
  get busy() { return this.phase !== 'idle'; }
  /** Seconds until contact, or null while it has not chosen a line. */
  eta(c) {
    if (this.phase === 'swell') return this._need - this.age + vdist(c.position, this.aim) / this.cfg.lungeMps;
    if (this.phase === 'lunge' && !this._passed) return Math.max(0, this._span - this._gone) / this.cfg.lungeMps;
    return null;
  }

  /**
   * Put it somewhere and have it cross a point, for a beat that wants the player
   * to see the thing before it hunts them. No aim, no attention, same animal:
   * if the player flies into it that is on them.
   *
   * `through` may be a function of the seconds left until it gets there, asked
   * again every step until it goes, so a pilot who throttles back while it is
   * winding up still gets it across the bow and not half a kilometre off.
   */
  stage(c, ctx, from, through, { hush = 1.2 } = {}) {
    this._through = typeof through === 'function' ? through : null;
    if (this._through) through = this._through(hush + this.cfg.swellSec + 3);
    vcopy(c.position, from); vcopy(this.aim, through);
    this.scripted = true;
    c.velocity.x = c.velocity.y = c.velocity.z = 0;
    c.speed = 0; c.listening = true; c.dormant = false;
    const dx = through.x - from.x, dy = through.y - from.y, dz = through.z - from.z;
    c.heading = Math.atan2(dx, dz); c.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    if (c.corridor) c.corridor.lift();
    this._to('hush', hush);
    emit(ctx, { kind: 'hush', creature: c, seconds: hush, scripted: true });
  }

  /** @returns {boolean} true while the strike, and not the patrol, is moving the body */
  update(dt, ctx, c) {
    const K = this.cfg, t = ctx.t;
    this.age += dt;
    switch (this.phase) {
      case 'idle': return this._idle(dt, ctx, c);

      case 'dive': {
        // Down first, then up under the place it means to be. It leaves the
        // player looking at the hole it went into.
        // It goes on hearing on the way, so the place moves with what it hears.
        if (c.track && t - c.track.heard < 1 && this.age < K.diveMaxSec - 2) {
          this._dv = Math.max(this._dv, K.diveGain * Math.hypot(c.track.vx, c.track.vz));
          const left = vdist(this.from, c.position) / (this._dv * 0.85) + (K.hushSec[0] + K.hushSec[1]) / 2 + K.swellSec + K.standoffM / K.lungeMps;
          const q = predict(c.track, t + left, this._p), k = 1 - Math.exp(-1.2 * dt);
          this.from.x += (q.x + this._off.x - this.from.x) * k;
          this.from.y += (q.y + this._off.y - this.from.y) * k;
          this.from.z += (q.z + this._off.z - this.from.z) * k;
        }
        const dx = this.from.x - c.position.x, dz = this.from.z - c.position.z;
        const left = Math.hypot(dx, this.from.y - c.position.y, dz);
        const sag = -0.55 * clamp01(left / Math.max(this._span, 1) - 0.35) * left;
        this._v = Math.min(this._v + K.diveAccel * dt, this._dv, left * 1.6 + 140);
        const f = face(c, dx, this.from.y + sag - c.position.y, dz, 1.6, dt, this.dir);
        this._move(c, f, this._v, dt);
        c.strike = approach(c.strike || 0, 0.12, 2, dt);
        if (left < 110 || this.age > K.diveMaxSec) {
          c.velocity.x = c.velocity.y = c.velocity.z = 0;
          c.listening = true;
          const s = this._draw(K.hushSec);
          this._to('hush', s);
          emit(ctx, { kind: 'hush', creature: c, seconds: s, scripted: false });
        }
        break;
      }

      case 'hush': {
        c.speed = 0;
        this._lead(c, this._need - this.age + K.swellSec);
        const at = this.scripted ? this.aim : c.track ? predict(c.track, t, this._p, t - c.track.heard) : this.aim;
        face(c, at.x - c.position.x, at.y - c.position.y, at.z - c.position.z, 0.8, dt, this.dir);
        if (this.age < this._need) break;
        if (!this.scripted && !this._lock(ctx, c)) { this._end(ctx, c, 1.5); break; }
        // Never less than the warning, however close it came up.
        const lean = Math.max(K.swellSec, K.warnSec - vdist(this.aim, c.position) / K.lungeMps);
        this._to('swell', lean); this._wall.n = 0;
        emit(ctx, { kind: 'swell', creature: c, seconds: lean, aim: { ...this.aim }, scripted: this.scripted,
          quiet: !this.scripted && t - c.track.heard > 0.9 });
        break;
      }

      case 'swell': {
        const u = clamp01(this.age / this._need);
        this._lead(c, this._need - this.age);
        const f = face(c, this.aim.x - c.position.x, this.aim.y - c.position.y, this.aim.z - c.position.z, 2.4, dt, this.dir);
        // It leans before it goes, and the cloud in front of it leans too.
        this._move(c, f, 26 * u, dt);
        c.strike = 0.12 + 0.38 * u; c.gape = 0.30 * u * u;
        this._front(ctx, c, f, lerp(40, K.frontM, u), lerp(90, K.frontR, u), smoothstep(0, 0.8, u), 14);
        if (this.age < this._need) break;
        const dx = this.aim.x - c.position.x, dy = this.aim.y - c.position.y, dz = this.aim.z - c.position.z;
        this._span = Math.hypot(dx, dy, dz) || 1;
        this.dir.x = dx / this._span; this.dir.y = dy / this._span; this.dir.z = dz / this._span;
        c.heading = Math.atan2(dx, dz); c.pitch = Math.asin(clamp(this.dir.y, -1, 1));
        this._gone = 0; this._passed = this._hit = false; this._least = Infinity; this.count++;
        c.listening = false;
        this._to('lunge');
        emit(ctx, { kind: 'lunge', creature: c, dir: { ...this.dir }, span: this._span, scripted: this.scripted });
        break;
      }

      case 'lunge': this._lunge(dt, ctx, c); break;

      case 'overrun': {
        const u = clamp01(this.age / K.overrunSec);
        c.gape = approach(c.gape, 0, 4, dt); c.strike = 1 - u;
        this._move(c, this.dir, lerp(K.lungeMps, 24, smoothstep(0, 1, u)), dt);
        if (u < 0.6 && c.carving && c.corridor) c.corridor.carve(c.position.x, c.position.y, c.position.z, t);
        if (u >= 1) this._end(ctx, c, this._draw(!this.scripted && c.track && t - c.track.heard < 2.5 ? K.restLoudSec : K.restSec));
        break;
      }
    }
    c.lungePhase = this.phase;
    if (c.corridor) {
      c.corridor.tick(t);
      if (this.phase !== 'lunge' && this.phase !== 'overrun') c.corridor.lift();
    }
    return true;
  }

  /** Keep a staged crossing aimed at where it is wanted, `wait` seconds before it goes. */
  _lead(c, wait) {
    if (this.scripted && this._through) vcopy(this.aim, this._through(wait + this.cfg.lungeRampSec * 0.6 + vdist(this.aim, c.position) / this.cfg.lungeMps));
  }

  _idle(dt, ctx, c) {
    const K = this.cfg, t = ctx.t, tr = c.track;
    c.gape = approach(c.gape || 0, 0, 3, dt); c.strike = approach(c.strike || 0, 0, 2, dt);
    c.pitch = approach(c.pitch || 0, 0, 0.8, dt);
    c.lungePhase = 'idle';
    if (t < this.readyAt || c.listening || rank(c.state) < rank(STATE.TRACKING)) return false;
    // One sound is a place. It takes a few to be a direction.
    if (!tr || tr.n < 4 || t - tr.heard > K.staleSec) return false;
    const now = predict(tr, t, this._p);
    if (vdist(now, c.position) > K.reachM) return false;

    // Somewhere off the bow, for preference in cloud, for preference close. Off
    // the bow because an attack nobody can see coming is a dice roll, and in
    // cloud because one that is watched from a kilometre out is not an attack.
    // The run there is part of the prediction. A ship on boost covers a kilometre
    // while it dives, so a fixed allowance had it surfacing behind and giving up.
    this._dv = Math.max(K.diveMps, K.diveGain * Math.hypot(tr.vx, tr.vz));
    const after = (K.hushSec[0] + K.hushSec[1]) / 2 + K.swellSec + K.standoffM / K.lungeMps;
    let run = 4.5, p = predict(tr, t + run + after, vec());
    for (let i = 0; i < 3; i++) { run = clamp(vdist(p, c.position) / (this._dv * 0.85) + 1.2, 2.5, K.diveMaxSec); predict(tr, t + run + after, p); }
    const v = Math.hypot(tr.vx, tr.vz);
    const base = v > 12 ? Math.atan2(tr.vx, tr.vz) : Math.atan2(c.position.x - p.x, c.position.z - p.z);
    let best = -Infinity;
    for (let i = 0; i < 8; i++) {
      const a = base + (i & 1 ? -1 : 1) * K.bow[i >> 1];
      const x = p.x + Math.sin(a) * K.standoffM, z = p.z + Math.cos(a) * K.standoffM;
      for (const dy of [-170, -50, 90]) {
        const y = p.y + dy;
        let rho = 0;
        if (ctx.medium) rho = ctx.medium.sample(x, y, z, t).density;
        const far = Math.hypot(x - c.position.x, y - c.position.y, z - c.position.z);
        const s = Math.min(rho * 2.2, 1) - far / 4200 - (i >> 1) * 0.08 + (this.rng ? this.rng.range(0, 0.25) : 0);
        if (s > best) { best = s; this.from.x = x; this.from.y = y; this.from.z = z; }
      }
    }
    this._off.x = this.from.x - p.x; this._off.y = this.from.y - p.y; this._off.z = this.from.z - p.z;
    this.scripted = false;
    this._v = Math.max(c.speed || 0, 20);
    this._span = vdist(this.from, c.position);
    c.callActive = false; c.emissionDb = 0;
    this._to('dive');
    emit(ctx, { kind: 'dive', creature: c });
    return true;
  }

  /** Choose a line, from what has been heard and nothing else. */
  _lock(ctx, c) {
    const K = this.cfg, tr = c.track;
    if (!tr) return false;
    let s = K.swellSec + K.standoffM / K.lungeMps;
    for (let i = 0; i < 4; i++) {
      predict(tr, ctx.t + s, this.aim, ctx.t - tr.heard);
      s = K.swellSec + vdist(this.aim, c.position) / K.lungeMps + K.lungeRampSec * 0.5;
    }
    return vdist(this.aim, c.position) <= K.maxLungeM;
  }

  _lunge(dt, ctx, c) {
    const K = this.cfg, t = ctx.t, d = this.dir;
    const v = lerp(90, K.lungeMps, clamp01(this.age / K.lungeRampSec));
    // Bend toward it while it can still be heard. Stops the instant it cannot.
    if (!this.scripted && !this._passed && c.track && t - c.track.heard < 0.5) {
      const q = predict(c.track, t + Math.max(0, this._span - this._gone) / K.lungeMps, this._p);
      const wx = q.x - c.position.x, wy = q.y - c.position.y, wz = q.z - c.position.z;
      const n = Math.hypot(wx, wy, wz) || 1, k = K.homing * dt;
      const cx = wx / n - d.x, cy = wy / n - d.y, cz = wz / n - d.z, m = Math.hypot(cx, cy, cz);
      if (m > 1e-5) {
        const g = Math.min(1, k / m);
        d.x += cx * g; d.y += cy * g; d.z += cz * g;
        const l = Math.hypot(d.x, d.y, d.z); d.x /= l; d.y /= l; d.z /= l;
        c.heading = Math.atan2(d.x, d.z); c.pitch = Math.asin(clamp(d.y, -1, 1));
      }
    }
    this._move(c, d, v, dt); this._gone += v * dt;
    c.strike = approach(c.strike, 1, 6, dt);
    if (this._span - this._gone > K.breakM + K.frontM + K.frontR) this._front(ctx, c, d, K.frontM, K.frontR, 1, K.frontStepM);
    const near = this._span - this._gone;
    c.gape = near > -40 ? approach(c.gape, near < 420 ? 1 : 0.45, near < 420 ? 5 : 2, dt) : approach(c.gape, 0, 9, dt);
    if (c.carving && c.corridor) c.corridor.carve(c.position.x, c.position.y, c.position.z, t);

    if (ctx.decoys) for (const b of ctx.decoys) {
      if (!b.dead && vdist(b, c.position) < K.jawsM * 1.7) { b.dead = true; emit(ctx, { kind: 'swallowed', creature: c, decoy: b }); }
    }
    const s = ctx.shipPos;
    if (s && !this._passed) {
      const rx = s.x - c.position.x, ry = s.y - c.position.y, rz = s.z - c.position.z;
      const along = rx * d.x + ry * d.y + rz * d.z;
      const lat = Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - along * along));
      if (along < 34 && along > -26 && lat < K.jawsM) {
        this._passed = this._hit = true;
        emit(ctx, { kind: 'hit', by: 'Listener', creature: c, lateral: lat, dir: { ...d }, speed: v });
      } else if (along <= 0) {
        this._passed = true; this._least = lat;
        const n = Math.max(lat, 1);
        emit(ctx, { kind: lat < K.shockM ? 'near' : 'miss', by: 'Listener', creature: c, lateral: lat, dir: { ...d }, scripted: this.scripted,
          push: { x: (rx - d.x * along) / n, y: (ry - d.y * along) / n, z: (rz - d.z * along) / n },
          quiet: !this.scripted && !!c.track && t - c.track.heard > 0.9 });
      }
    }
    if (this._gone > this._span + K.overrunM || this.age > 13) {
      if (!this._hit && !this.scripted) {
        const quiet = !c.track || t - c.track.heard > 2.0;
        c.attention = clamp01(c.attention - (quiet ? K.missQuiet : K.missLoud));
      }
      this._to('overrun');
    }
  }

  /** Heap the medium up ahead of it, once every `every` metres or so. */
  _front(ctx, c, f, ahead, radius, amount, every) {
    if (!ctx.billow) return;
    const x = c.position.x + f.x * ahead, y = c.position.y + f.y * ahead, z = c.position.z + f.z * ahead, w = this._wall;
    if (w.n && Math.hypot(x - w.x, y - w.y, z - w.z) < every) return;
    w.x = x; w.y = y; w.z = z; w.n++;
    // Lobes around the line of travel, turning by the golden angle, so it rolls
    // forward as a head of cloud and not as a ball.
    const h = Math.hypot(f.x, f.z) || 1, rx = f.z / h, rz = -f.x / h, ux = -f.y * rz, uy = f.z * rx - f.x * rz, uz = f.y * rx;
    for (let i = 0; i < 3; i++) {
      const a = (w.n * 3 + i) * 2.399963, k = 0.5 + 0.5 * Math.sin(a * 5.3), off = radius * (0.42 + 0.22 * k), s = Math.sin(a) * off, q = Math.cos(a) * off;
      this._lobe.x = x + rx * q + ux * s + f.x * radius * 0.25 * k;
      this._lobe.y = y + uy * s + f.y * radius * 0.25 * k;
      this._lobe.z = z + rz * q + uz * s + f.z * radius * 0.25 * k;
      ctx.billow(this._lobe, { radius: radius * (0.95 - 0.3 * k), amount });
    }
  }

  _move(c, f, v, dt) {
    c.speed = v;
    c.velocity.x = f.x * v; c.velocity.y = f.y * v; c.velocity.z = f.z * v;
    c.position.x += c.velocity.x * dt; c.position.y += c.velocity.y * dt; c.position.z += c.velocity.z * dt;
  }

  _end(ctx, c, rest) {
    this._to('idle');
    this.readyAt = ctx.t + rest;
    this.scripted = false; this._through = null;
    c.listening = false;
    c.emissionDb = 40;
    c.home = vec(c.position.x, c.position.y, c.position.z);
    if (c.restartSilence) c.restartSilence(ctx.t);
    emit(ctx, { kind: 'over', creature: c });
  }
}

// ---------------------------------------------------------------------------
// The Wake Hunter
// ---------------------------------------------------------------------------

/**
 * A ramming run at whatever is making the trail.
 *
 * They still never sense the ship. The run is aimed down the freshest stretch of
 * wake at the speed the wake says its maker was going, which means a straight
 * line is what gets you hit and stopping dead is what makes them overshoot.
 */
export const DART = {
  // Its freshest parcel is up to a sense radius behind the thing that shed it,
  // so the target is usually a couple of hundred metres past the scent.
  // And it needs a run at it: from any nearer there is no time to be warned.
  reachM: 420, leastM: 240, freshSec: 0.6,
  windupSec: 0.75, speedMps: 235, maxSec: 3.4,
  contactM: 24, turn: 0.55,
  // Scent lies behind what left it: the vortices roll up this far astern.
  sternM: 28,
  alignRad: 0.35, windupMaxSec: 2.2,
  restSec: [7, 12], peelSec: 2.6,
  // The hull turns it: its spine slides by this far to one side of the ship, and
  // it breaks away once it is this far ahead, having crossed the bow.
  rakeM: 9.5, rakeSec: 1.3, aheadM: 95,
};

export class Dart {
  constructor({ rng = null, cfg = {} } = {}) {
    this.cfg = { ...DART, ...cfg }; this.rng = rng;
    this.phase = 'idle'; this.age = 0; this.readyAt = 0; this.count = 0;
    this.dir = vec(0, 0, 1); this._aim = vec(); this._track = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0 };
    this._hit = false; this._v = 0; this._off = vec(); this._axis = vec(); this._ship = vec(); this._side = 1; this._drag = 0; this._ahead = 0;
  }
  get busy() { return this.phase !== 'idle'; }

  _read(c, t) {
    const e = c.estimate, k = this._track; if (!e || !e.forward) return false;
    const v = e.trailSpeedMps || 0;
    // An eddy has no direction and nobody made it. It will follow one for a
    // while; it will not throw itself at one.
    if (v < 15 || !(e.forwardConfidence > 0.35)) return false;
    k.x = e.x; k.y = e.y; k.z = e.z; k.vx = e.forward.x * v; k.vy = e.forward.y * v; k.vz = e.forward.z * v;
    k.x += e.forward.x * this.cfg.sternM; k.y += e.forward.y * this.cfg.sternM; k.z += e.forward.z * this.cfg.sternM;
    // The parcel is as old as it is; its maker has been flying ever since.
    k.t = (e.tSec ?? t) - (e.ageSec ?? 0);
    return true;
  }

  update(dt, ctx, c) {
    const K = this.cfg, t = ctx.t;
    this.age += dt;
    if (this.phase === 'idle') {
      c.strike = approach(c.strike || 0, 0, 3, dt);
      if (t < this.readyAt || rank(c.state) < rank(STATE.TRACKING)) return false;
      if (!c.estimate || t - (c.estimate.tSec ?? -99) > K.freshSec || !this._read(c, t)) return false;
      const p = predict(this._track, t + K.windupSec, this._aim);
      const run = vdist(p, c.position);
      if (run > K.reachM || run < K.leastM) return false;
      this.phase = 'windup'; this.age = 0; this._v = c.speed || 60; this._hit = false; this._ahead = 0;
      emit(ctx, { kind: 'windup', by: 'WakeHunter', creature: c });
    }
    if (this.phase === 'windup' || this.phase === 'dart') {
      // Learning stops at the launch, as it does for the big one.
      if (this.phase === 'windup' && t - (c.estimate?.tSec ?? -99) < 0.3) this._read(c, t);
      const lead = vdist(this._aim, c.position) / K.speedMps;
      const p = predict(this._track, t + lead, this._aim);
      face(c, p.x - c.position.x, p.y - c.position.y, p.z - c.position.z, this.phase === 'windup' ? 2.4 : K.turn, dt, this.dir);
      if (this.phase === 'windup') {
        c.strike = 0.5 * clamp01(this.age / K.windupSec);
        this._v = approach(this._v, 110, 3, dt);
        const off = Math.abs(shortestAngle(c.heading, Math.atan2(p.x - c.position.x, p.z - c.position.z)));
        if (off > K.alignRad) { if (this.age > K.windupMaxSec) { this.phase = 'peel'; this.age = 0; } }
        else if (this.age > K.windupSec) { this.phase = 'dart'; this.age = 0; this.count++; emit(ctx, { kind: 'dart', by: 'WakeHunter', creature: c }); }
      } else {
        c.strike = approach(c.strike, 1, 8, dt);
        this._v = approach(this._v, K.speedMps, 3.5, dt);
        const s = ctx.shipPos;
        if (s && vdist(s, c.position) < K.contactM) {
          this._hit = true;
          emit(ctx, { kind: 'hit', by: 'WakeHunter', creature: c, lateral: 0, dir: { ...this.dir }, speed: this._v });
        }
        if (this._hit || this.age > K.maxSec) { this.phase = 'peel'; this.age = 0; }
      }
    } else if (this.phase === 'peel') {
      if (this._hit && ctx.shipPos && this.age <= K.rakeSec && this._ahead < K.aheadM) this._rake(ctx.shipPos, c, dt);
      else {
        const up = c.packIndex & 1 ? 0.5 : -0.35;
        const side = azimuthDir(c.heading + Math.PI / 2 * (c.packIndex & 2 ? 1 : -1));
        face(c, this.dir.x + side.x * 0.7, up, this.dir.z + side.z * 0.7, 1.1, dt, this.dir);
        this._v = approach(this._v, 90, 1.5, dt);
        c.strike = approach(c.strike, 0, 3, dt);
      }
      if (this.age > K.peelSec) {
        this.phase = 'idle'; this.age = 0;
        this.readyAt = t + (this.rng ? this.rng.range(...K.restSec) : (K.restSec[0] + K.restSec[1]) / 2);
      }
    }
    c.speed = this._v;
    c.velocity.x = this.dir.x * this._v; c.velocity.y = this.dir.y * this._v; c.velocity.z = this.dir.z * this._v;
    c.position.x += c.velocity.x * dt; c.position.y += c.velocity.y * dt; c.position.z += c.velocity.z * dt;
    return true;
  }

  /**
   * Two solid things do not pass through one another. This is contact, not
   * sense: it happens to the animal, after it has struck, and nothing it decides
   * depends on it. Without it the ram carried on through the hull and the pilot
   * was given a second of the plain inside of a jaw.
   */
  _rake(ship, c, dt) {
    const K = this.cfg, d = this.dir, o = this._off, a = this._axis, l = this._ship, first = this.age <= dt * 1.5;
    if (first) vcopy(a, d);
    else {
      // The way the hull is going. That is what it is sliding along.
      const vx = (ship.x - l.x) / dt, vy = (ship.y - l.y) / dt, vz = (ship.z - l.z) / dt;
      this._drag = Math.hypot(vx, vy, vz);
      if (this._drag > 12) { a.x = vx / this._drag; a.y = vy / this._drag; a.z = vz / this._drag; }
    }
    vcopy(l, ship);
    let x = c.position.x - ship.x, y = c.position.y - ship.y, z = c.position.z - ship.z;
    const along = x * a.x + y * a.y + z * a.z; x -= a.x * along; y -= a.y * along; z -= a.z * along;
    // Down whichever side it was already on. Level with it, not over the roof.
    const h = Math.hypot(a.x, a.z) || 1, sx = -a.z / h, sz = a.x / h;
    if (first) { const s = x * sx + z * sz; this._side = Math.abs(s) > 0.3 ? Math.sign(s) : c.packIndex & 2 ? 1 : -1; }
    o.x = sx * this._side; o.y = 0; o.z = sz * this._side;
    if (along < 30) {
      const out = Math.max(K.rakeM, x * o.x + z * o.z), k = 1 - Math.exp(-22 * dt);
      c.position.x += (o.x * out - x) * k; c.position.y += (o.y * out - y) * k; c.position.z += (o.z * out - z) * k;
    }
    // Clear of the nose, it turns across it.
    const w = 0.60 * smoothstep(8, 45, along);
    face(c, a.x - o.x * w, a.y + 0.10 * w, a.z - o.z * w, 3.2, dt, d);
    this._v = approach(this._v, (this._drag || 80) + 105, 6, dt);
    c.strike = approach(c.strike, 0.85, 3, dt);
    this._ahead = along;
  }
}

// ---------------------------------------------------------------------------
// The Lantern
// ---------------------------------------------------------------------------

/**
 * What the lights were for.
 *
 * Contact, not detection: the ring is live, and something that has flown in
 * among the lights is touching it whether or not the animal ever noticed. They
 * go out first. That is §10.2's one rule, brightness is safety and darkness is
 * commitment, delivered in under three seconds with the player inside it.
 */
export const DISCHARGE = { insideM: 90, dwellSec: 1.1, darkSec: 2.8, flashSec: 0.75, reachM: 460, restSec: 26, flashLumens: 900000 };

export class Discharge {
  constructor({ cfg = {} } = {}) {
    this.cfg = { ...DISCHARGE, ...cfg };
    this.phase = 'idle'; this.age = 0; this.readyAt = 0; this.count = 0;
  }
  get busy() { return this.phase === 'dark' || this.phase === 'flash'; }

  update(dt, ctx, c) {
    const K = this.cfg, t = ctx.t, s = ctx.shipPos;
    const d = s ? vdist(s, c.position) : Infinity;
    this.age += dt;
    c.flash = 0;
    if (this.phase === 'idle') {
      if (t < this.readyAt || d > c.ringRadius + K.insideM) { this.age = 0; return; }
      if (this.age < K.dwellSec) return;
      this.phase = 'dark'; this.age = 0;
      emit(ctx, { kind: 'dark', by: 'Lantern', creature: c, seconds: K.darkSec });
    } else if (this.phase === 'dark') {
      if (this.age < K.darkSec) return;
      this.phase = 'flash'; this.age = 0; this.count++;
      const live = d < K.reachM;
      emit(ctx, { kind: live ? 'hit' : 'miss', by: 'Lantern', creature: c, lateral: d, speed: 0,
        dir: s ? { x: (s.x - c.position.x) / d, y: (s.y - c.position.y) / d, z: (s.z - c.position.z) / d } : { x: 0, y: 1, z: 0 } });
      c.attention = Math.max(c.attention, 0.8);
    }
    if (this.phase === 'flash') {
      const u = this.age / K.flashSec;
      // Three strokes, like lightning, because it is.
      c.flash = clamp01(Math.max(Math.exp(-u * 9), Math.exp(-Math.abs(u - 0.28) * 14) * 0.9, Math.exp(-Math.abs(u - 0.55) * 11) * 0.6));
      if (u >= 1) { this.phase = 'idle'; this.age = 0; this.readyAt = t + K.restSec; c.flash = 0; }
    }
  }
}
