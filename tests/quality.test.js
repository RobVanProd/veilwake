// The quality governor: does a slow machine get a way down, and nobody else?
//
// Headless. A machine here is a function from level to milliseconds a frame.

import { Quality, QUALITY_STEPS } from '../src/render/quality.js';

function play(costs, { seconds = 60, choose = null, pinned = null, hitch = 0, start = 'high', ceiling = null } = {}) {
  const sets = [];
  const clouds = { quality: 'high', setQuality(n) { this.quality = n; sets.push(n); } };
  const q = new Quality({ clouds, pinned, start, ceiling });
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
  const slow = play({ high: 90, medium: 55, low: 40, lowest: 28 });
  add('a slow one goes to the bottom and stays', slow.level === 'lowest' && slow.sets.length === 3, 'lowest, three steps', say(slow));
  const crawl = play({ high: 1200, medium: 700, low: 300, lowest: 200 }, { seconds: 120 });
  add('so does one that takes a second a frame', crawl.level === 'lowest', 'lowest', say(crawl));
  const capped = play({ high: 33.3, medium: 33.3, low: 33.3, lowest: 33.3 });
  add('if the bottom is no faster the picture comes back', capped.level === 'high' && capped.q.level === 'high' && capped.sets.length === 4, 'down three times, and back to high', say(capped));

  // The first phone: 83 ms a frame at high, and the graphics gone after about four seconds.
  const down = (ms) => { const r = play({ high: ms, medium: 20, low: 15, lowest: 9 }, { seconds: 0 }); let t = 0; while (r.q.level === 'high' && t < 30) { r.q.frame(ms); t += ms / 1000; } return t; };
  const crawls = down(83), lags = down(30);
  add('a crawl is acted on before a phone gives up, and a lag is thought about', crawls < 2.6 && lags > 3.5, 'under 2.6 s at 83 ms, over 3.5 s at 30', `${crawls.toFixed(1)} s, ${lags.toFixed(1)} s`);
  const phone = play({ high: 83, medium: 45, low: 19, lowest: 12 }, { start: 'low' });
  add('a phone begins at low, and stays if it can', phone.level === 'low' && phone.sets.join() === 'low', 'low', say(phone));
  const lost = play({ high: 10, medium: 10, low: 10, lowest: 10 }, { start: 'low' }); const to = lost.q.lost(); for (let i = 0; i < 2000; i++) lost.q.frame(10);
  add('graphics lost at a level: one below it, and not back', to === 'lowest' && lost.q.level === 'lowest', 'lowest', `${to}, then ${lost.q.level}`);
  const next = play({ high: 10, medium: 10, low: 10, lowest: 10 }, { ceiling: 'medium' });
  add('and the next visit begins there', next.level === 'medium' && next.sets.join() === 'medium', 'medium', say(next));
  const bottom = play({ high: 10, medium: 10, low: 10, lowest: 10 }, { start: 'lowest' });
  add('there is a bottom', bottom.q.lost() === 'lowest', 'lowest', bottom.q.level);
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
