// How much picture this machine is asked for.
//
// The presets were written with the clouds and nothing ever called them, so the
// game ran at `high` on everything, and a machine that could not keep up had no
// way down. Below 24 frames a second the fixed step cannot catch up either and
// the game plays in slow motion, so this is not only about how it looks.
//
// `auto` starts at high, or at low on a phone, and steps down while frames are
// slow. It never steps up: each step costs a shader compile, and a level that is
// right for a quiet sky is wrong for a busy one, so it would hunt for ever. If
// the bottom turns out no faster than the top, what is slow is not the picture (a
// capped display, a busy processor), and it puts the picture back.
//
// Slow is one thing and crawling is another. The first phone this was tried on
// ran `high` at 83 ms a frame, and its driver took the graphics away about four
// seconds in, just as the step down was due. So a crawl is acted on at once, and
// a level the graphics were lost at is not gone back to: see `lost`.

/** In the order Options shows them. A setting is stored as an index into this. */
export const QUALITY_STEPS = ['auto', 'lowest', 'low', 'medium', 'high', 'ultra'];

const DOWN = { ultra: 'high', high: 'medium', medium: 'low', low: 'lowest' };
/** The most of a dense display's pixels each level draws. */
const DPR = { lowest: 0.8, low: 1, medium: 1.25, high: 1.5, ultra: 1.5 };

const RANK = (name) => QUALITY_STEPS.indexOf(name);

export class Quality {
  /**
   * @param {object} o
   * @param {{setQuality(name:string):any, quality:string}} o.clouds
   * @param {string|null} [o.pinned] a level nothing may move
   * @param {string} [o.start] where `auto` begins
   * @param {string|null} [o.ceiling] the most this machine has been found to stand
   */
  constructor({ clouds, pinned = null, start = 'high', ceiling = null }) {
    this.clouds = clouds;
    this.pinned = pinned && DPR[pinned] ? pinned : null;
    this.cfg = { slowMs: 1000 / 46, crawlMs: 55, windowSec: 2.5, crawlSec: 0.5, minFrames: 6, settleSec: 1.5, debounceSec: 0.4, gain: 0.92 };
    this.choice = 'auto';
    this.start = start;
    this.ceiling = ceiling && DPR[ceiling] ? ceiling : null;
    this.level = clouds.quality;
    this._want = null; this._wait = 0;
    this._restart();
    this._set(this.pinned || this._top);
    if (this.pinned) this.choice = this.pinned;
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
      // Somebody who asks for a level by name gets it, ceiling or no.
      this._set(this.choice === 'auto' ? this._top : this.choice);
      return;
    }
    if (this.choice !== 'auto' || this._done) return;
    if (this._settle > 0) { this._settle -= sec; return; }
    this._times.push(ms); this._sum += sec;
    // Every frame of it over the line, so that a hitch is not a crawl.
    const crawl = this._sum >= c.crawlSec && this._times.length >= c.minFrames && Math.min(...this._times) > c.crawlMs;
    if (!crawl && (this._sum < c.windowSec || this._times.length < c.minFrames)) return;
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

  /**
   * The browser took the graphics away at this level. Go one below it, and say
   * which that is, so that the next visit can begin there.
   */
  lost() {
    this.ceiling = DOWN[this.level] || this.level;
    this.choice = 'auto'; this._want = null;
    this._restart();
    if (!this.pinned) this._set(this.ceiling);
    return this.ceiling;
  }

  _restart() {
    this._times = []; this._sum = 0; this._settle = this.cfg.settleSec;
    this._first = null; this._done = false;
    this._top = this.ceiling && RANK(this.ceiling) < RANK(this.start) ? this.ceiling : this.start;
  }

  _set(name) {
    this._settle = this.cfg.settleSec;
    if (name === this.level) return;
    this.level = name;
    this.clouds.setQuality(name);
  }
}
