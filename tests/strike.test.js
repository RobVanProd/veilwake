// The attacks, flown against.
//
//   const T = await import('/tests/strike.test.js'); (await T.run()).results
//
// Fairness is a claim about distributions, so this measures distributions. Each
// row is one policy flown through many attacks by the real flight model, making
// the noise the real signature system says it makes, against a real Listener
// that has to hear it. What is asserted is the shape the design depends on:
//
//   flying straight and loud gets you hit; every counter the game teaches gets
//   you out; and nobody is ever hit by something that gave no warning.
//
// The air is flat. Cloud changes what is audible and the slice test covers that;
// here it would only add a reason for a number to move.

import { Listener, WakeHunter, Lantern, WakeHunterPack, STATE } from '../src/game/creatures/index.js';
import { createFlatMedium, createSignatureView } from '../src/game/creatures/creature.js';
import { BREACH, DISCHARGE } from '../src/game/creatures/strike.js';
import { Signature, ShipSystems } from '../src/game/signature.js';
import { Flight } from '../src/game/flight.js';
import { Rng, seedFrom } from '../src/core/rng.js';

const DT = 1 / 120;

/** What main.js hands the creatures: the signature, and where the ship was. */
function heardFrom(signature, ship) {
  const track = [];
  const view = createSignatureView(signature, { positions: { at: (age) => track[track.length - 1 - Math.round(age / DT)] || null } });
  return { view, note: () => track.push({ x: ship.position.x, y: ship.position.y, z: ship.position.z }) };
}
const f = (x, n = 0) => (Number.isFinite(x) ? x.toFixed(n) : String(x));

/**
 * One attack. The Listener starts certain, because how it gets there is the
 * creature suite's business, and fully simulated, because at the
 * reduced level it does not sense at all and every row below passes untouched.
 * @param {(s: {tell, sinceTell, t, ship, drop}) => {throttle?, yaw?, pitch?, boost?}} policy
 */
export function attack(policy, seed, { range = 900, speed = 118, seconds = 45, strikes = 1, log = null, probe = null } = {}) {
  const rng = new Rng(seedFrom(`strike/${seed}`));
  const ship = new Flight(); ship.step(DT);
  ship.velocity.set(0, 0, -speed); ship.throttleSmoothed = 0.7;
  const signature = new Signature(), systems = new ShipSystems(), past = heardFrom(signature, ship);
  const a = rng.range(-Math.PI, Math.PI);
  const c = new Listener({ position: { x: Math.sin(a) * range, y: rng.range(-150, 150), z: Math.cos(a) * range }, rng: rng.fork(1), strikes: true });
  c.attention = 1; c.state = STATE.COMMITTED; c.simLevel = 'full';
  const ctx = { t: 0, tick: 0, shipPos: ship.position, medium: createFlatMedium(), signature: past.view, rng, events: [], decoys: [] };
  const out = { hits: 0, near: 0, miss: 0, lunges: 0, lateral: null, warn: null, quiet: false, swallowed: 0, attention: 1 };
  let tell = null, since = 0, swellAt = null, side = 0;
  const drop = () => { const p = ship.position; ctx.decoys.push({ id: `b${ctx.decoys.length}`, x: p.x, y: p.y, z: p.z, acousticDb: 66, dead: false }); };
  for (let i = 0; i < seconds / DT; i++) {
    const t = ctx.t = i * DT; ctx.tick = i;
    const u = policy({ tell, side, sinceTell: t - since, t, ship, drop, decoys: ctx.decoys }) || {};
    ship.input.throttle = u.throttle ?? 0.7; ship.input.yaw = u.yaw || 0; ship.input.pitch = u.pitch || 0; ship.input.boost = !!u.boost;
    ship.step(DT); signature.update(DT, ship, systems, t); past.note();
    c.attention = Math.max(c.attention, 0.95); c.update(DT, i, ctx);
    for (const e of ctx.events) {
      if (log) log.push(`${f(t, 1)} ${e.kind} ${f(Math.hypot(c.position.x - ship.position.x, c.position.y - ship.position.y, c.position.z - ship.position.z))}m ship ${f(ship.speed)} heard ${c.track ? f(t - c.track.heard, 1) : '-'} tv ${c.track ? f(Math.hypot(c.track.vx, c.track.vy, c.track.vz)) : '-'} aim ${f(Math.hypot(c.strikes.aim.x - c.position.x, c.strikes.aim.y - c.position.y, c.strikes.aim.z - c.position.z))}${probe ? probe(e, c, ship) : ''}`);
      if (['dive', 'hush', 'swell', 'lunge', 'over'].includes(e.kind)) { tell = e.kind === 'over' ? null : e.kind; since = t; }
      if (e.kind === 'swell') { const r = ship.right; side = Math.sign((c.position.x - ship.position.x) * r.x + (c.position.z - ship.position.z) * r.z); swellAt = t; out.quiet = e.quiet; }
      if (e.kind === 'lunge') out.lunges++;
      if (e.kind === 'swallowed') out.swallowed++;
      if (e.kind === 'hit' || e.kind === 'near' || e.kind === 'miss') { out[e.kind === 'hit' ? 'hits' : e.kind]++; out.lateral = e.lateral; out.warn = t - swellAt; }
    }
    const done = ctx.events.some((e) => e.kind === 'over') && out.lunges >= strikes;
    ctx.events.length = 0;
    if (done) break;
  }
  return out;
}

