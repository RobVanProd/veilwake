// When the browser takes the graphics away.
//
// It can, at any moment: a phone's driver gives up on a frame that is too heavy,
// the tab is put to sleep, a card is unplugged. The canvas goes blank and stays
// blank, and without this the game carries on behind it: the first phone this was
// played on showed a white page with the clock still running, and whatever is out
// there does not wait.
//
// So: stop the clock, ask for the graphics back, and when they come go on from
// the same moment at a lower level. If they do not come, or go again straight
// away, say so in words, with one thing to press. The level is remembered, so a
// machine loses its graphics to a picture once and not every time it visits.

import { installStyles, installTokens } from './hud.js';

const KEY = 'veilwake.graphics.v1';

/** The level this machine was last knocked down to, or null. */
export function rememberedCeiling() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null')?.ceiling ?? null; } catch { return null; }
}
function remember(note) {
  try { localStorage.setItem(KEY, JSON.stringify(note)); } catch { /* it will be found out again */ }
}

const CSS = `
.vw-lifeline {
  position: fixed; inset: 0; z-index: 90; display: none; background: #03050a;
  flex-direction: column; align-items: center; justify-content: center; gap: 1.1rem;
  padding: 6vh 8vw; text-align: center;
}
.vw-lifeline.on { display: flex; }
.vw-lifeline h2 {
  margin: 0; font: 500 clamp(12px, 1.6vw, 18px)/1.4 var(--vw-face);
  letter-spacing: .42em; text-indent: .42em; text-transform: uppercase; color: var(--vw-amber);
}
.vw-lifeline p { margin: 0; max-width: 32rem; font: 400 italic clamp(13px, 1.5vw, 17px)/1.6 var(--vw-voice); color: var(--vw-blue); }
.vw-lifeline button {
  min-height: 48px; padding: 0 2.2em; cursor: pointer; background: transparent; color: var(--vw-amber);
  border: 1px solid var(--vw-amber-dim); font: 500 13px/1 var(--vw-face); letter-spacing: .3em; text-indent: .3em; text-transform: uppercase;
}
.vw-lifeline small { font: 400 10px/1.6 var(--vw-face); color: var(--vw-blue-dim); white-space: pre-wrap; -webkit-user-select: text; user-select: text; }
`;

export class Lifeline {
  /**
   * @param {object} o
   * @param {HTMLCanvasElement} o.canvas
   * @param {import('../core/loop.js').Loop} o.loop
   * @param {import('../render/quality.js').Quality} o.quality
   * @param {() => void} o.onRestored everything on the card is gone; rebuild it
   * @param {() => void} [o.onLost]
   * @param {() => string} [o.describe] a line about the machine, for a screenshot
   * @param {number} [o.patienceMs] how long to wait before asking the player
   * @param {number} [o.againMs] a second loss inside this is not worth a third try
   */
  constructor({ canvas, loop, quality, onRestored, onLost = () => {}, describe = () => '', patienceMs = 5000, againMs = 20000, reload = () => location.reload(), hidden = () => document.hidden }) {
    installTokens(); installStyles('vw-lifeline-css', CSS);
    Object.assign(this, { loop, quality, onRestored, onLost, describe, patienceMs, againMs, hidden });
    this.losses = 0; this._at = -Infinity; this._timer = 0; this._wasRunning = false;
    this.el = document.createElement('div'); this.el.className = 'vw-lifeline';
    const make = (tag) => this.el.appendChild(document.createElement(tag));
    this.head = make('h2'); this.text = make('p'); this.button = make('button'); this.small = make('small');
    this.button.textContent = 'start again'; this.button.addEventListener('click', reload);
    document.body.appendChild(this.el);
    canvas.addEventListener('webglcontextlost', (e) => this._lost(e));
    canvas.addEventListener('webglcontextrestored', () => this._restored());
  }

  _lost(e) {
    // Without this the browser does not offer them back.
    e.preventDefault();
    const now = performance.now(), again = now - this._at < this.againMs, was = this.quality.level;
    this.losses++; this._at = now;
    this._wasRunning = this._wasRunning || this.loop.running; this.loop.stop();
    this.note = `${was}  ${canvasSize(e.target)}  t ${this.loop.simTime.toFixed(1)}s  loss ${this.losses}${e.statusMessage ? '  ' + e.statusMessage : ''}`;
    clearTimeout(this._timer);
    // Taken while nobody was looking is a machine going to sleep, and says nothing
    // about the picture.
    if (!this.hidden()) {
      const ceiling = this.quality.lost();
      this.onLost();
      remember({ ceiling, was });
    }
    if (again) { this._giveUp(); return; }
    this._say('no picture', 'The graphics cut out. Bringing them back.', false);
    this._timer = setTimeout(() => this._giveUp(), this.patienceMs);
  }

  _restored() {
    if (this._gaveUp) return;
    clearTimeout(this._timer);
    this.onRestored();
    this.el.classList.remove('on');
    if (this._wasRunning) this.loop.start();
    this._wasRunning = false;
  }

  _giveUp() {
    this._gaveUp = true;
    this._say('no picture', 'This device could not keep the graphics running. Starting again will use a lighter picture.', true);
  }

  _say(head, text, ask) {
    this.head.textContent = head; this.text.textContent = text;
    this.button.style.display = ask ? '' : 'none';
    this.small.textContent = ask ? `${this.note}\n${this.describe()}` : '';
    this.el.classList.add('on');
  }
}

const canvasSize = (c) => (c && c.width ? `${c.width}x${c.height}` : '');
