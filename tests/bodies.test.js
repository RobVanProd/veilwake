// The bodies: are they where the simulation says, whole, affordable, and honest?
//
// None of this says whether an animal is frightening. That was judged by looking.
// What is here is the part that can break without anybody seeing it: a jaw that
// is drawn somewhere other than where it bites, a throat with a hole in it, a
// body that works only while the simulation sends every field, a view that writes
// to the thing it is supposed to be watching, a budget that creeps.
//
// No renderer. Everything is posed on the GPU, but the numbers it is posed from
// are made on the CPU, and those are what is checked. Whether the shaders
// compile is not checked here; loading the game checks that.

import * as THREE from 'three';
import { Listener, Lantern, WakeHunter, Choir } from '../src/game/creatures/index.js';
import { CreatureRenderer } from '../src/render/creatures.js';
import { ListenerView, buildListener, LISTENER_BODY } from '../src/render/bodies/listener.view.js';
import { LanternView, LANTERN_BODY } from '../src/render/bodies/lantern.view.js';
import { WakeHunterView, WAKE_HUNTER_BODY } from '../src/render/bodies/wakehunter.view.js';
import { ChoirView, CHOIR_BODY } from '../src/render/bodies/choir.view.js';

const VIEWS = { Listener: [Listener, ListenerView], Lantern: [Lantern, LanternView], WakeHunter: [WakeHunter, WakeHunterView], Choir: [Choir, ChoirView] };
const DT = 1 / 120;
/** The most any one body may put on screen at its closest, triangles. */
const BUDGET = { Listener: 125000, Lantern: 70000, WakeHunter: 16000, Choir: 105000 };
const DRAWS = { Listener: 1, Lantern: 3, WakeHunter: 1, Choir: 1 };

const make = (kind, o = {}) => new VIEWS[kind][0]({ position: { x: 0, y: 700, z: 0 }, seed: 7, carving: false, ...o });
function show(kind, creature = make(kind), opts = {}) {
  const v = new VIEWS[kind][1](creature, opts); v.build({}); return { c: creature, v };
}
const EYE = new THREE.Vector3(300, 700, 0);
const run_ = (v, seconds, t0 = 10, each = null, eye = EYE) => { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) { if (each) each(i * DT, i); v.sync(DT, eye, { simTime: t0 + i * DT }); } v.object3D.updateMatrixWorld(true); };

/** Every number a view hands its shader, in order. */
function numbers(v) {
  const out = [];
  const eat = (x) => {
    if (typeof x === 'number') out.push(x);
    else if (Array.isArray(x)) x.forEach(eat);
    else if (x && x.isMatrix4) out.push(...x.elements);
    else if (x && typeof x.x === 'number') out.push(x.x, x.y, x.z ?? 0, x.w ?? 0);
  };
  for (const k of Object.keys(v.uniforms).sort()) eat(v.uniforms[k].value);
  return out;
}
const meshes = (v) => { const a = []; v.object3D.traverse((o) => { if (o.isMesh) a.push(o); }); return a; };
const triangles = (v) => meshes(v).reduce((n, m) => n + m.geometry.index.count / 3 * (m.geometry.isInstancedBufferGeometry ? Math.min(m.geometry.instanceCount, 1e9) : 1), 0);

/** Hull and throat with the mouth wide open, straight, as loose triangles. */
function openMouth() {
  const m = buildListener(0.5), tri = [], L = LISTENER_BODY.length, at = (k) => [m.q[k * 3], m.q[k * 3 + 1], m.q[k * 3 + 2] - m.part[k * 4] * L];
  for (let i = 0; i < m.index.length; i += 3) if (m.part[m.index[i] * 4 + 1] === 0) tri.push([at(m.index[i]), at(m.index[i + 1]), at(m.index[i + 2])]);
  return tri;
}
/** Metres along a ray to the nearest of them, from either side. */
function hit(tri, o, d) {
  let best = Infinity;
  for (const [a, b, c] of tri) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const px = d[1] * vz - d[2] * vy, py = d[2] * vx - d[0] * vz, pz = d[0] * vy - d[1] * vx, det = ux * px + uy * py + uz * pz;
    if (Math.abs(det) < 1e-12) continue;
    const tx = o[0] - a[0], ty = o[1] - a[1], tz = o[2] - a[2], u = (tx * px + ty * py + tz * pz) / det; if (u < -1e-6 || u > 1 + 1e-6) continue;
    const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux, w = (d[0] * qx + d[1] * qy + d[2] * qz) / det; if (w < -1e-6 || u + w > 1 + 1e-6) continue;
    const t = (vx * qx + vy * qy + vz * qz) / det; if (t > 1e-6 && t < best) best = t;
  }
  return best;
}

