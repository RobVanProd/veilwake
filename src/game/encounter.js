// What an attack does to the ship and to the person in it.
//
//   const encounter = new Encounter({ ship, shipCam, clouds, creatures, controls, systems, sfx });
//   encounter.dropBuoy();
//   encounter.update(dt, simTime, creatureCtx.events);
//
// The creatures decide to strike and say so (creatures/strike.js); this is
// everything downstream of that. It owns the hull, the sound buoys, the pilot's
// nerve, and the one ending that is not a caption. It reads the simulation and
// writes to four places: the flight model, as a shove; the camera, as a kick;
// the frame pipeline, as cracks and dread; and `cockpit.state`, which the
// interior lights itself from.
//
// Kept out of the director on purpose. The director says when something should
// happen, this says what it costs, and a test can drive either without the other.

import * as THREE from 'three';
import { STATE, STATE_ORDER } from './creatures/index.js';
import { clamp, clamp01, approach, lerp, smoothstep } from '../core/math.js';

const rank = (s) => STATE_ORDER.indexOf(s);

export const HULL = {
  // Three Listener strikes. The first teaches, the second is a mistake, and the
  // third was a decision.
  damage: { Listener: 0.40, WakeHunter: 0.09, Lantern: 0.14 },
  // The shoves are velocity changes in m/s and body rates in rad/s.
  shove: { Listener: 95, WakeHunter: 26, Lantern: 14 },
  spin: { Listener: 2.2, WakeHunter: 1.1, Lantern: 0.4 },
  kick: { Listener: 9, WakeHunter: 4, Lantern: 5 },
  /** Seconds of dead engines, instruments and lamps. */
  blackoutSec: { Listener: 2.2, WakeHunter: 0, Lantern: 5.0 },
  takenSec: 4.4,
};

/**
 * A sound buoy. Pillar 2 says no countermeasure is free, and this one's price is
 * that it is the loudest thing in the sky: anything that was not interested in
 * this part of the cloud is now. Three of them, and they do not come back.
 */
export const BUOY = { charges: 3, acousticDb: 66, lifeSec: 16, armSec: 0.6, sink: -3.5 };

const V = new THREE.Vector3(), W = new THREE.Vector3(), Q = new THREE.Quaternion();

export class Encounter {
  constructor({ ship, shipCam = null, clouds = null, creatures = null, controls = null, systems = null, sfx = null }) {
    Object.assign(this, { ship, shipCam, clouds, creatures, controls, systems, sfx });
    this.decoys = [];
    this.lines = [];
    this.onSay = null;
    this._seen = new Set();
    this._was = new THREE.Vector3();
    this.reset();
  }

  /** A whole ship again. Used at the start of a run and at a checkpoint. */
  reset() {
    this.hull = 1; this.buoys = BUOY.charges; this.decoys.length = 0;
    this.outage = 0; this.power = 1; this.alarm = 0;
    this.dread = 0; this.shock = 0; this.kick = 0; this.bpm = 58; this._phase = 0; this.heart = 0;
    this.taken = null; this.dead = false; this.done = false;
    this.tell = null; this.hits = { Listener: 0, WakeHunter: 0, Lantern: 0 }; this.nears = 0; this.fooled = 0;
    this.contact = { bearing: 0, elevation: 0, strength: 0 };
    this.damage = [];
    this._cracks = 0;
    if (this.clouds && this.clouds.pipeline) {
      const p = this.clouds.pipeline;
      for (const c of p.cracks) c.set(0, 0, 0, 0);
      p.nerve.dread = p.nerve.shock = p.nerve.heart = p.nerve.blackout = 0;
    }
    if (this.sfx) this.sfx.play('release');
    this._publish();
    return this;
  }

  _say(id, text) {
    if (id && this._seen.has(id)) return;
    if (id) this._seen.add(id);
    if (this.onSay) this.onSay(text);
  }

  /** Where something is, in the ship's own frame. */
  _where(p, out = {}) {
    V.set(p.x, p.y, p.z).sub(this.ship.position);
    const d = V.length() || 1;
    V.applyQuaternion(Q.copy(this.ship.orientation).invert());
    out.distance = d; out.bearing = Math.atan2(V.x, -V.z); out.elevation = Math.asin(clamp(V.y / d, -1, 1));
    out.pan = clamp(V.x / d, -1, 1);
    return out;
  }

