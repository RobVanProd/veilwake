// The pilot's head: does it stay in the cabin, and does it come back round?
//
// Both failures this file is for shipped, and neither showed in a diff. The cap
// on how fast the view may turn copied over the attitude it was about to turn
// toward, so instead of slowing the view it stopped it dead: once the ship got
// twenty degrees ahead, the pilot looked at a wall until the ship happened to
// turn back. And an eye on a spring has no opinion about bulkheads, so a blow
// that moved the ship far enough left the pilot outside, looking in.

import * as THREE from 'three';
import { ShipCamera, CAMERA_DEFAULTS } from '../src/game/camera.js';
import { Flight } from '../src/game/flight.js';
import { HULL } from '../src/game/encounter.js';

const DT = 1 / 120, DEG = 180 / Math.PI;
const UP = new THREE.Vector3(0, 1, 0);

function rig() {
  const cam = new ShipCamera(new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 100));
  cam.setComfort({ shake: 0 });
  const ship = new Flight();
  ship.velocity.set(0, 0, -100);
  ship.step(DT);                 // its axes are zero vectors until it has been stepped
  const s = { cam, ship, t: 0, off: 0, out: 0, rate: 0 };
  s.angle = () => cam.orientation.angleTo(ship.orientation) * DEG;
  /** How far the eye is from where the seat holds it, in metres. */
  s.eye = () => new THREE.Vector3(...CAMERA_DEFAULTS.eye).applyQuaternion(ship.orientation).add(ship.position).distanceTo(cam.position);
  s.step = (move) => {
    const was = cam.orientation.clone();
    if (move) move(DT); else ship.position.addScaledVector(ship.velocity, DT);
    cam.update(ship, DT, s.t); s.t += DT;
    s.rate = Math.max(s.rate, was.angleTo(cam.orientation) * DEG / DT);
    s.off = Math.max(s.off, s.angle()); s.out = Math.max(s.out, s.eye());
  };
  s.run = (sec, move) => { for (let i = 0; i < Math.round(sec / DT); i++) s.step(move); return s; };
  s.run(1); s.off = s.out = s.rate = 0;
  return s;
}

const cases = [];
const test = (name, want, fn) => cases.push([name, want, fn]);

test('the view comes back round from any angle', '< 3 degrees off within 2 s of a 40, 90 and 175 degree turn', () => {
  const left = [40, 90, 175].map((d) => { const s = rig(); s.ship.orientation.setFromAxisAngle(UP, d / DEG); s.run(2); return s.angle(); });
  return [Math.max(...left) < 3, left.map((a) => a.toFixed(1)).join(', ')];
});

test('and never faster than the comfort cap', `<= ${CAMERA_DEFAULTS.maxSelfTurnRate} degrees a second`, () => {
  const s = rig(); s.ship.orientation.setFromAxisAngle(UP, 175 / DEG); s.run(2);
  // Only means something if it was asked to go faster than that and did turn.
  return [s.rate <= CAMERA_DEFAULTS.maxSelfTurnRate * 1.01 && s.rate > CAMERA_DEFAULTS.maxSelfTurnRate * 0.9, s.rate.toFixed(0)];
});

test('a steady cruise puts the eye exactly in the seat', '< 1 cm', () => {
  const s = rig(); s.run(3); return [s.out < 0.01, `${(s.out * 100).toFixed(2)} cm`];
});

test('nothing throws the pilot out of the cabin', '< 0.5 m, for a jump of 60 m and a change of 320 m/s', () => {
  const a = rig(); a.ship.position.x += 60; a.run(1);
  const b = rig(); b.ship.velocity.set(320, 0, 0); b.run(1);
  const c = rig(); c.run(2, (dt) => { c.ship.position.x += 400 * dt; });   // moved without a velocity, as when swallowed
  return [Math.max(a.out, b.out, c.out) < 0.5, [a, b, c].map((s) => `${s.out.toFixed(2)} m`).join(', ')];
});

test('a real blow turns the head and gives it back', 'view thrown > 3 degrees, eye in the cabin, < 3 degrees off 3 s after', () => {
  const r = ['Listener', 'WakeHunter'].map((by) => {
    const s = rig(), d = new THREE.Vector3(1, 0.4, 0.2).normalize(), k = HULL.spin[by], w = s.ship.angularVelocity;
    s.ship.velocity.addScaledVector(d, HULL.shove[by]);
    w.x += d.dot(s.ship.up) * k; w.y -= d.dot(s.ship.right) * k * 0.6; w.z -= d.dot(s.ship.right) * k * 1.4;
    s.run(3, (dt) => s.ship.step(dt));
    return s;
  });
  return [r.every((s) => s.off > 3 && s.out < 0.5 && s.angle() < 3), r.map((s) => `eye ${s.out.toFixed(2)} m, view at most ${s.off.toFixed(0)} off, left ${s.angle().toFixed(1)}`).join('; ')];
});

test('a new life starts in the seat', '0 m and 0 degrees on the first frame', () => {
  const s = rig(); s.ship.position.set(0, 900, 0); s.ship.orientation.setFromAxisAngle(UP, 2.5); s.ship.velocity.set(0, 0, 0);
  s.cam.snap(); s.step();
  return [s.eye() < 0.01 && s.angle() < 0.5, `${s.eye().toFixed(3)} m, ${s.angle().toFixed(2)} degrees`];
});

export function run() {
  const results = cases.map(([name, want, fn]) => {
    let ok = false, got;
    try { [ok, got] = fn(); } catch (e) { got = `threw ${e.message}`; }
    return { name, want, got, ok: !!ok };
  });
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}