export const COUNTERS = {
  'straight at cruise': () => ({ throttle: 0.7 }),
  'straight on boost': () => ({ throttle: 1, boost: true }),
  'cut in the hush': (s) => ({ throttle: s.tell && s.tell !== 'dive' ? 0 : 0.7 }),
  // Positive yaw is left. Written expecting that turning away from it was the
  // right answer, and measured not to be: it comes from one side of the bow,
  // through a point ahead of a ship that has stopped short, and so goes past on
  // the *other* side, which is where away is. Over 240 attacks each: turning away
  // 27 % hit, breaking toward it 12 %, and touching nothing at all 0.8 %.
  'cut, then break toward it': (s) => (s.tell && s.tell !== 'dive' ? { throttle: 0, yaw: s.tell === 'hush' ? 0 : -s.side } : { throttle: 0.7 }),
  'cut, then turn away': (s) => (s.tell && s.tell !== 'dive' ? { throttle: 0, yaw: s.tell === 'hush' ? 0 : s.side } : { throttle: 0.7 }),
  'cut and turn blind': (s) => (s.tell && s.tell !== 'dive' ? { throttle: 0, yaw: 1 } : { throttle: 0.7 }),
  'turn hard on the swell': (s) => (s.tell === 'swell' || s.tell === 'lunge' ? { throttle: 1, yaw: 1 } : { throttle: 0.7 }),
  'turn hard on the lunge': (s) => (s.tell === 'lunge' ? { throttle: 1, yaw: 1 } : { throttle: 0.7 }),
  'climb hard on the swell': (s) => (s.tell === 'swell' || s.tell === 'lunge' ? { throttle: 1, pitch: 1 } : { throttle: 0.7 }),
  'buoy in the dive, then quiet': (s) => {
    if ((s.tell === 'dive' || s.tell === 'hush') && !s.decoys.length) s.drop();
    return s.tell ? { throttle: 0, yaw: 0.6 } : { throttle: 0.7 };
  },
};

