// The cockpit: is the baked light for this cockpit, is it physically possible,
// and can the pilot still see out?
//
//   await run()        everything that needs no renderer
//   await run(GAME)    that, plus the live cabin in the running game
//
// The failure this exists to catch is the quiet one. Somebody moves a bezel two
// centimetres, does not rebake, and every shadow in the cabin is now two
// centimetres from the thing that casts it. Nothing crashes and nobody can say
// what is wrong with the picture. So the bake carries a hash of the geometry it
// was made from, and the first thing here compares them.

import { assemble, EMIT, EMITTERS } from '../src/game/cockpit/model.js';
import { MATERIALS } from '../src/game/cockpit/materials.js';
import { split, unfilter, shBasis, LAYERS } from '../src/game/cockpit/transfer.js';
import { EYE, OPENINGS, EDGES, NEDGE, DISPLAYS, CRUISE_FOV, openingUniforms, openingWorld } from '../src/game/cockpit/layout.js';
import { PANE } from '../src/render/pipeline.js';
import { STANDIN, SURF_FRAG } from '../src/game/cockpit/shaders.js';
import { SAY } from '../src/game/cockpit/screens.js';
import { SIG_BASE } from '../src/game/cockpit/instruments.js';
import { CHANNELS } from '../src/game/signature.js';
import { ENV_GLSL, FINISH_FRAG } from '../src/render/shaders/frame.glsl.js';

const FILE = new URL('../assets/cockpit/transfer.bin', import.meta.url);
const f3 = (v) => (Number.isFinite(v) ? +v.toFixed(3) : v);

/** env_basis() out of the shader, as a function. Its body happens to be legal JavaScript. */
function glslBasis() {
  const m = /void env_basis\(vec3 n, out float Y\[9\]\) \{([\s\S]*?)\n\}/.exec(ENV_GLSL);
  if (!m) throw new Error('env_basis not found in ENV_GLSL');
  return new Function('n', 'Y', m[1] + '; return Y;');
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Is a sight line stopped by a display? Its case and the hood over it, as one rectangle in the case's plane. */
const blocked = (d) => DISPLAYS.some((D) => {
  const dn = dot(d, D.f.z); if (dn >= 0) return false;
  const s = dot(sub(D.f.o, EYE), D.f.z) / dn, q = sub([EYE[0] + d[0] * s, EYE[1] + d[1] * s, EYE[2] + d[2] * s], D.f.o);
  return s > 0 && Math.abs(dot(q, D.f.x)) < D.hx + 0.003 && dot(q, D.f.y) < D.hy + 0.045;
});
/** Fraction of the picture that is sky, by casting through the openings' own planes and past the displays. */
function windowFraction(fov, only) {
  const ops = openingUniforms(), H = 180, W = 320, t = Math.tan(fov * Math.PI / 360); let n = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const d = [((i + 0.5) / W * 2 - 1) * t * 16 / 9, (1 - (j + 0.5) / H * 2) * t, -1]; if (blocked(d)) continue;
    for (let k = 0; k < ops.length; k++) {
      if (only !== undefined && k !== only) continue;
      const w = ops[k], dn = dot(d, w.z); if (dn >= 0) continue;
      const s = dot(sub(w.o, EYE), w.z) / dn; if (s <= 0) continue;
      const q = [0, 1, 2].map((c) => EYE[c] + d[c] * s - w.o[c]), a = dot(q, w.x), b = dot(q, w.y);
      if (w.e.every((e) => a * e[0] + b * e[1] + e[2] > 0)) { n++; break; }
    }
  }
  return n / (W * H);
}

