// Holes in the cloud, as a regression test.
//
// Two histories meet here. The Listener's corridor existed on paper for weeks
// before it existed on screen — every unit passed, and the TRACE beat narrated
// undisturbed cloud. Then the version that did reach the screen could hold
// sixteen spheres and no more, so the one thing the player does constantly, fly
// into clouds, left no mark at all.
//
// So these assertions span the seam: something moves, the vapour it moved
// through is gone, it is gone on both sides of the bus, it is gone only there,
// and it comes back.

/** A point with real cloud in it, on an undisturbed field. Deterministic. */
function findCloud(C) {
  let s = 0x9e3779b9;
  const rnd = () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) ^ 0x85ebca6b) >>> 0;
    return s / 4294967296;
  };
  let best = { x: 0, y: 700, z: 0, d: -1 };
  for (let i = 0; i < 6000; i++) {
    const x = (rnd() * 2 - 1) * 5000, z = (rnd() * 2 - 1) * 5000, y = 450 + rnd() * 600;
    // The worst point of a small neighbourhood, so the test sits in the body of
    // a mass and not in a wisp that would read zero either way.
    let d = 1;
    for (const o of [-90, 0, 90]) d = Math.min(d, C.densityAt(x + o, y, z, 0), C.densityAt(x, y, z + o, 0));
    if (d > best.d) best = { x, y, z, d };
    if (best.d > 0.75) break;
  }
  return best;
}

export function run(GAME) {
  const C = GAME.clouds, V = C.carve;
  const results = [];
  const check = (name, ok, want, got) => results.push({ name, ok: !!ok, want, got: String(got) });
  const f3 = (v) => v.toFixed(3);

  C.corridors.length = 0;
  V.reset();
  const at = findCloud(C);
  const look = { getWorldPosition: (v) => v.set(at.x, at.y, at.z) };
  C.update(0, look);
  const raw = C.densityAt(at.x, at.y, at.z, 0);

  // --- the animal's -------------------------------------------------------
  const owner = GAME.creatures.creatures.find((c) => c.corridor);
  const f = owner.corridor;
  f.reset();
  for (let k = -8; k <= 8; k++) f.carve(at.x + k * 110, at.y, at.z, C.time);
  C.corridors.push(f);
  C.update(0, look);

  check('a creature\'s corridor reaches the volume', V.live.length > 0 && f.count === 17,
    'live bricks > 0 from 17 segments', `${V.live.length} bricks from ${f.count} segments`);
  const axis = C.densityAt(at.x, at.y, at.z, 0);
  check('the vapour on its axis is gone', raw > 0.4 && axis < raw * 0.08,
    `under 8% of ${f3(raw)}`, f3(axis));
  // Across it, never along it. Walking +x stays inside the tunnel forever and
  // looks exactly like a broken falloff.
  const keep = (dz) => { const h = C.holeAt(at.x, at.y, at.z + dz); return h; };
  check('it is a tube and not a dimming', keep(0) > 1.5 && keep(120) > 0.3 && keep(120) < keep(0) && keep(400) === 0,
    'open on the axis, closing at 120 m, untouched at 400 m', `${f3(keep(0))} / ${f3(keep(120))} / ${f3(keep(400))}`);
  check('the volume does not repeat itself up the sky', C.holeAt(at.x, at.y + 2048, at.z) === 0,
    'no ghost one period up', C.holeAt(at.x, at.y + 2048, at.z));
  const agree = C.verifyAgreement(GAME.renderer, { around: at, radius: 260 });
  check('the CPU and the GPU agree inside the hole', agree.ok && agree.holedSamples > 60,
    'error < 0.02 over 60+ holed samples', `${agree.maxAbsError} over ${agree.holedSamples}`);

  // It rides the wind with the mass it was cut through.
  const T = 40, w = { x: at.x - 11 * T, y: at.y - 0.65 * T, z: at.z + 4.6 * T };
  for (let i = 0; i < T * 4; i++) C.update(0.25, look);
  check('the hole drifts with the cloud it was cut from', C.holeAt(w.x, w.y, w.z) > 1.2,
    'still open where the wind has carried it', f3(C.holeAt(w.x, w.y, w.z)));
  for (let i = 0; i < 260 * 2; i++) C.update(0.5, look);
  check('and the cloud closes over it', V.live.length === 0, 'nothing left after 300 s', `${V.live.length} bricks`);

  // --- the ship's ---------------------------------------------------------
  f.reset(); C.corridors.length = 0; V.reset();
  const p = findCloud(C);
  const lookP = { getWorldPosition: (v) => v.set(p.x, p.y, p.z) };
  C.update(0, lookP);
  const wake = GAME.shipWake;
  const fly = (speed) => {
    V.reset(); wake.reset();
    for (let x = 500; x >= 0; x -= Math.max(speed / 60, 0.05)) wake.update(V, C.toMass({ x: p.x + x, y: p.y, z: p.z }), { x: -speed, y: 0, z: 0 });
  };
  const whole = C.densityAt(p.x, p.y, p.z, 0), wholeBow = C.densityAt(p.x - 60, p.y, p.z, 0);
  fly(100);
  const hull = C.densityAt(p.x, p.y, p.z, 0), bow = C.densityAt(p.x - 60, p.y, p.z, 0), side = C.densityAt(p.x, p.y, p.z + 260, 0);
  check('the ship punches a hole at cruise', hull < whole * 0.05, `gone at the hull, from ${f3(whole)}`, f3(hull));
  check('and the cloud parts ahead of the nose', bow < wholeBow * 0.4, `60 m ahead, from ${f3(wholeBow)}`, f3(bow));
  // Measured down the bore and not as local cover. `concealmentAt` averages a
  // ring around the hull, the walls of the tunnel still fill that ring, and it
  // stays pinned at 1.0 — so in the body of a mass, flying loud does NOT thin the
  // cover beside you. What it does is open a line of sight that runs back the way
  // you came, and anything standing at the mouth of it can see you.
  const sight = () => C.transmittance(p.x + 420, p.y, p.z, p.x, p.y, p.z);
  const open = sight();
  V.reset();
  const shut = sight();
  check('and leaves a line of sight straight back to the ship', shut < 0.02 && open > 0.9 && side > 0,
    `opaque without it (${f3(shut)})`, f3(open));
  fly(6);
  check('and drifting through it does not', V.live.length === 0, 'a ship under 9 m/s leaves no hole', `${V.live.length} bricks`);

  // Leave the world as it was found.
  V.reset(); wake.reset(); C.corridors.length = 0;
  C.update(0, GAME.camera);
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}
