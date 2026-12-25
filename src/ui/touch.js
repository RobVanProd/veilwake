// Flying with two thumbs.
//
// The left thumb is the stick. It has a place to rest but not a place it must
// be: wherever it lands on that side is the centre, because nobody looks down
// for a control while something is behind them. The right thumb has the throttle,
// which stays where it is put, since choosing a speed and living with it is the
// game; and the switches, inboard of it, within reach without letting go.
//
// Everything keeps to the edges. The three displays are in the lower middle of
// the frame and are the only instruments there are, so nothing may sit on them.
//
// There is no roll. She banks into a turn by herself and levels out of it, and a
// fourth thing for two thumbs to do buys nothing that is needed to get across.

import { installStyles, installTokens } from './hud.js';
import { clamp, clamp01 } from '../core/math.js';

const CSS = `
.vw-touch { z-index: 35; opacity: 0; visibility: hidden; transition: opacity var(--vw-quick) ease, visibility 0s var(--vw-quick); font-family: var(--vw-face);
  --stick: clamp(96px, 36vh, 150px); --key: clamp(42px, 14vh, 56px);
  --l: max(18px, env(safe-area-inset-left)); --r: max(16px, env(safe-area-inset-right)); --b: max(16px, env(safe-area-inset-bottom)); }
.vw-touch.on { opacity: 1; visibility: visible; transition: opacity var(--vw-quick) ease; }
.vw-touch * { touch-action: none; -webkit-tap-highlight-color: transparent; }
.vw-touch.on .vw-t-zone, .vw-touch.on .vw-t-power, .vw-touch.on button { pointer-events: auto; }
.vw-t-zone { position: absolute; left: 0; bottom: 0; width: 42%; top: 22%; }
.vw-t-stick { position: absolute; left: var(--l); bottom: var(--b); width: var(--stick); height: var(--stick); box-sizing: border-box;
  border: 1px solid rgba(147,169,194,.38); border-radius: 50%; background: radial-gradient(circle, rgba(3,5,10,.10) 0%, rgba(3,5,10,.42) 100%); pointer-events: none; }
.vw-t-nub { position: absolute; left: 50%; top: 50%; width: 42%; height: 42%; margin: -21% 0 0 -21%; box-sizing: border-box;
  border: 1px solid var(--vw-amber-dim); border-radius: 50%; background: rgba(12,18,28,.62); }
.vw-t-stick.held { border-color: var(--vw-amber-dim); }
.vw-t-stick.held .vw-t-nub { border-color: var(--vw-amber); }
.vw-t-power { position: absolute; right: var(--r); bottom: var(--b); width: 52px; height: clamp(142px, 50vh, 230px); }
.vw-t-track { position: absolute; left: 14px; right: 6px; top: 0; bottom: 17px; border: 1px solid rgba(147,169,194,.38); background: rgba(3,5,10,.42); }
.vw-t-fill { position: absolute; left: 2px; right: 2px; bottom: 2px; height: 0; background: rgba(232,180,106,.34); border-top: 2px solid var(--vw-amber); box-sizing: border-box; }
.vw-t-name { position: absolute; left: 0; right: -8px; bottom: 0; text-align: center; font-size: 9px; line-height: 12px; letter-spacing: .14em; color: var(--vw-blue); text-transform: uppercase; text-shadow: 0 0 8px #000; }
.vw-t-keys { position: absolute; right: calc(var(--r) + 56px); bottom: var(--b); display: grid; grid-template-columns: repeat(2, calc(var(--key) * 1.22)); grid-template-rows: var(--key) var(--key) calc(var(--key) * 1.75); gap: 7px; }
.vw-touch button { appearance: none; margin: 0; padding: 0; border: 1px solid rgba(147,169,194,.38); border-radius: 3px; background: rgba(3,5,10,.46); color: var(--vw-blue);
  font: 500 9.5px/1.2 var(--vw-face); letter-spacing: .1em; text-transform: uppercase; text-shadow: 0 0 8px #000; }
.vw-touch button.lit { border-color: var(--vw-amber); color: var(--vw-amber); background: rgba(60,38,12,.52); }
.vw-touch button.spent { opacity: .38; }
/* Outboard only: under the other column is the corner of the third display. */
.vw-touch .vw-t-boost { grid-column: 2; }
.vw-touch .vw-t-pause { position: absolute; right: var(--r); top: max(12px, env(safe-area-inset-top)); width: 46px; height: 42px; letter-spacing: .3em; text-indent: .3em; font-size: 12px; }

/* A tablet is held by its middle, and shows more of the panel below it. */
@media (max-aspect-ratio: 16/10) { .vw-touch { --b: 35.5vh; } }

.vw-turn { position: fixed; left: 0; right: 0; top: 14vh; z-index: 75; display: none; pointer-events: none; text-align: center;
  font: 500 12px/1.6 var(--vw-face); letter-spacing: .22em; text-transform: uppercase; color: var(--vw-amber); text-shadow: 0 0 12px #000; }
@media (orientation: portrait) { .vw-turn.on { display: block; } }
`;