/** A lunge as the simulation runs one: gather, then 320 m/s in a straight line. */
function lunge(each) {
  const { c, v } = show('Listener'), h = 0.7, dir = [Math.sin(h), 0, Math.cos(h)];
  c.heading = h; c.speed = 12;
  const go = (speed) => { c.position.x += dir[0] * speed * DT; c.position.z += dir[2] * speed * DT; c.velocity = { x: dir[0] * speed, y: 0, z: dir[2] * speed }; c.speed = speed; };
  let worst = 0; const mouth = new THREE.Vector3();
  const check = () => { v.object3D.updateMatrixWorld(true); v.mouth(mouth); worst = Math.max(worst, Math.hypot(mouth.x - c.position.x, mouth.y - c.position.y, mouth.z - c.position.z)); };
  run_(v, 20, 0, () => go(12));
  run_(v, 4, 20, (s) => { c.lungePhase = 'swell'; c.strike = s / 8; c.gape = s / 8; go(2); check(); });
  run_(v, 3, 24, (s) => { c.lungePhase = 'lunge'; c.strike = Math.min(1, 0.5 + s); c.gape = Math.min(1, 0.5 + s); go(320); check(); });
  each({ c, v, worst, dir });
}

const CASES = [

...Object.keys(VIEWS).map((kind) => [`${kind}: builds, and fits its budget up close`, () => {
  const { v } = show(kind); run_(v, 0.1);
  const n = triangles(v), d = meshes(v).length;
  return { ok: n > 500 && n <= BUDGET[kind] && d <= DRAWS[kind], got: `${Math.round(n)} triangles in ${d} draws`, want: `at most ${BUDGET[kind]} in ${DRAWS[kind]}` };
}]),

['every body gets cheaper with distance', () => {
  const got = [];
  for (const kind of Object.keys(VIEWS)) {
    const { v } = show(kind), n = [300, 2500, 9000].map((d) => { run_(v, 0.05, 10, null, new THREE.Vector3(d, 700, 0)); return Math.round(triangles(v)); });
    got.push([kind, n]);
  }
  return { ok: got.every(([, n]) => n[0] >= n[1] && n[1] >= n[2] && n[2] < n[0] * 0.5), got: got.map(([k, n]) => `${k} ${n.join('>')}`).join(', '), want: 'falling, and under half by 9 km' };
}],

['everything drawn writes depth, so the cloud knows it is there', () => {
  const bad = [];
  for (const kind of Object.keys(VIEWS)) for (const m of meshes(show(kind).v)) if (m.material.transparent || !m.material.depthWrite || !m.material.depthTest) bad.push(kind);
  return { ok: bad.length === 0, got: bad.join(', ') || 'all of it', want: 'all of it' };
}],

['the attack fields are optional', () => {
  // Undefined and zero have to be the same picture, and neither may be NaN.
  const bad = [];
  for (const kind of Object.keys(VIEWS)) {
    const a = show(kind), b = show(kind);
    for (const k of ['gape', 'strike', 'lungePhase', 'flash']) { delete a.c[k]; b.c[k] = k === 'lungePhase' ? 'idle' : 0; }
    run_(a.v, 2); run_(b.v, 2);
    const x = numbers(a.v), y = numbers(b.v);
    if (x.some((n) => !Number.isFinite(n))) bad.push(`${kind} has a number that is not one`);
    if (x.length !== y.length || x.some((n, i) => n !== y[i])) bad.push(`${kind} differs`);
  }
  return { ok: bad.length === 0, got: bad.join(', ') || 'the same', want: 'the same' };
}],

['and at full they are still finite', () => {
  const bad = [];
  for (const kind of Object.keys(VIEWS)) {
    const { c, v } = show(kind); run_(v, 3, 10, (s) => { const k = Math.min(1, s); c.gape = c.strike = c.flash = k; c.lungePhase = 'lunge'; c.pitch = 0.6 * k; c.heading = 9 * s; c.attention = k; });
    if (numbers(v).some((n) => !Number.isFinite(n))) bad.push(kind);
  }
  return { ok: bad.length === 0, got: bad.join(', ') || 'finite', want: 'finite' };
}],

['the same seconds make the same animal', () => {
  const bad = [];
  for (const kind of Object.keys(VIEWS)) {
    const go = () => { const { c, v } = show(kind, make(kind, { id: 5 })); run_(v, 4, 50, (s) => { c.heading = 0.2 * s; c.attention = 0.1 * s; }); return numbers(v); };
    const a = go(), b = go(); if (a.some((n, i) => n !== b[i])) bad.push(kind);
  }
  return { ok: bad.length === 0, got: bad.join(', ') || 'identical', want: 'identical' };
}],

['a view changes nothing about what it is watching', () => {
  const bad = [];
  for (const kind of Object.keys(VIEWS)) {
    const { c, v } = show(kind), sum = () => JSON.stringify(c, (k, x) => (typeof x === 'function' ? undefined : x instanceof Map || x instanceof Set ? [...x] : x));
    let before; try { before = sum(); } catch { bad.push(`${kind} cannot be written down`); continue; }
    run_(v, 1); if (sum() !== before) bad.push(kind);
  }
  return { ok: bad.length === 0, got: bad.join(', ') || 'nothing', want: 'nothing' };
}],

// --- the Listener ----------------------------------------------------------

['the jaw is drawn where it bites, all the way through a lunge', () => {
  let r; lunge((x) => { r = x.worst; });
  return { ok: r <= 15, got: `${r.toFixed(2)} m from position at worst`, want: 'within 15 m' };
}],

['and by the end of it the body is a line behind the head', () => {
  let r; lunge(({ c, v, dir }) => {
    const p = new THREE.Vector3(); let off = 0, back = Infinity, last = 0;
    for (let i = 1; i <= 10; i++) {
      v.spine.at(i / 10, 0, 0, 0, p).applyMatrix4(v.object3D.matrixWorld);
      const x = p.x - c.position.x, y = p.y - c.position.y, z = p.z - c.position.z, along = -(x * dir[0] + z * dir[2]);
      off = Math.max(off, Math.hypot(x + along * dir[0], y, z + along * dir[2])); back = Math.min(back, along - last); last = along;
    }
    r = { off, back, last };
  });
  return { ok: r.back > 0 && r.last > 0.9 * LISTENER_BODY.length && r.off < 25, got: `tail ${r.last.toFixed(0)} m behind, never more than ${r.off.toFixed(1)} m off the line`, want: `over ${0.9 * LISTENER_BODY.length} m behind, under 25 m off` };
}],

['there is no way out of the throat except the way in', () => {
  // From three depths, look in every direction. If a line of sight leaves
  // without touching flesh it has to have gone out between the lips.
  const tri = openMouth(), N = 160; let holes = 0, rays = 0, first = '';
  for (const depth of [12, 45, 85]) for (let i = 0; i < N; i++) {
    const y = 1 - 2 * (i + 0.5) / N, a = i * 2.399963, r = Math.sqrt(1 - y * y), d = [r * Math.cos(a), r * Math.sin(a), y], o = [0.3, -0.2, -depth]; rays++;
    if (hit(tri, o, d) < Infinity) continue;
    const k = d[2] > 0 ? depth / d[2] : Infinity, R = Math.hypot(o[0] + d[0] * k, o[1] + d[1] * k);
    if (!(R < LISTENER_BODY.mouthRadius(1) * 1.35)) { holes++; first = first || `${depth} m down, toward ${d.map((x) => x.toFixed(2))}`; }
  }
  return { ok: holes === 0, got: `${holes} of ${rays} got out ${first}`, want: 'none' };
}],

// --- the Lantern -----------------------------------------------------------

['its discharge lights the world, and is gone when it is', () => {
  const lights = new Map(); let id = 0;
  const reg = { lights: new Map(), add(s) { lights.set(++id, { ...s }); return id; }, set(i, p) { Object.assign(lights.get(i), p); }, remove(i) { lights.delete(i); } };
  const { c, v } = show('Lantern', undefined, { clouds: { lights: reg } });
  run_(v, 0.2); const dark = [...lights.values()][0].on; c.flash = 1; run_(v, 0.2); const lit = [...lights.values()][0]; const on = lit.on && lit.intensity > 0;
  const quiet = lit.signature === false; v.dispose();
  return { ok: !dark && on && quiet && lights.size === 0, got: `before ${dark}, during ${on}, on the signature ${!quiet}, left behind ${lights.size}`, want: 'before false, during true, on the signature false, left behind 0' };
}],

['its limbs reach every light it can have', () => {
  const { c, v } = show('Lantern'); run_(v, 0.2);
  const far = Math.max(...c.lures.map((l) => Math.hypot(c.ringRadius, l.yOff)));
  return { ok: far <= LANTERN_BODY.limb * 1.15, got: `${far.toFixed(0)} m`, want: `no more than ${(LANTERN_BODY.limb * 1.15).toFixed(0)} m` };
}],

// --- the Wake Hunter -------------------------------------------------------

['a Wake Hunter fits inside the distance at which it hits you', () => {
  const r = Math.max(WAKE_HUNTER_BODY.nose, WAKE_HUNTER_BODY.halfSpan);
  return { ok: r <= 24, got: `${r} m from position to nose or wingtip`, want: 'within the 24 m contact radius' };
}],

// --- the Choir -------------------------------------------------------------

['the Choir becomes what an echo is of, wherever it heard it', () => {
  const bad = [];
  for (const kind of ['ship', 'Listener', 'Lantern', 'WakeHunter']) {
    const { c, v } = show('Choir'); run_(v, 0.1);
    const F = v.uniforms.uFlock.value[0], e = { id: 9001, choirId: c.id, x: F.x, y: 700 + F.y, z: F.z, t0: 10, endsAt: 70, sourceKind: kind, large: true };
    c.echoes.live = () => [e];
    run_(v, CHOIR_BODY.gather + 1, 11); const M = v.uniforms.uForm.value, held = M.filter((m) => m.x > 0.99), right = held.length === 1 && held[0].y === CHOIR_BODY.shapes[kind];
    run_(v, CHOIR_BODY.hold + CHOIR_BODY.loose + 1, 11 + CHOIR_BODY.gather + 1); const after = M.filter((m) => m.x > 0).length;
    if (!right || after) bad.push(`${kind}: ${held.length} held, ${after} never let go`);
  }
  return { ok: bad.length === 0, got: bad.join(', ') || 'one flock each, then none', want: 'one flock each, then none' };
}],

['and never shows which sense it was heard with', () => {
  // The instruments are how the player finds out what is real. If the body read
  // the channel, looking out of the window would do it for them.
  const { c, v } = show('Choir'); let read = 0;
  const e = { id: 9002, choirId: c.id, x: 0, y: 700, z: 0, t0: 10, endsAt: 70, sourceKind: 'ship', large: true, get channel() { read++; return 'photic'; } };
  c.echoes.live = () => [e]; run_(v, 1);
  return { ok: read === 0 && v.uniforms.uPulse.value.some((p) => p.w < 2), got: `channel read ${read} times`, want: 'never, though the echo is seen' };
}],

// --- the manager -----------------------------------------------------------

['a body leaves with its creature, and rehearsals are not counted', () => {
  const scene = new THREE.Scene(), R = new CreatureRenderer({ scene }), cam = new THREE.PerspectiveCamera();
  for (const k of Object.keys(VIEWS)) R.register(k, (c, o) => new VIEWS[k][1](c, o));
  const m = { creatures: [make('Listener'), make('Choir')] };
  R.sync(m, DT, cam, { simTime: 1 }); const stand = scene.children.length - 2, two = R.snapshot().bodies;
  m.creatures = []; R.sync(m, DT, cam, { simTime: 2 });
  return { ok: two === 2 && R.snapshot().bodies === 0 && scene.children.length === stand && stand === 4, got: `${two} bodies then ${R.snapshot().bodies}, ${stand} stand-ins`, want: '2 bodies then 0, 4 stand-ins' };
}],

];

/** Run every case. Returns { pass, fail, results }. */
export function run() {
  const results = CASES.map(([name, fn]) => {
    let r;
    try { r = fn(); } catch (e) { r = { ok: false, got: `threw: ${e && e.message}`, want: 'no exception' }; }
    return { name, ok: !!r.ok, got: r.got, want: r.want, detail: r.detail };
  });
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}
