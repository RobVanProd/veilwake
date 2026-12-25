// How much picture this machine is asked for.
//
// The presets were written with the clouds and nothing ever called them, so the
// game ran at `high` on everything, and a machine that could not keep up had no
// way down. Below 24 frames a second the fixed step cannot catch up either and
// the game plays in slow motion, so this is not only about how it looks.
//
// `auto` starts at high and steps down while frames are slow. It never steps up:
// each step costs a shader compile, and a level that is right for a quiet sky is
// wrong for a busy one, so it would hunt for ever. If the bottom turns out no
// faster than the top, what is slow is not the picture (a capped display, a busy
// processor), and it puts the picture back.

/** In the order Options shows them. A setting is stored as an index into this. */
export const QUALITY_STEPS = ['auto', 'low', 'medium', 'high', 'ultra'];

const DOWN = { ultra: 'high', high: 'medium', medium: 'low' };
/** The most of a dense display's pixels each level draws. */
const DPR = { low: 1, medium: 1.25, high: 1.5, ultra: 1.5 };

export class Quality {
  /** @param {{clouds: {setQuality(name:string):any, quality:string}, pinned?: string|null}} o */
  constructor({ clouds, pinned = null }) {
    this.clouds = clouds;
    this.pinned = pinned && DPR[pinned] ? pinned : null;
    this.cfg = { slowMs: 1000 / 46, windowSec: 2.5, minFrames: 6, settleSec: 1.5, debounceSec: 0.4, gain: 0.92 };
    this.choice = 'auto';
    this.level = clouds.quality;
    this._want = null; this._wait = 0;
    this._restart();
    if (this.pinned) { this.choice = this.pinned; this._set(this.pinned); }
  }

  get maxDpr() { return DPR[this.level]; }

  /** From the menu. Not at once: a slider passes through the levels between, and
   *  each of those would be a compile. */
  choose(index) {
    if (this.pinned) return;
    const name = QUALITY_STEPS[Math.max(0, Math.min(QUALITY_STEPS.length - 1, Math.round(index)))];
    if (name === this.choice && this._want === null) return;
    this._want = name; this._wait = this.cfg.debounceSec;
  }

  /** Once per frame actually shown, with how long it was since the last. */
  frame(ms) {
    const c = this.cfg, sec = ms / 1000;
    if (this._want !== null) {
      if ((this._wait -= sec) > 0) return;
      this.choice = this._want; this._want = null;
      this._restart();
      this._set(this.choice === 'auto' ? 'high' : this.choice);
      return;
    }
    if (this.choice !== 'auto' || this._done) return;
    if (this._settle > 0) { this._settle -= sec; return; }
    this._times.push(ms); this._sum += sec;
    if (this._sum < c.windowSec || this._times.length < c.minFrames) return;
    // The median, so that one gap, a hitch or a tab left in the background, says
    // nothing about the picture.
    const median = this._times.sort((a, b) => a - b)[this._times.length >> 1];
    this._times = []; this._sum = 0;
    if (this._first === null) this._first = median;
    if (median <= c.slowMs) { this._first = null; this._top = this.level; return; }
    if (DOWN[this.level]) { this._set(DOWN[this.level]); return; }
    this._done = true;
    if (median > this._first * c.gain) this._set(this._top);
  }

  _restart() {
    this._times = []; this._sum = 0; this._settle = this.cfg.settleSec;
    this._first = null; this._top = 'high'; this._done = false;
  }

  _set(name) {
    this._settle = this.cfg.settleSec;
    if (name === this.level) return;
    this.level = name;
    this.clouds.setQuality(name);
  }
}
