// Two thumbs, and what happens when the graphics go.
//
// `run` needs a document and no graphics: it puts the real controls on the page
// and pokes them with real pointer events. `runLive` takes the graphics away from
// the running game, the way a phone's driver did, and gives them back.

import { Controls } from '../src/game/controls.js';
import { Touch } from '../src/ui/touch.js';
import { Lifeline, rememberedCeiling } from '../src/ui/lifeline.js';
import { promptFor } from '../src/ui/hud.js';

const KEY = 'veilwake.graphics.v1';
const close = (a, b, e = 0.02) => Math.abs(a - b) <= e;

function poke(el, type, id, x, y) {
  el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
}
const middle = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };

export function run() {
  const results = [];
  const add = (name, ok, want, got) => results.push({ name, ok: !!ok, want: String(want), got: String(got) });

  const input = { held: () => false, wasPressed: () => false };
  const c = new Controls(input); let paused = 0;
  const t = new Touch({ controls: c, handheld: true, isFlying: () => true, onPause: () => { paused++; } });
  t.el.classList.add('on');
  try {
    // A thumb lands somewhere that is not the ring, and does not steer by landing.
    const z = t.zone.getBoundingClientRect(), x = z.left + z.width * 0.6, y = z.top + z.height * 0.5, r = t.stick.getBoundingClientRect().width * 0.4;
    poke(t.zone, 'pointerdown', 1, x, y);
    add('where the thumb lands is the centre', t.state.active && t.state.x === 0 && t.state.y === 0, 'held, 0, 0', `${t.state.active}, ${t.state.x}, ${t.state.y}`);
    poke(t.zone, 'pointermove', 1, x + r * 0.08, y); const rest = t.state.x;
    poke(t.zone, 'pointermove', 1, x + r * 0.5, y); const half = t.state.x;
    poke(t.zone, 'pointermove', 1, x + r * 4, y); const full = t.state.x;
    add('a resting thumb is still, half is less than half, and past the ring is full', rest === 0 && half > 0.2 && half < 0.5 && close(full, 1), '0, 0.2 to 0.5, 1', [rest, half, full].map((v) => v.toFixed(2)).join(', '));

    // The other thumb, at the same time.
    const p = t.track.getBoundingClientRect();
    c.cutEngines = true;
    poke(t.power, 'pointerdown', 2, p.left + 5, p.bottom - p.height * 0.6);
    add('the throttle goes where it is touched, with the stick still held', close(c.throttle, 0.6) && t.state.active && close(t.state.x, 1), '0.60, stick held', `${c.throttle.toFixed(2)}, ${t.state.active}`);
    add('and wakes the engines', c.cutEngines === false, 'false', c.cutEngines);
    poke(t.power, 'pointerup', 2, p.left + 5, p.bottom - p.height * 0.6);
    poke(t.zone, 'pointerup', 1, x, y);
    add('let go: she flies straight, and keeps her speed', !t.state.active && t.state.x === 0 && close(c.throttle, 0.6), 'centred, 0.60', `${t.state.x}, ${c.throttle.toFixed(2)}`);

    const tap = (el) => { const m = middle(el); poke(el, 'pointerdown', 7, ...m); poke(el, 'pointerup', 7, ...m); };
    tap(t.lamps); tap(t.scan); tap(t.buoy); tap(t.cut);
    const e = c.consumeEdges();
    add('each switch throws the thing it names', c.lightsOn && e.lights && e.scan && e.buoy && c.cutEngines, 'lamps, scan, buoy, engines', `${c.lightsOn}, ${e.scan}, ${e.buoy}, ${c.cutEngines}`);
    c.cutEngines = false;
    const ship = { input: {} }; poke(t.boost, 'pointerdown', 3, ...middle(t.boost)); c.applyTo(ship); const held = ship.input.boost; poke(t.boost, 'pointercancel', 3, 0, 0); c.applyTo(ship);
    add('boost is for as long as it is held, even if the browser takes the finger', held === true && ship.input.boost === false, 'true, false', `${held}, ${ship.input.boost}`);

    poke(t.zone, 'pointerdown', 4, x, y); poke(t.zone, 'pointermove', 4, x - r, y); t.pause.click();
    add('pausing lets go of everything', paused === 1 && !t.state.active && t.state.x === 0, 'paused, centred', `${paused}, ${t.state.x}`);
  } finally { t.el.remove(); t.turn.remove(); t.isFlying = () => false; }

  add('no key is named to somebody with no keys', promptFor('CUT ENGINES — Z', 'touch') === 'CUT ENGINES' && promptFor('CUT ENGINES — Z', 'gamepad') === 'CUT ENGINES — L3' && promptFor('CUT ENGINES — Z', 'keyboard') === 'CUT ENGINES — Z', 'the words, L3, Z', ['touch', 'gamepad', 'keyboard'].map((d) => promptFor('CUT ENGINES — Z', d)).join(' / '));

  // --- the graphics ----------------------------------------------------------
  let kept = null; try { kept = localStorage.getItem(KEY); } catch { /* no storage here */ }
  const canvas = document.createElement('canvas');
  const loop = { running: true, simTime: 12, stop() { this.running = false; }, start() { this.running = true; } };
  const quality = { level: 'low', lost() { this.level = 'lowest'; return this.level; } };
  let rebuilt = 0, reloaded = 0, asleep = false;
  const life = new Lifeline({ canvas, loop, quality, onRestored: () => { rebuilt++; }, describe: () => 'a card', patienceMs: 1e6, reload: () => { reloaded++; }, againMs: 1000, hidden: () => asleep });
  try {
    const lose = () => { const ev = new Event('webglcontextlost', { cancelable: true }); canvas.dispatchEvent(ev); return ev; };
    const asks = () => life.el.classList.contains('on') && life.button.style.display !== 'none';
    try { localStorage.removeItem(KEY); } catch { /* as above */ }
    asleep = true; lose(); canvas.dispatchEvent(new Event('webglcontextrestored')); asleep = false;
    add('a machine that went to sleep is not marked down for it', quality.level === 'low' && rememberedCeiling() === null && loop.running, 'low, nothing remembered, running', `${quality.level}, ${rememberedCeiling()}, ${loop.running}`);
    rebuilt = 0; life._at = -Infinity;

    const ev = lose();
    add('the clock stops, and the browser is asked for them back', !loop.running && ev.defaultPrevented && life.el.classList.contains('on') && !asks(), 'stopped, asked, told', `${!loop.running}, ${ev.defaultPrevented}`);
    add('and the level is remembered', rememberedCeiling() === 'lowest', 'lowest', rememberedCeiling());
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    add('they come back: rebuilt, and flying', rebuilt === 1 && loop.running && !life.el.classList.contains('on'), 'rebuilt once, running', `${rebuilt}, ${loop.running}`);
    lose();
    add('gone again at once: it asks, and says what it knows', asks() && /lowest/.test(life.small.textContent) && /a card/.test(life.small.textContent), 'a button, the level, the card', life.small.textContent.replace(/\n/g, ' | '));
    canvas.dispatchEvent(new Event('webglcontextrestored')); life.button.click();
    add('and then waits to be told', !loop.running && reloaded === 1, 'still stopped, one press', `${loop.running}, ${reloaded}`);
  } finally { life.el.remove(); try { if (kept === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, kept); } catch { /* as above */ } }

  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}