/** Fly every counter through `n` attacks. */
export function table(n = 40) {
  const rows = {};
  for (const [name, p] of Object.entries(COUNTERS)) {
    const r = { n: 0, hit: 0, near: 0, miss: 0, none: 0, lat: [], warn: Infinity, swallowed: 0 };
    for (let i = 0; i < n; i++) {
      const o = attack(p, i); r.n++;
      if (!o.lunges) { r.none++; continue; }
      r.hit += o.hits ? 1 : 0; r.near += o.near ? 1 : 0; r.miss += o.miss ? 1 : 0; r.swallowed += o.swallowed;
      if (o.lateral !== null) r.lat.push(o.lateral);
      if (o.warn !== null) r.warn = Math.min(r.warn, o.warn);
    }
    r.lat.sort((a, b) => a - b); r.median = r.lat[r.lat.length >> 1];
    rows[name] = r;
  }
  return rows;
}

const say = (r) => `${r.hit}/${r.n} hit, ${r.near} near, ${r.miss} clear, ${r.none} no lunge, median ${f(r.median)} m, warning ≥ ${f(r.warn, 1)} s, buoys taken ${r.swallowed}`;

export function run() {
  const results = [], add = (name, ok, want, got) => results.push({ name, ok: !!ok, want, got });
  const T = table(24), rate = (k) => T[k].hit / T[k].n;

  add('flying straight and loud gets you hit', rate('straight at cruise') >= 0.8, '≥ 80 %', say(T['straight at cruise']));
  add('a sprint in a straight line is not an escape', rate('straight on boost') >= 0.7, '≥ 70 %', say(T['straight on boost']));
  // Counted, because a counter that is never attacked passes everything below.
  for (const k of ['cut, then turn away', 'cut and turn blind', 'turn hard on the lunge']) add(`[measured] ${k}`, true, 'reported, not judged', say(T[k]));
  add('every row was actually attacked', Object.values(T).every((r) => r.none <= r.n * 0.25), 'a lunge in ≥ 75 % of runs', Object.entries(T).map(([k, r]) => `${k} ${r.n - r.none}/${r.n}`).join(', '));
  for (const k of ['cut in the hush', 'cut, then break toward it', 'turn hard on the swell', 'climb hard on the swell', 'buoy in the dive, then quiet']) {
    add(`${k}: gets you out`, rate(k) <= 0.15, '≤ 15 % hit', say(T[k]));
  }
  add('waiting for the lunge itself is a gamble', rate('turn hard on the lunge') > rate('turn hard on the swell') || rate('turn hard on the lunge') <= 0.5,
    'worse than turning on the swell, or survivable half the time', say(T['turn hard on the lunge']));
  add('a miss still goes past the glass', T['cut in the hush'].near >= T['cut in the hush'].n * 0.4,
    '≥ 40 % inside the shock radius', say(T['cut in the hush']));
  add('nothing lands without warning', Object.values(T).every((r) => r.warn >= BREACH.swellSec + 0.8), `≥ ${BREACH.swellSec + 0.8} s from swell to contact`,
    Object.entries(T).map(([k, r]) => `${k} ${f(r.warn, 1)}`).join(', '));

  // The rule everything rests on: the aim comes from hearing. A ship that has
  // never made a sound cannot be aimed at however certain the animal is.
  const mute = attack(() => ({ throttle: 0 }), 5, { seconds: 30 });
  const deaf = new Listener({ position: { x: 0, y: 0, z: 400 }, rng: new Rng(9), strikes: true });
  deaf.attention = 1; deaf.state = STATE.COMMITTED; deaf.simLevel = 'full';
  const cx = { t: 0, tick: 0, shipPos: { x: 0, y: 0, z: 0 }, medium: createFlatMedium(), signature: null, events: [], decoys: [] };
  for (let i = 0; i < 120 * 20; i++) { cx.t = i * DT; cx.tick = i; deaf.attention = 1; deaf.update(DT, i, cx); }
  add('it cannot aim at what it has not heard', deaf.strikes.count === 0, '0 lunges at a ship with no signature 400 m away',
    `${deaf.strikes.count}; drifting from cruise with engines cut: ${mute.lunges} lunges, ${mute.hits} hits`);

  // Same seed, same attack.
  const a = attack(COUNTERS['turn hard on the swell'], 3), b = attack(COUNTERS['turn hard on the swell'], 3);
  add('an attack replays exactly', a.lateral === b.lateral && a.warn === b.warn, 'identical', `${f(a.lateral, 6)} and ${f(b.lateral, 6)}`);

  // Boost is what a frightened player presses. It runs off a reserve that used to
  // refill only with the engines cut, so a minute of ordinary flying left it dead.
  const left = (throttle, seconds, from = 1) => { const s = new Flight(); s.energy *= from; s.input.throttle = throttle; for (let i = 0; i < seconds * 120; i++) s.step(DT); return s.telemetry().energyFrac; };
  const cruise = left(0.7, 180), flat = left(1, 60), quiet = left(0.22, 20, 0.1), cut = left(0, 20, 0.1);
  add('three minutes of cruise leave a boost in hand', cruise > 0.8, '> 80 % of the reserve', `${f(cruise * 100)} %`);
  add('flat out spends it', flat < 0.06, 'nothing left after a minute', `${f(flat * 100)} %`);
  add('and going quiet earns it back, faster the quieter', quiet > 0.4 && cut > quiet, '20 s from a tenth full', `${f(quiet * 100)} % at quiet running, ${f(cut * 100)} % cut`);

  hunters(add); lantern(add);
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}