  dropBuoy() {
    if (this.buoys <= 0 || this.dead) return false;
    this.buoys--;
    const p = this.ship.position, f = this.ship.forward, v = this.ship.velocity;
    this.decoys.push({ id: `buoy/${BUOY.charges - this.buoys}`, x: p.x - f.x * 12, y: p.y - f.y * 12 - 3, z: p.z - f.z * 12,
      vx: v.x * 0.35, vy: v.y * 0.35, vz: v.z * 0.35, age: 0, acousticDb: 0, dead: false });
    if (this.sfx) this.sfx.play('buoy');
    this._say(null, this.buoys ? `BUOY AWAY — ${this.buoys} LEFT` : 'BUOY AWAY — LAST ONE');
    return true;
  }

  // --- events ---------------------------------------------------------------

  _event(ev, t) {
    const w = ev.creature ? this._where(ev.creature.position) : { distance: 1e4, pan: 0 };
    const near = clamp01(1.25 - w.distance / 1800);
    const sfx = this.sfx, scripted = !!ev.scripted;
    switch (ev.kind) {
      case 'dive':
        this.tell = 'dive';
        if (sfx) sfx.play('dive', { pan: w.pan, near });
        this._say('dive', 'it has gone under');
        break;
      case 'hush':
        this.tell = 'hush';
        if (sfx) sfx.play('hush');
        if (!scripted) this._say('hush', 'it has gone quiet. so should you');
        break;
      case 'swell':
        this.tell = 'swell';
        if (sfx) sfx.play('swell', { pan: w.pan, seconds: ev.seconds, near });
        this.contact.lock = 1;
        break;
      case 'lunge':
        this.tell = 'lunge';
        if (sfx) sfx.play('lunge', { pan: w.pan, near });
        break;
      case 'near': {
        const k = clamp01(1 - ev.lateral / 260);
        this.nears++;
        this.shock = Math.max(this.shock, 0.35 + 0.45 * k); this.kick = Math.max(this.kick, 2 + 6 * k);
        this.ship.velocity.addScaledVector(V.set(ev.push.x, ev.push.y, ev.push.z), 52 * k);
        V.set(ev.push.x, ev.push.y, ev.push.z);
        this.ship.angularVelocity.z += 1.6 * k * Math.sign(V.dot(this.ship.right) || 1) * -1;
        if (sfx) sfx.play('near', { pan: w.pan, near: 0.4 + 0.6 * k });
        if (!scripted) this._say(ev.quiet ? 'near/quiet' : 'near', ev.quiet ? 'it went where you were going' : 'it can hear you turn');
        break;
      }
      case 'miss':
        if (ev.by === 'Listener' && ev.quiet) this._say('near/quiet', 'it went where you were going');
        break;
      case 'hit': this._hit(ev, t, w); break;
      case 'over': this.tell = null; this.contact.lock = 0; break;
      case 'swallowed':
        this.fooled++;
        if (sfx) sfx.play('swallowed', { pan: w.pan, near });
        this._say('fooled', 'it took the buoy');
        break;
      case 'windup':
        if (sfx) sfx.play('screech', { pan: w.pan, near: clamp01(1 - w.distance / 600) });
        this._say('windup', 'BEHIND YOU');
        break;
      case 'dark':
        if (sfx) sfx.play('dark');
        this._say('dark', 'the lights have gone out');
        break;
    }
  }

  _hit(ev, t, w) {
    if (this.dead) return;
    const by = ev.by, s = this.ship, sfx = this.sfx;
    this.hits[by] = (this.hits[by] || 0) + 1;
    this.hull = Math.max(0, this.hull - (HULL.damage[by] || 0.1));
    this.shock = 1; this.kick = Math.max(this.kick, HULL.kick[by]);
    this.outage = Math.max(this.outage, HULL.blackoutSec[by]);
    this.damage.push({ by, bearing: w.bearing, t });

    // Where it struck, in the ship's frame, so the tumble goes the right way.
    const d = V.set(ev.dir.x, ev.dir.y, ev.dir.z), k = HULL.spin[by];
    s.velocity.addScaledVector(d, HULL.shove[by]);
    const r = d.dot(s.right), u = d.dot(s.up);
    s.angularVelocity.x += u * k; s.angularVelocity.y -= r * k * 0.6; s.angularVelocity.z -= r * k * 1.4;

    if (by !== 'Lantern') this._crack(w, by === 'Listener' ? 0.95 : 0.42);
    if (sfx) {
      sfx.play(by === 'Lantern' ? 'discharge' : by === 'WakeHunter' ? 'ram' : 'hit', { pan: w.pan });
      if (by === 'Listener') sfx.play('powerdown');
    }
    if (this.hull <= 1e-3) { this._take(ev, t); return; }
    if (by === 'Lantern') this._say(null, 'REACTOR TRIPPED — RESTARTING');
    else if (this.hull < 0.35) this._say(null, 'HULL FAILING');
    else if (by === 'Listener') this._say(null, 'HULL BREACH');
    else this._say('ram', 'HULL STRUCK');
  }