export async function run(GAME = null) {
  const results = []; const ok = (name, good, want, got) => results.push({ ok: !!good, name, want: String(want), got: String(got) });
  const model = assemble(), { kit } = model;

  // --- the bake -----------------------------------------------------------------
  let head = null, data = null, bytes = 0;
  try {
    const buf = await (await fetch(FILE)).arrayBuffer(); bytes = buf.byteLength; const s = split(buf); head = s.head;
    data = unfilter(new Uint8Array(await new Response(new Blob([s.body]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), head.w, head.h);
  } catch (e) { ok('the baked light loads', false, 'assets/cockpit/transfer.bin', e.message); }
  if (head) {
    ok('the bake was made from this geometry', head.hash === kit.hash(), kit.hash(), `${head.hash}${head.hash === kit.hash() ? '' : ' (run: node tools/bake_cockpit.mjs)'}`);
    ok('the runtime check agrees with it', head.layout === kit.layoutHash(), kit.layoutHash(), head.layout);
    ok('it is a final bake, not a --fast one', head.quality === 'final', 'final', head.quality);
    ok('it fits', bytes < 8 * 1048576, '< 8 MB', `${(bytes / 1048576).toFixed(2)} MB`);
    ok('the hull is closed: rays leave by the windows', head.leak < 0.02, '< 2% of rays', `${(head.leak * 100).toFixed(2)}%`);
  }

  // --- the basis ------------------------------------------------------------------
  {
    const g = glslBasis(), A = new Float64Array(9), B = new Float64Array(9); let worst = 0; const M = Array.from({ length: 9 }, () => new Float64Array(9)); const N = 4000;
    for (let i = 0; i < N; i++) {
      const z = 1 - 2 * (i + 0.5) / N, r = Math.sqrt(1 - z * z), t = i * 2.399963229728653, x = r * Math.cos(t), y = r * Math.sin(t);
      g({ x, y, z }, A); shBasis(x, y, z, B); for (let k = 0; k < 9; k++) { worst = Math.max(worst, Math.abs(A[k] - B[k])); for (let q = 0; q < 9; q++) M[k][q] += A[k] * A[q] * 4 * Math.PI / N; }
    }
    ok('baker and shader use the same basis, in the same order', worst < 1e-6, 'max difference 0', worst.toExponential(1));
    let off = 0; for (let a = 0; a < 9; a++) for (let b = 0; b < 9; b++) off = Math.max(off, Math.abs(M[a][b] - (a === b ? 1 : 0)));
    ok('and it is orthonormal', off < 5e-3, 'identity', `off by ${off.toExponential(1)}`);
  }

  // --- the light ---------------------------------------------------------------------
  if (data && head.layout === kit.layoutHash()) {
    const S = head.scales, WH = head.w * head.h, sq = (l, c, id) => (data[(l * WH + id) * 4 + c] / 255) ** 2;
    const lit = (p, i, j) => (p.y + j) * head.w + p.x + i;
    let top = 0, over = 0, n = 0, sky = 0, bounce = 0; const lamp = new Float64Array(EMITTERS), at = [[2, 2], [2, 3], [3, 3], [4, 3], [5, 0], [5, 1], [5, 2], [5, 3]];
    let port = 0, pn = 0, star = 0, sn = 0;
    for (const p of kit.patches) {
      if (p.layer !== 'surf') continue;
      for (let j = 0; j < p.ch; j++) for (let i = 0; i < p.cw; i++) {
        const id = lit(p, i, j), D = sq(0, 0, id) * S[0] / 0.282095, B = Math.max(sq(3, 0, id), sq(3, 1, id), sq(3, 2, id)) * S[1] / 0.282095;
        n++; sky += D; bounce += B; top = Math.max(top, D + B); if (D + B > 1.02) over++; at.forEach(([l, c], g) => { lamp[g] += sq(l, c, id); });
      }
      // Side walls only: patches whose first normal looks straight across the cabin.
      if (p.part === 0 && MATERIALS[p.mat].name === 'hull' && Math.abs(p.N[0]) > 0.8) {
        let s = 0; for (let j = 0; j < p.ch; j++) for (let i = 0; i < p.cw; i++) s += (data[lit(p, i, j) * 4 + 3] / 255 * 2 - 1) * sq(0, 0, lit(p, i, j));
        if (p.N[0] > 0) { port += s; pn++; } else { star += s; sn++; }
      }
    }
    ok('nowhere receives more than the whole sky', over === 0, 'direct + bounced <= 1', `${f3(top)} at most`);
    ok('the cabin is a room: mostly shade, with light in it', sky / n > 0.03 && sky / n < 0.40, '3%..40% of the sky, on average', `${(sky / n * 100).toFixed(1)}% direct, ${(bounce / n * 100).toFixed(1)}% bounced`);
    ok('bounced light is there and is less than direct', bounce > 0 && bounce < sky, '0 < bounced < direct', f3(bounce / sky));
    ok('every emitter group reaches something', lamp.every((v) => v > 0), 'eight non-zero groups', Array.from(lamp).map((v) => (v / n).toExponential(1)).join(' '));
    // What the cabin wears until the bake arrives, and for good if it does not.
    {
      const M = model.surf, NS = M.normal instanceof Int16Array ? 32767 : 127, C = Array.from({ length: EMITTERS }, () => [0, 0, 0, 0]), want = new Float64Array(EMITTERS), got = new Float64Array(EMITTERS); let v0 = 0, v1 = 0; const b0 = [0, 0, 0]; let k = 0;
      for (const p of kit.patches) if (p.emit >= 0) for (let i = 0; i < p.P.length; i += 3) { const c = C[p.emit]; for (let a = 0; a < 3; a++) c[a] += p.P[i + a] * p.emitW; c[3] += p.emitW; }
      for (let i = 0; i < M.vertices; i++) {
        const P = [0, 1, 2].map((a) => M.position[i * 3 + a]), n = [0, 1, 2].map((a) => M.normal[i * 4 + a] / NS), v = sub(EYE, P); if (P[2] > EYE[2] - 0.3 || dot(n, v) <= 0) continue;
        const id = Math.min(head.h - 1, Math.floor(M.uv1[i * 2 + 1] / 65535 * head.h)) * head.w + Math.min(head.w - 1, Math.floor(M.uv1[i * 2] / 65535 * head.w)); k++;
        at.forEach(([l, c], g) => { const r = sub([C[g][0] / C[g][3], C[g][1] / C[g][3], C[g][2] / C[g][3]], P), d2 = dot(r, r); want[g] += sq(l, c, id) * S[2 + g]; got[g] += STANDIN.lamps[g] * Math.max(0, dot(r, n) / Math.sqrt(d2)) / (d2 + 0.02); });
        v0 += sq(0, 0, id) * S[0] / 0.282095; v1 += STANDIN.sky[0] + STANDIN.sky[1] * Math.max(0, (n[1] * 0.3 - n[2]) / 1.044); for (let a = 0; a < 3; a++) b0[a] += sq(3, a, id) * S[1];
      }
      const R = [...want.map((w, g) => got[g] / w), v1 / v0, ...b0.map((b, a) => STANDIN.bounce[a] / (b / k))];
      ok('before the bake lands the cabin is lit the same, near enough', R.every((r) => r > 0.67 && r < 1.5), 'lamps, sky and bounce within half again', R.map((r) => r.toFixed(2)).join(' '));
    }
    ok('port walls are lit from starboard, starboard walls from port', pn && sn && port > 0 && star < 0, 'x coefficient + / -', `${f3(port / pn)} / ${f3(star / sn)}`);
  }

  // --- the view -----------------------------------------------------------------------
  // The old cabin was a third of the screen in black panels. These are what it
  // left for the sky at 62 degrees, measured off a capture of it.
  const fwd = windowFraction(62, 0), all = windowFraction(62);
  ok('the windscreen is as big as it ever was', fwd >= 0.52, '>= 52% of the frame at 62 deg', `${(fwd * 100).toFixed(1)}%`);
  ok('there is more glass than there was', all >= 0.58, '>= 58% with every light counted', `${(all * 100).toFixed(1)}%`);
  {
    // The three displays: whole, in frame at the longest lens the ship has, clear of each other, looking at the pilot.
    const corner = (D, a, b, x, y) => { const p = [0, 1, 2].map((c) => D.f.o[c] + D.f.x[c] * a * x + D.f.y[c] * b * y - EYE[c]); return [p[0] / -p[2], p[1] / -p[2]]; };
    const t = Math.tan(31 * Math.PI / 180), glass = DISPLAYS.flatMap((D) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => corner(D, a, b, D.gx, D.gy)));
    const lo = Math.min(...glass.map((p) => p[1])), hi = Math.max(...glass.map((p) => p[1])), side = Math.max(...glass.map((p) => Math.abs(p[0])));
    ok('every screen is entirely in frame at 62 degrees', lo > -t && side < t * 16 / 9, `below ${f3(-t)} nothing, beyond ${f3(t * 16 / 9)} nothing`, `${f3(lo)}, ${f3(side)}`);
    ok('and entirely below the view', hi < -0.17, 'tops under -0.17', f3(hi));
    const gaps = [0, 1].map((i) => Math.min(...[-1, 1].map((b) => corner(DISPLAYS[i + 1], -1, b, DISPLAYS[i + 1].hx, DISPLAYS[i + 1].hy)[0] - corner(DISPLAYS[i], 1, b, DISPLAYS[i].hx, DISPLAYS[i].hy)[0])));
    ok('with daylight between them', gaps.every((g) => g > 0.005), 'gaps', gaps.map(f3).join(' '));
    const off = DISPLAYS.map((D) => { const v = sub(EYE, D.f.o); return Math.acos(dot(v, D.f.z) / Math.hypot(...v)) * 57.296; });
    ok('the screens face the pilot', off.every((a) => a < 40), 'each within 40 degrees', off.map((a) => a.toFixed(0)).join(' '));
    ok('drawn for the field of view she cruises at', Math.abs(CRUISE_FOV - 65.31) < 0.05, '65.3 at 58 m/s', CRUISE_FOV.toFixed(2));
  }
  { // The depth prepass cannot move the moving parts, so it has to be able to leave them out.
    const { index, info, fixed } = model.surf; let bad = 0, moving = 0; for (let i = 0; i < index.length; i++) { const m = info[index[i] * 4 + 2] !== 0; if (m) moving++; if (m !== (i >= fixed)) bad++; }
    ok('moving parts are last in the index', bad === 0 && moving > 0, 'everything after `fixed`, nothing before', `${bad} out of place, ${moving / 3} triangles move`);
  }
  const tris = model.surf.triangles + model.inst.triangles + model.glass.triangles;
  ok('triangle budget', tris < 250000, '< 250k', tris);
  // The water on the glass is held by an outline the frame pass keeps for itself.
  const pane = openingWorld(OPENINGS[0]).map((q) => [q[0] / (EYE[2] - q[2]), (q[1] - EYE[1]) / (EYE[2] - q[2])]).filter((q) => q[0] > 0).sort((a, b) => b[1] - a[1]);
  const adrift = Math.max(...pane.map((q, i) => Math.hypot(q[0] - PANE[i][0], q[1] - PANE[i][1])));
  ok('the water stops where the pane does', pane.length === PANE.length && adrift < 0.004, 'corners within 0.004', adrift.toFixed(4));
  ok('openings are convex and wind the right way', OPENINGS.every((o) => o.pts.every((p, i) => { const n = o.pts.length, q = o.pts[(i + 1) % n], r = o.pts[(i + 2) % n]; return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) > 0; })), 'yes', 'checked');
  ok('the shader is given every edge of every one', EDGES.length === OPENINGS.length && openingUniforms().reduce((n, o) => n + o.e.length, 0) === NEDGE, NEDGE, openingUniforms().reduce((n, o) => n + o.e.length, 0));
  // steady() in shaders.js undoes the finish pass's adaptation, so it has to be the same sum.
  const eye = /clamp\(pow\(([\d.]+) \/ amb, uAdapt\), ([\d.]+), ([\d.]+)\)/, want = eye.exec(FINISH_FRAG), have = eye.exec(SURF_FRAG);
  ok('the cabin lamps know how the eye adapts', want && have && want.slice(1).join() === have.slice(1).join(), want ? want.slice(1).join(' ') : 'the formula in FINISH_FRAG', have ? have.slice(1).join(' ') : 'not found');

  // --- the thing itself, running --------------------------------------------------------
  if (GAME) {
    const C = GAME.cockpit; await C.ready;
    ok('the game loaded the bake', !!C.baked, 'baked', C.bakeError ? C.bakeError.message : 'yes');
    ok('three draws', C.stats().drawCalls === 3, 3, C.stats().drawCalls);
    const st = C.state, ship = GAME.ship, cam = GAME.camera, keep = { ...st, contact: { ...st.contact } }, step = (n, l = false) => { for (let i = 0; i < n; i++) C.update(1 / 120, ship, cam, l); };
    const E = C.u.uEmit.value, U = C.u;
    Object.assign(st, { alarm: 0, power: 1, flicker: 0, hull: 1 }); step(400); const quiet = E[EMIT.ALARM].x, screens = E[EMIT.SCREENS].y, amber = E[EMIT.HOOD_C].y / E[EMIT.HOOD_C].x;
    ok('no alarm, no red', quiet < 1e-3, 0, f3(quiet));
    st.alarm = 1; let hi = 0, lo = 1e9; step(120); for (let i = 0; i < 240; i++) { step(1); hi = Math.max(hi, E[EMIT.ALARM].x); lo = Math.min(lo, E[EMIT.ALARM].x); }
    ok('the alarm floods the cabin and pulses, never quite out', hi > 100 && lo > 0 && hi > 2 * lo, 'swells', `${f3(lo)} .. ${f3(hi)}`);
    ok('and takes the amber lamps with it', E[EMIT.HOOD_C].y / E[EMIT.HOOD_C].x < amber * 0.5, `redder than ${f3(amber)}`, f3(E[EMIT.HOOD_C].y / E[EMIT.HOOD_C].x));
    st.alarm = 0; st.power = 0; step(600); ok('no power, no screens', E[EMIT.SCREENS].y < screens * 0.02 && E[EMIT.HOOD_C].x < 1 && U.uPower.value < 0.02, 'dark', `${f3(E[EMIT.SCREENS].y)}, hoods ${f3(E[EMIT.HOOD_C].x)}`);
    st.power = 1; step(600);
    // The recorder is late and wrong, but it is not random.
    st.contact.strength = 1; st.contact.bearing = 2.0; const T = C.recorder.trace; step(120); const early = T[0].y; step(120 * 14); let s = 0, c = 0, m = 0; for (const t of T) { s += Math.sin(t.x) * t.y; c += Math.cos(t.x) * t.y; m += t.y; }
    const err = Math.abs(Math.atan2(s, c) - 2.0) * 57.296;
    ok('a contact arrives late', early < 0.85, 'not at full strength after a second', f3(early)); ok('and roughly where it is', m > 2 && err < 25, 'within 25 degrees over ten seconds', `${err.toFixed(0)} deg`);
    const spread = Math.max(...T.map((t) => Math.abs(t.x - 2.0))) * 57.296; ok('but never exactly', spread > 3, 'scatter over 3 degrees', `${spread.toFixed(0)} deg`);
    // The same thing as the pilot sees it: a rise in the hull trace, at that bearing.
    { const w = C.recorder.wave, N = w.length; let top = 0; for (let i = 1; i < N; i++) if (w[i] > w[top]) top = i; const b = (top / (N - 1) * 2 - 1) * 180; ok('the hull trace rises where it is', Math.abs(b - 2.0 * 57.296) < 35 && w[top] > 0.3, 'a peak within 35 degrees of 115', `${b.toFixed(0)} deg, ${f3(w[top])} high`); }

    // The rear picture: off unless something is well behind and close, and it does not dither.
    const aft = (deg, strength, n = 420) => { st.contact.bearing = deg / 57.296; st.contact.strength = strength; step(n); return C.scopeWanted; };
    ok('no rear picture for what is on the beam', !aft(80, 1), false, C.scopeWanted);
    ok('nor for something faint astern', !aft(175, 0.25), false, C.scopeWanted);
    ok('it cuts over by itself for something close astern', aft(-170, 0.8) && U.uAft.value === 1, true, C.scopeWanted);
    ok('holds while that fades a little', aft(-170, 0.25) && aft(-100, 0.5), true, C.scopeWanted);
    ok('and gives the display back', !aft(-60, 0.8) && U.uAft.value === 0, false, C.scopeWanted);
    { let cuts = 0, was = C.scopeWanted; for (let i = 0; i < 1200; i++) { st.contact.bearing = (i % 2 ? 100 : 115) / 57.296; st.contact.strength = 0.3 + 0.1 * (i % 3); step(1); if (C.scopeWanted !== was) { cuts++; was = C.scopeWanted; } } ok('a contact on the line does not make it flap', cuts <= 1, 'one cut in ten seconds', cuts); }
    st.power = 0.1; st.contact.bearing = 3; st.contact.strength = 1; step(480); ok('no power, no rear picture', !C.scopeWanted, false, C.scopeWanted); st.power = 1;

    // The words are the ship's real state.
    Object.assign(st, { alarm: 0, power: 1, flicker: 0, hull: 1 }); st.contact.strength = 0; step(600, true); const a = U.uSay.value[0], b = U.uSay.value[1];
    ok('LAMPS says what the lamps are doing', a.z === SAY.ON, 'ON', a.z); step(60, false); ok('both ways', a.z === SAY.OFF, 'OFF', a.z);
    ok('the speed on the glass is the speed', Math.abs(U.uNum.value.x - Math.abs(ship.airspeed)) <= 1, ship.airspeed.toFixed(1), U.uNum.value.x);
    { const keepS = C.systems; C.systems = { scanState: 'charging' }; step(30); ok('SCAN follows the set', a.w === SAY.SCAN + 1, 'charging', a.w - SAY.SCAN); C.systems = keepS; }
    if (C.signature) { const v = C.signature.exposure().per; ok('six columns, in CHANNELS order', CHANNELS.every((k, i) => Math.abs(C.gauges[SIG_BASE + i] - v[k]) < 0.02), CHANNELS.map((k) => f3(v[k])).join(' '), CHANNELS.map((k, i) => f3(C.gauges[SIG_BASE + i])).join(' ')); }

    // Damage.
    const whole = E[EMIT.HOOD_R].x; ok('a sound ship has sound glass', U.uCrack.value.length() === 0, 0, f3(U.uCrack.value.length()));
    st.hull = 0.3; step(600); ok('a broken one does not', U.uCrack.value.z > 0.9 && U.uCrack.value.x > 0.5, 'right and left cracked', `${f3(U.uCrack.value.x)} ${f3(U.uCrack.value.y)} ${f3(U.uCrack.value.z)}`);
    ok('has lost a strip lamp', E[EMIT.HOOD_R].x < whole * 0.02, 'right hood out', f3(E[EMIT.HOOD_R].x)); ok('and says so', b.y === 2 && a.x === SAY.CRITICAL, 'critical', a.x);
    st.hull = 1; step(600);
    Object.assign(st, keep); st.contact.strength = 0; step(600);
    const g = C.gauges; ok('gauges are finite', Array.from(g).every(Number.isFinite), 'finite', Array.from(g).map((v) => +v.toFixed(2)).join(' '));
    Object.assign(st.contact, keep.contact);

    // The Listener carries the ship off after the cabin has had its update.
    ship.position.x += 1.5; GAME.loop.render(1); const left = C.object3D.position.distanceTo(ship.position); ship.position.x -= 1.5; C.seat(ship);
    ok('the cabin is drawn where the ship is', left < 1e-6, 'nowhere else, whatever moved it', f3(left));
  }
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}