function hunters(add) {
  const fly = (policy, seed) => {
    const rng = new Rng(seedFrom(`dart/${seed}`)), ship = new Flight(); ship.step(DT); ship.velocity.set(0, 0, -118); ship.throttleSmoothed = 0.7;
    const signature = new Signature(), systems = new ShipSystems(), medium = createFlatMedium();
    const ctx = { t: 0, tick: 0, shipPos: ship.position, medium, signature: null, trails: signature, rng, events: [], decoys: [] };
    // It has to have something to follow: eight seconds of trail first, and then
    // the animal on it, a couple of hundred metres behind.
    for (let i = 0; i < 120 * 8; i++) { ship.input.throttle = 0.6; ship.step(DT); signature.update(DT, ship, systems, i * DT); }
    const p0 = ship.position, h = new WakeHunter({ position: { x: p0.x + rng.range(-30, 30), y: p0.y + rng.range(-20, 20), z: p0.z + 210 }, rng: rng.fork(2), strikes: true, pack: new WakeHunterPack({ id: seed }) });
    h.attention = 0.98; h.state = STATE.COMMITTED; h.simLevel = 'full'; h.heading = Math.PI;
    const out = { darts: 0, hits: 0, windup: null, warn: Infinity, struck: null, close: Infinity, ahead: -Infinity }, path = [];
    for (let i = 0; i < 120 * 40; i++) {
      const t = ctx.t = 8 + i * DT; ctx.tick = i;
      const u = policy(out, t);
      ship.input.throttle = u.throttle ?? 0.6; ship.input.yaw = u.yaw || 0; ship.input.pitch = u.pitch || 0; ship.step(DT); signature.update(DT, ship, systems, t);
      h.attention = Math.max(h.attention, 0.95); h.update(DT, i, ctx);
      for (const e of ctx.events) { if (e.kind === 'windup') out.windup = t; if (e.kind === 'dart') out.darts++; if (e.kind === 'hit') { out.hits++; out.warn = Math.min(out.warn, t - out.windup); out.struck = t; path.length = 0; } }
      ctx.events.length = 0;
      // Once it has struck: how near the ship its body comes, jaw to tail. The
      // body is thirteen metres in front of the shoulder and the way it came.
      if (out.struck !== null && t - out.struck < 1.2) {
        const s = ship.position, d = h.velocity, v = Math.hypot(d.x, d.y, d.z) || 1, off = (q) => Math.hypot(q.x - s.x, q.y - s.y, q.z - s.z);
        path.push({ ...h.position }); if (path.length > 24) path.shift();
        if (t - out.struck > 0.14) { for (let m = 0; m <= 13; m++) out.close = Math.min(out.close, off({ x: h.position.x + d.x / v * m, y: h.position.y + d.y / v * m, z: h.position.z + d.z / v * m })); for (const q of path.slice(-12)) out.close = Math.min(out.close, off(q)); }
        const w = ship.velocity, l = Math.hypot(w.x, w.y, w.z) || 1; out.ahead = Math.max(out.ahead, ((h.position.x - s.x) * w.x + (h.position.y - s.y) * w.y + (h.position.z - s.z) * w.z) / l);
      }
    }
    return out;
  };
  const sum = (p) => { const s = { darts: 0, hits: 0, warn: Infinity, close: Infinity, ahead: Infinity }; for (let i = 0; i < 8; i++) { const o = fly(p, i); if (o.hits) { s.close = Math.min(s.close, o.close); s.ahead = Math.min(s.ahead, o.ahead); } s.darts += o.darts; s.hits += o.hits; s.warn = Math.min(s.warn, o.warn); } return s; };
  const straight = sum(() => ({}));
  const weave = sum((o, t) => (o.windup !== null && t - o.windup < 3 ? { throttle: 0.2, yaw: Math.floor(o.windup) & 1 ? 1 : -1, pitch: 0.8 } : {}));
  const say2 = (s) => `${s.hits} hits in ${s.darts} darts, warning ≥ ${f(s.warn, 2)} s`;
  add('a Wake Hunter rams a ship that holds its line', straight.darts > 0 && straight.hits / straight.darts >= 0.5, '≥ half of darts land', say2(straight));
  add('having hit it goes past the hull and not through it', straight.close > 5 && straight.ahead > 40, 'spine never within 5 m, and out in front of it', `nearest ${f(straight.close, 1)} m, ${f(straight.ahead, 0)} m ahead`);
  add('breaking off the line when it winds up throws it', weave.darts > 0 && weave.hits / weave.darts <= 0.25, '≤ a quarter land', say2(weave));
}