  /** A fracture where the blow landed, on the part of the glass nearest to it. */
  _crack(w, size) {
    const cr = this.clouds && this.clouds.pipeline ? this.clouds.pipeline.cracks : null;
    if (!cr) return;
    const i = this._cracks++ % cr.length, j = this._cracks * 0.61803;
    // The canopy spans roughly 0.9 by 0.5 either side of the middle.
    const x = clamp(Math.sin(w.bearing) * 0.75 + ((j * 3) % 1 - 0.5) * 0.5, -0.85, 0.85);
    const y = clamp(Math.sin(w.elevation) * 0.5 + ((j * 7) % 1 - 0.35) * 0.45, -0.15, 0.5);
    cr[i].set(x, y, size, 1 + (j * 91) % 37);
  }

  _take(ev, t) {
    this.dead = true;
    this.taken = { by: ev.by, creature: ev.creature, t0: t, dir: new THREE.Vector3(ev.dir.x, ev.dir.y, ev.dir.z) };
    if (this.sfx) this.sfx.play('taken');
  }

  // --- the frame ------------------------------------------------------------

  update(dt, t, events) {
    if (events) { for (const ev of events) this._event(ev, t); events.length = 0; }
    this._decoys(dt);

    this.outage = Math.max(0, this.outage - dt);
    const dying = this.taken ? clamp01((t - this.taken.t0) / HULL.takenSec) : 0;
    const want = this.dead ? 0 : this.outage > 0 ? 0.06 : lerp(0.72, 1, this.hull);
    this.power = approach(this.power, want, want < this.power ? 14 : 1.6, dt);
    this.shock = approach(this.shock, 0, 1.5, dt);
    this.kick = approach(this.kick, 0, 2.6, dt);
    this._feel(dt);

    if (this.taken) this._swallow(dt, t, dying);
    if (this.shipCam) this.shipCam.kick = this.kick;
    this.ship.integrity01 = this.hull;
    this.ship.stress01 = clamp01(this.shock * 0.9 + this.dread * 0.35 + (1 - this.hull) * 0.3);
    this.alarm = this.dead || this.outage > 0.3 ? 0 : this.hull < 0.35 ? 1 : this.contact.lock && this.contact.strength > 0.3 ? 0.6 : 0;
    this._publish(dying);

    if (this.sfx) {
      const b = this.decoys.find((x) => !x.dead);
      const bw = b ? this._where(b) : null;
      this.sfx.frame(dt, { heart: this.dead ? 0 : this.dread, bpm: this.bpm, hull: this.hull, power: this.power, alarm: this.alarm,
        buoy: bw ? clamp01(1 - bw.distance / 1500) : 0, buoyPan: bw ? bw.pan : 0 });
    }
    return this;
  }

  _decoys(dt) {
    for (const b of this.decoys) {
      b.age += dt;
      const k = Math.exp(-0.9 * dt);
      b.vx *= k; b.vy = b.vy * k + BUOY.sink * (1 - k); b.vz *= k;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      b.acousticDb = b.age > BUOY.armSec ? BUOY.acousticDb : 0;
      if (b.age > BUOY.lifeSec) b.dead = true;
    }
    for (let i = this.decoys.length - 1; i >= 0; i--) if (this.decoys[i].dead) this.decoys.splice(i, 1);
  }

