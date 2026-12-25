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

import { assemble, EMITTERS } from '../src/game/cockpit/model.js';
import { MATERIALS } from '../src/game/cockpit/materials.js';
import { split, unfilter, shBasis, LAYERS } from '../src/game/cockpit/transfer.js';
import { EYE, OPENINGS, STAR_FRAME, openingUniforms, CRT } from '../src/game/cockpit/layout.js';
import { ENV_GLSL } from '../src/render/shaders/frame.glsl.js';

const FILE = new URL('../assets/cockpit/transfer.bin', import.meta.url);
const f3 = (v) => (Number.isFinite(v) ? +v.toFixed(3) : v);

/** env_basis() out of the shader, as a function. Its body happens to be legal JavaScript. */
function glslBasis() {
  const m = /void env_basis\(vec3 n, out float Y\[9\]\) \{([\s\S]*?)\n\}/.exec(ENV_GLSL);
  if (!m) throw new Error('env_basis not found in ENV_GLSL');
  return new Function('n', 'Y', m[1] + '; return Y;');
}

/** Fraction of the picture that is window, by casting through the openings' own planes. */
function windowFraction(fov, only) {
  const ops = openingUniforms(), H = 90, W = 160, t = Math.tan(fov * Math.PI / 360); let n = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const d = [((i + 0.5) / W * 2 - 1) * t * 16 / 9, (1 - (j + 0.5) / H * 2) * t, -1];
    for (let k = 0; k < ops.length; k++) {
      if (only !== undefined && k !== only) continue;
      const w = ops[k], dn = d[0] * w.z[0] + d[1] * w.z[1] + d[2] * w.z[2]; if (dn >= 0) continue;
      const s = ((w.o[0] - EYE[0]) * w.z[0] + (w.o[1] - EYE[1]) * w.z[1] + (w.o[2] - EYE[2]) * w.z[2]) / dn; if (s <= 0) continue;
      const q = [0, 1, 2].map((c) => EYE[c] + d[c] * s - w.o[c]), a = q[0] * w.x[0] + q[1] * w.x[1] + q[2] * w.x[2], b = q[0] * w.y[0] + q[1] * w.y[1] + q[2] * w.y[2];
      // Anything below the coaming is hidden behind it.
      if (d[1] > -0.42 && w.e.every((e) => a * e[0] + b * e[1] + e[2] > 0)) { n++; break; }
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
    let top = 0, over = 0, n = 0, sky = 0, bounce = 0; const lamp = new Float64Array(EMITTERS), at = [[2, 2], [2, 3], [3, 3], [4, 3], [5, 0], [5, 1]];
    let port = 0, pn = 0, star = 0, sn = 0;
    for (const p of kit.patches) {
      if (p.layer !== 'surf') continue;
      for (let j = 0; j < p.ch; j++) for (let i = 0; i < p.cw; i++) {
        const id = lit(p, i, j), D = sq(0, 0, id) * S[0] / 0.282095, B = Math.max(sq(3, 0, id), sq(3, 1, id), sq(3, 2, id)) * S[1] / 0.282095;
        n++; sky += D; bounce += B; top = Math.max(top, D + B); if (D + B > 1.02) over++; at.forEach(([l, c], g) => { lamp[g] += sq(l, c, id); });
      }
      // Side walls only: patches whose first normal looks straight across the cabin.
      if (p.part === 0 && MATERIALS[p.mat].name === 'quilt' && Math.abs(p.N[0]) > 0.8) {
        let s = 0; for (let j = 0; j < p.ch; j++) for (let i = 0; i < p.cw; i++) s += (data[lit(p, i, j) * 4 + 3] / 255 * 2 - 1) * sq(0, 0, lit(p, i, j));
        if (p.N[0] > 0) { port += s; pn++; } else { star += s; sn++; }
      }
    }
    ok('nowhere receives more than the whole sky', over === 0, 'direct + bounced <= 1', `${f3(top)} at most`);
    ok('the cabin is a room: mostly shade, with light in it', sky / n > 0.03 && sky / n < 0.40, '3%..40% of the sky, on average', `${(sky / n * 100).toFixed(1)}% direct, ${(bounce / n * 100).toFixed(1)}% bounced`);
    ok('bounced light is there and is less than direct', bounce > 0 && bounce < sky, '0 < bounced < direct', f3(bounce / sky));
    ok('every emitter group reaches something', lamp.every((v) => v > 0), 'six non-zero groups', Array.from(lamp).map((v) => (v / n).toExponential(1)).join(' '));
    ok('port walls are lit from starboard, starboard walls from port', pn && sn && port > 0 && star < 0, 'x coefficient + / -', `${f3(port / pn)} / ${f3(star / sn)}`);
  }

  // --- the view -----------------------------------------------------------------------
  // The old cabin was a third of the screen in black panels. These are what it
  // left for the sky at 62 degrees, measured off a capture of it.
  const fwd = windowFraction(62, 0), all = windowFraction(62);
  ok('the windscreen is as big as it ever was', fwd >= 0.52, '>= 52% of the frame at 62 deg', `${(fwd * 100).toFixed(1)}%`);
  ok('there is more glass than there was', all >= 0.58, '>= 58% with the side lights', `${(all * 100).toFixed(1)}%`);
  {
    const d = [0, 1, 2].map((c) => CRT.f.o[c] - EYE[c]), l = Math.hypot(...d), face = -(d[0] * CRT.f.z[0] + d[1] * CRT.f.z[1] + d[2] * CRT.f.z[2]) / l;
    const up = (d[1] + CRT.hy) / -d[2], low = (d[1] - CRT.hy) / -d[2];
    ok('the rear monitor faces the pilot', face > 0.985, 'within 10 degrees', `${f3(Math.acos(Math.min(1, face)) * 57.296)} deg off`);
    ok('and is entirely in frame, below the view', up < -0.40 && low > -Math.tan(33.5 * Math.PI / 180), '-0.66 .. -0.40 of the picture at 67 deg', `${f3(low)} .. ${f3(up)}`);
  }
  const tris = model.surf.triangles + model.inst.triangles + model.glass.triangles;
  ok('triangle budget', tris < 250000, '< 250k', tris);
  ok('openings are convex and wind the right way', OPENINGS.every((o) => o.pts.every((p, i) => { const q = o.pts[(i + 1) % 4], r = o.pts[(i + 2) % 4]; return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) > 0; })), 'yes', 'checked');
  void STAR_FRAME;

  // --- the thing itself, running --------------------------------------------------------
  if (GAME) {
    const C = GAME.cockpit; await C.ready;
    ok('the game loaded the bake', !!C.baked, 'baked', C.bakeError ? C.bakeError.message : 'yes');
    ok('three draws', C.stats().drawCalls === 3, 3, C.stats().drawCalls);
    const st = C.state, ship = GAME.ship, cam = GAME.camera, keep = { ...st, contact: { ...st.contact } }, step = (n, l = false) => { for (let i = 0; i < n; i++) C.update(1 / 120, ship, cam, l); };
    const E = C.u.uEmit.value, U = C.u;
    Object.assign(st, { alarm: 0, power: 1, flicker: 0, hull: 1 }); step(240); const quiet = E[3].x, screens = E[1].x;
    ok('no alarm, no red', quiet < 1e-3, 0, f3(quiet));
    st.alarm = 1; let hi = 0, lo = 1e9; step(120); for (let i = 0; i < 240; i++) { step(1); hi = Math.max(hi, E[3].x); lo = Math.min(lo, E[3].x); }
    ok('the alarm floods the cabin and pulses, never quite out', hi > 100 && lo > 0 && hi > 2 * lo, 'swells', `${f3(lo)} .. ${f3(hi)}`);
    st.alarm = 0; st.power = 0; step(600); ok('no power, no screens', E[1].x < screens * 0.02 && U.uPower.value < 0.02, 'dark', f3(E[1].x));
    st.power = 1; step(600);
    // The recorder is late and wrong, but it is not random.
    st.contact.strength = 1; st.contact.bearing = 2.0; const T = C.recorder.trace; step(120); const early = T[0].y; step(120 * 14); let s = 0, c = 0, m = 0; for (const t of T) { s += Math.sin(t.x) * t.y; c += Math.cos(t.x) * t.y; m += t.y; }
    const err = Math.abs(Math.atan2(s, c) - 2.0) * 57.296;
    ok('a contact arrives late', early < 0.85, 'not at full strength after a second', f3(early)); ok('and roughly where it is', m > 2 && err < 25, 'within 25 degrees over ten seconds', `${err.toFixed(0)} deg`);
    const spread = Math.max(...T.map((t) => Math.abs(t.x - 2.0))) * 57.296; ok('but never exactly', spread > 3, 'scatter over 3 degrees', `${spread.toFixed(0)} deg`);
    Object.assign(st, keep); st.contact.strength = 0; step(600);
    const g = C.gauges; ok('gauges are finite', Array.from(g).every(Number.isFinite), 'finite', Array.from(g).map((v) => +v.toFixed(2)).join(' '));
    Object.assign(st.contact, keep.contact);
  }
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}