function lantern(add) {
  const at = (d) => {
    const rng = new Rng(77), c = new Lantern({ position: { x: 0, y: 0, z: 0 }, rng, strikes: true });
    const ctx = { t: 0, tick: 0, shipPos: { x: 0, y: 0, z: d }, medium: createFlatMedium(), signature: null, rng, events: [], decoys: [] };
    const log = []; let lit = 0, dim = Infinity;
    for (let i = 0; i < 120 * 12; i++) {
      ctx.t = i * DT; ctx.tick = i; ctx.shipPos.x = c.position.x; ctx.shipPos.y = c.position.y; ctx.shipPos.z = c.position.z + d;
      c.update(DT, i, ctx);
      if (c.strikes.phase === 'idle' && c.strikes.count === 0) lit = Math.max(lit, c.emittedLumens());
      if (c.strikes.phase === 'dark') dim = Math.min(dim, c.emittedLumens());
      for (const e of ctx.events) log.push({ kind: e.kind, t: ctx.t }); ctx.events.length = 0;
    }
    return { log, lit, dim };
  };
  const near = at(60), far = at(900);
  const dark = near.log.find((e) => e.kind === 'dark'), hit = near.log.find((e) => e.kind === 'hit');
  add('among the lights, they go out and then it discharges', dark && hit && hit.t - dark.t >= DISCHARGE.darkSec - 0.05, `hit ≥ ${DISCHARGE.darkSec} s after dark`,
    dark && hit ? `dark at ${f(dark.t, 1)}, hit at ${f(hit.t, 1)}` : JSON.stringify(near.log));
  add('the dark really is dark', near.dim < near.lit * 0.2, '< 20 % of its idle output', `${f(near.dim)} lm against ${f(near.lit)}`);
  add('looking at one from a distance is safe', far.log.length === 0, 'no events at 900 m', JSON.stringify(far.log));
}
