// The quality governor: does a slow machine get a way down, and nobody else?
//
// Headless. A machine here is a function from level to milliseconds a frame.

import { Quality, QUALITY_STEPS } from '../src/render/quality.js';

function play(costs, { seconds = 60, choose = null, pinned = null, hitch = 0 } = {}) {
  const sets = [];
  const clouds = { quality: 'high', setQuality(n) { this.quality = n; sets.push(n); } };
  const q = new Quality({ clouds, pinned });
  if (choose !== null) for (const n of [].concat(choose)) q.choose(QUALITY_STEPS.indexOf(n));
  for (let t = 0, i = 0; t < seconds; i++) { const ms = hitch && i % hitch === 0 ? 900 : costs[clouds.quality]; q.frame(ms); t += ms / 1000; }
  return { q, sets, level: clouds.quality };
}

export function run() {
  const results = [];
  const add = (name, ok, want, got) => results.push({ name, ok: !!ok, want: String(want), got: String(got) });
  const say = (r) => `${r.level} after [${r.sets.join(', ')}]`;

  const fast = play({ high: 9, medium: 6, low: 4 });
  add('a machine that keeps up is left alone', fast.level === 'high' && fast.sets.length === 0, 'high, no change', say(fast));
  const mid = play({ high: 30, medium: 15, low: 9 });
  add('one that does not is stepped down, and only as far as it needs', mid.level === 'medium' && mid.sets.length === 1, 'medium, one step', say(mid));
  const slow = play({ high: 90, medium: 55, low: 28 });
  add('a slow one goes to the bottom and stays', slow.level === 'low' && slow.sets.length === 2, 'low, two steps', say(slow));
  const crawl = play({ high: 1200, medium: 700, low: 300 }, { seconds: 120 });
  add('so does one that takes a second a frame', crawl.level === 'low', 'low', say(crawl));
  const capped = play({ high: 33.3, medium: 33.3, low: 33.3 });
  add('if the bottom is no faster the picture comes back', capped.level === 'high' && capped.q.level === 'high' && capped.sets.length === 3, 'down, down, and back to high', say(capped));
  const hitchy = play({ high: 11, medium: 8, low: 6 }, { hitch: 40 });
  add('a hitch is not a slow machine', hitchy.level === 'high', 'high', say(hitchy));

  const chosen = play({ high: 90, medium: 55, low: 28, ultra: 200 }, { choose: ['low', 'medium', 'high', 'ultra'] });
  add('a choice is kept, however slow, and passed-over levels are not compiled', chosen.level === 'ultra' && chosen.sets.length === 1, 'ultra, one change', say(chosen));
  const back = play({ high: 30, medium: 15, low: 9 }, { choose: 'auto' });
  add('choosing auto starts it again from the top', back.level === 'medium', 'medium', say(back));
  const pin = play({ high: 90, medium: 55, low: 28 }, { pinned: 'high', choose: 'low' });
  add('and a pinned one is not moved by anything', pin.level === 'high' && pin.sets.length === 0, 'high', say(pin));
  return { pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok), results };
}