  /**
   * How frightened the pilot is, and which way.
   *
   * Dread is what is known plus what is coming: attention scaled by how close
   * the thing is, and then the strike's own phase on top, because the three
   * seconds after it stops making a sound should be the worst in the game
   * whether or not the player knows why yet.
   */
  _feel(dt) {
    let dread = 0, best = 0, on = null;
    const list = this.creatures ? this.creatures.creatures : [];
    for (const c of list) {
      if (c.dormant || c.archetype === 'Choir') continue;
      const w = this._where(c.position, this._w || (this._w = {}));
      const reach = c.archetype === 'WakeHunter' ? 900 : 2600;
      const close = smoothstep(reach, reach * 0.12, w.distance);
      let k = close * (0.18 + 0.62 * c.attention);
      const ph = c.lungePhase;
      if (ph === 'hush') k = Math.max(k, 0.78); else if (ph === 'swell') k = Math.max(k, 0.92); else if (ph === 'lunge') k = 1;
      if (c.archetype === 'Lantern' && c.strikes && c.strikes.phase === 'dark') k = Math.max(k, 0.85);
      dread = Math.max(dread, k);
      // The instrument hears noise. In the hush there is none, so the needle
      // drops, and that is the tell for anyone who has learned to watch it.
      const loud = ph === 'hush' || ph === 'dive' ? 0 : k * (0.5 + 0.5 * (c.strike || 0));
      if (loud > best) { best = loud; on = { bearing: w.bearing, elevation: w.elevation }; }
    }
    dread = Math.max(dread, (1 - this.hull) * 0.35);
    this.dread = approach(this.dread, dread, dread > this.dread ? 1.4 : 0.22, dt);
    this.bpm = approach(this.bpm, 56 + 92 * this.dread, 0.7, dt);
    this._phase = (this._phase + dt * this.bpm / 60) % 1;
    const beat = (x) => Math.exp(-Math.pow((this._phase - x) * 14, 2));
    this.heart = (beat(0.08) + 0.6 * beat(0.27)) * smoothstep(0.25, 0.9, this.dread);
    const c = this.contact;
    c.strength = approach(c.strength, best, best > c.strength ? 5 : 1.6, dt);
    if (on) { c.bearing = on.bearing; c.elevation = on.elevation; }
  }

  /**
   * The end, seen from inside it.
   *
   * The jaws are at the creature's own position, so the ship is simply carried:
   * pinned a little behind the lip and drawn down the throat while the light
   * goes. Nothing is cut away from. Something small, or the ship giving out by
   * itself, only gets the dark.
   */
  _swallow(dt, t, u) {
    const k = this.taken, s = this.ship, c = k.creature;
    this.dread = 1; this.shock = Math.max(this.shock, 0.5 * (1 - u)); this.kick = Math.max(this.kick, 3.5 * (1 - u));
    if (k.by === 'Listener' && c) {
      const f = W.set(Math.sin(c.heading) * Math.cos(c.pitch || 0), Math.sin(c.pitch || 0), Math.cos(c.heading) * Math.cos(c.pitch || 0));
      c.gape = lerp(1, 0.15, smoothstep(0.15, 0.7, u));
      const depth = lerp(4, 46, u * u);
      V.set(c.position.x, c.position.y, c.position.z).addScaledVector(f, -depth);
      const was = this._was.copy(s.position);
      s.position.lerp(V, 1 - Math.exp(-9 * dt));
      if (this.shipCam) this.shipCam.carry(was.subVectors(s.position, was));
      s.velocity.set(c.velocity.x, c.velocity.y, c.velocity.z);
      s.angularVelocity.multiplyScalar(Math.exp(-1.2 * dt));
      // Turned to face the way out, which is closing.
      Q.setFromUnitVectors(V.set(0, 0, -1), f);
      // At a rate a head can follow, or the view is still catching up when it shuts.
      s.orientation.rotateTowards(Q, 1.9 * dt);
    }
    if (u >= 1) this.done = true;
  }

  _publish(dying = 0) {
    this.cockpit = this.cockpit || { hull: 1, power: 1, alarm: 0, flicker: 0, contact: this.contact, damage: this.damage, buoys: BUOY.charges };
    const k = this.cockpit;
    k.hull = this.hull; k.power = this.power; k.alarm = this.alarm; k.contact = this.contact; k.damage = this.damage; k.buoys = this.buoys;
    k.flicker = clamp01(this.shock * 0.8 + (this.power < 0.6 ? 0.6 : 0) + (this.hull < 0.35 ? 0.35 : 0));
    if (this.clouds && this.clouds.pipeline) {
      const n = this.clouds.pipeline.nerve;
      n.dread = this.dread; n.shock = this.shock; n.heart = this.heart;
      n.blackout = dying > 0 ? smoothstep(0.35, 0.92, dying) : 0;
    }
  }

  /** Whether the player's switches do anything right now. */
  get helm() { return !this.dead && this.outage <= 0; }

  snapshot() {
    return { hull: +this.hull.toFixed(2), buoys: this.buoys, tell: this.tell, dread: +this.dread.toFixed(2),
      hits: { ...this.hits }, nears: this.nears, fooled: this.fooled, dead: this.dead };
  }
}

/** What a lock on the ship would look like to a policy or a test. */
export const hunted = (creatures) => creatures.creatures.some((c) => !c.dormant && rank(c.state) >= rank(STATE.TRACKING));