/** Out to here the thumb is resting, and past it the ship answers. */
const DEAD = 0.10;
/** Above one, so that small corrections are small. */
const CURVE = 1.35;

export class Touch {
  /**
   * @param {object} o
   * @param {import('../game/controls.js').Controls} o.controls
   * @param {boolean} o.handheld nothing else to fly it with: be there from the start
   * @param {() => boolean} o.isFlying is there anything to control just now
   * @param {() => void} o.onPause
   * @param {() => {shock:number, buoys:number, energy:number}} [o.sense]
   */
  constructor({ controls, handheld, isFlying, onPause, sense = null, parent = document.body }) {
    installTokens(); installStyles('vw-touch-css', CSS);
    Object.assign(this, { controls, handheld, isFlying, onPause, sense });
    /** A finger is how this is being played. */
    this.inUse = handheld;
    this.state = controls.touch = { active: false, x: 0, y: 0, boost: false };
    if (handheld) controls.lastDevice = 'touch';

    const el = (cls, tag = 'div', into = this.el) => { const e = document.createElement(tag); e.className = cls; if (into) into.appendChild(e); return e; };
    this.el = el('vw-layer vw-touch', 'div', null);
    this.zone = el('vw-t-zone'); this.stick = el('vw-t-stick'); this.nub = el('vw-t-nub', 'div', this.stick);
    this.power = el('vw-t-power'); this.fill = el('vw-t-fill', 'div', el('vw-t-track', 'div', this.power));
    this.track = this.fill.parentNode; el('vw-t-name', 'div', this.power).textContent = 'power';
    const keys = el('vw-t-keys');
    const key = (cls, text, down, up = null) => {
      const b = el(cls, 'button', keys); b.type = 'button'; b.textContent = text;
      this._hold(b, down, up); return b;
    };
    this.scan = key('vw-t-scan', 'scan', () => { controls.scanRequested = true; });
    this.lamps = key('vw-t-lamps', 'lamps', () => { controls.lightsOn = !controls.lightsOn; controls.lightsToggled = true; });
    this.buoy = key('vw-t-buoy', 'buoy', () => { controls.buoyRequested = true; });
    this.cut = key('vw-t-cut', 'cut engines', () => { controls.cutEngines = !controls.cutEngines; });
    this.boost = key('vw-t-boost', 'boost', () => { this.state.boost = true; }, () => { this.state.boost = false; });
    this.pause = el('vw-t-pause', 'button'); this.pause.type = 'button'; this.pause.textContent = 'II'; this.pause.setAttribute('aria-label', 'pause');
    // On the way up: it opens a menu, and the rest of this touch would land on it.
    this.pause.addEventListener('click', () => { this.release(); this.onPause(); });
    parent.appendChild(this.el);
    this.turn = el('vw-turn', 'div', null); this.turn.textContent = 'turn the phone sideways'; if (handheld) this.turn.classList.add('on'); parent.appendChild(this.turn);

    this._stick(); this._power();
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !this.inUse) this.inUse = true; }, true);
    addEventListener('keydown', () => { if (!handheld) this.inUse = false; }, true);
    // A phone call must not get you eaten.
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.inUse && this.isFlying()) { this.release(); this.onPause(); } });

    this._shock = 0; this._tick = this._tick.bind(this); requestAnimationFrame(this._tick);
  }

  /** One finger on one thing, until it is lifted, wherever it wanders. */
  _hold(el, down, up, move = null) {
    let id = null;
    const end = (e) => { if (e.pointerId !== id) return; id = null; el.classList.remove('held'); if (up) up(e); };
    el.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId; e.preventDefault(); this.controls.lastDevice = 'touch';
      try { el.setPointerCapture(id); } catch { /* it is gone already */ }
      el.classList.add('held'); down(e);
    });
    if (move) el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
    (this._holds || (this._holds = [])).push(() => { if (id !== null) end({ pointerId: id }); });
  }

  _stick() {
    let cx = 0, cy = 0, r = 1; const s = this.state;
    const to = (e) => {
      let x = (e.clientX - cx) / r, y = (e.clientY - cy) / r; const l = Math.hypot(x, y), k = l > 1 ? 1 / l : 1; x *= k; y *= k;
      this.nub.style.transform = `translate(${(x * r).toFixed(1)}px, ${(y * r).toFixed(1)}px)`;
      const m = Math.min(l, 1), out = m <= DEAD ? 0 : ((m - DEAD) / (1 - DEAD)) ** CURVE / m;
      s.x = clamp(x * out, -1, 1); s.y = clamp(y * out, -1, 1);
    };
    this._hold(this.zone, (e) => {
      const b = this.stick.getBoundingClientRect(), z = this.el.getBoundingClientRect(); r = b.width * 0.40;
      // The ring comes to the thumb, but never so far that it hangs off the glass.
      cx = clamp(e.clientX, b.width / 2 + 4, z.width * 0.42); cy = clamp(e.clientY, b.height / 2 + 4, z.height - b.height / 2 - 4);
      this.stick.style.transform = `translate(${cx - (b.left + b.width / 2)}px, ${cy - (b.top + b.height / 2)}px)`;
      this.stick.classList.add('held'); s.active = true; to(e);
    }, () => {
      s.active = false; s.x = s.y = 0; this.stick.style.transform = this.nub.style.transform = ''; this.stick.classList.remove('held');
    }, to);
  }

  _power() {
    const to = (e) => {
      const b = this.track.getBoundingClientRect(); const v = clamp01((b.bottom - e.clientY) / b.height);
      // The ends are easy to find: they are the two settings that matter most.
      this.controls.throttle = v < 0.05 ? 0 : v > 0.95 ? 1 : v;
      if (this.controls.cutEngines && v > 0.05) this.controls.cutEngines = false;
    };
    this._hold(this.power, to, null, to);
  }

  /** Let go of everything, whatever the fingers are doing. */
  release() { for (const f of this._holds) f(); }

  /** From a tap, or the browser says no. */
  goFullscreen() {
    const d = document.documentElement;
    if (!this.handheld || document.fullscreenElement || !d.requestFullscreen) return;
    d.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape')).catch(() => { /* it plays in a window too */ });
  }

  _tick() {
    requestAnimationFrame(this._tick);
    const on = this.inUse && this.isFlying(), c = this.controls;
    if (on !== this._on) { this._on = on; this.el.classList.toggle('on', on); if (!on) this.release(); }
    if (!on) return;
    const now = this.sense ? this.sense() : { shock: 0, buoys: 1, energy: 1 };
    const paint = [Math.round((c.cutEngines ? 0 : c.throttle) * 100), +c.lightsOn, +c.cutEngines, +this.state.boost, now.buoys, +(now.energy < 0.05)].join();
    if (paint !== this._paint) {
      this._paint = paint;
      this.fill.style.height = `calc(${(c.cutEngines ? 0 : c.throttle) * 100}% - ${((c.cutEngines ? 0 : c.throttle) * 4).toFixed(1)}px)`;
      this.lamps.classList.toggle('lit', c.lightsOn); this.cut.classList.toggle('lit', c.cutEngines); this.boost.classList.toggle('lit', this.state.boost);
      this.boost.classList.toggle('spent', now.energy < 0.05);
      this.buoy.textContent = `buoy ${now.buoys}`; this.buoy.classList.toggle('spent', now.buoys < 1);
    }
    if (now.shock > this._shock + 0.25 && navigator.vibrate) { try { navigator.vibrate(Math.round(40 + 180 * now.shock)); } catch { /* not allowed yet */ } }
    this._shock = now.shock;
  }
}