/** @param {any} GAME the running game. Nothing that needs it can come after. */
export async function runLive(GAME) {
  const results = [];
  const add = (name, ok, want, got) => results.push({ name, ok: !!ok, want: String(want), got: String(got) });
  const { renderer, loop, quality, clouds, lifeline, cockpit } = GAME, gl = renderer.getContext(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms = 8000) => { const end = performance.now() + ms; while (!f() && performance.now() < end) await wait(30); return !!f(); };
  let kept = null; try { kept = localStorage.getItem(KEY); } catch { /* no storage here */ }
  loop.stop();
  const to = (name) => { quality.level = name; clouds.setQuality(name); };
  const look = () => {
    for (let i = 0; i < 3; i++) { clouds.pipeline._frame = 0; loop.render(1, 0); }
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px;
  };
  const apart = (a, b) => { if (a.length !== b.length) return 255; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
  const mean = (a) => { let s = 0; for (const v of a) s += v; return s / a.length; };

  to('lowest');
  const lite = look(); const lit = clouds.preset.lite; clouds.preset.lite = false; const full = look(); clouds.preset.lite = lit;
  add('the cheap cabin is the same cabin', apart(lite, full) < 6 && Math.abs(mean(lite) / mean(full) - 1) < 0.08, 'under 6 of 255 apart, as bright to 8%', `${apart(lite, full).toFixed(2)}, ${((mean(lite) / mean(full) - 1) * 100).toFixed(1)}%`);

  const before = look(), t0 = loop.simTime, card = gl.getExtension('WEBGL_lose_context');
  if (!card) { add('this browser can rehearse it', false, 'WEBGL_lose_context', 'missing'); return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results }; }
  loop.start(); card.loseContext();
  await until(() => gl.isContextLost() && !loop.running); const t1 = loop.simTime; await wait(400);
  add('nothing happens to a pilot who cannot see', !loop.running && loop.simTime === t1 && lifeline.el.classList.contains('on'), 'stopped, and told why', `${loop.running}, moved ${loop.simTime - t1} s`);
  card.restoreContext();
  await until(() => !gl.isContextLost() && !lifeline.el.classList.contains('on')); loop.stop();
  while (gl.getError() !== gl.NO_ERROR) { /* whatever was in flight when it went */ }
  const flown = loop.simTime - t0;
  const after = look();
  add('it comes back to the same flight', !gl.isContextLost() && flown < 1 && Math.abs(mean(after) / mean(before) - 1) < 0.1, 'under a second on, as bright to 10%', `${flown.toFixed(2)} s on, ${((mean(after) / mean(before) - 1) * 100).toFixed(1)}%`);
  add('and draws without complaint', gl.getError() === gl.NO_ERROR && cockpit.lite, 'no error', gl.getError());
  const agree = await clouds.verifyAgreement(renderer);
  add('through the same clouds', agree.ok, 'the picture and the simulation agree', agree.maxAbsError);
  try { if (kept === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, kept); } catch { /* as above */ }
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}
