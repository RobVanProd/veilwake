// What is on the three displays, and where on them.
//
// The fixed half (labels, ticks, rules) is painted once into the atlas by
// placards.js. The live half (needle, ladders, numbers, the trace, the words
// that change) is drawn per pixel by the surface shader. Both read this file, so
// a needle and its scale cannot disagree about where the middle is.
//
// All positions are fractions of the glass, v downward from the top.

import { DISPLAYS } from './layout.js';

const D = Math.PI / 180;
export const SCR = {
  flight: {
    dial: [0.375, 0.470, 0.305],                   // centre, radius in heights
    sweep: [-142 * D, 148 * D], redline: 0.83,     // clockwise from straight up; redline as a fraction of 210 m/s
    speed: [0.385, 0.655, 0.086], unit: [0.375, 0.752],
    thrust: [0.905, 0.245, 0.050], ladder: [0.690, 0.330, 0.905, 0.725, 14], rule: 0.845, foot: 0.920,
  },
  audio: {
    col: [0.040, 0.1535, 0.125], bars: [0.215, 0.665, 20],     // first column, pitch, width; top, bottom, count
    trace: [0.030, 0.970, 0.690, 0.822], foot: 0.920,          // left, right, top, rest line
  },
  cloud: { row: [0.172, 0.282, 0.392], power: [0.945, 0.036], bar: [0.055, 0.622, 0.945, 0.700, 32], word: [0.055, 0.795], hint: 0.900 },
  aft: { box: [0.035, 0.130, 0.965, 0.965] },
};
export const CHANNEL_LABELS = ['SOUND', 'HEAT', 'LIGHT', 'EM', 'WAVE', 'FLOW'];

const page = (key, d, h) => ({ key, h, w: Math.round(h * DISPLAYS[d].gx / DISPLAYS[d].gy / 4) * 4 });
export const PAGES = [page('flight', 0, 640), page('audio', 1, 640), page('cloud', 2, 640), page('aft', 2, 400)];

/** Words that come and go: [text, set right]. Indices are used by cockpit.js. */
export const WORDS = [
  ['FLIGHT STABLE', 1], ['TURBULENCE', 1], ['LOW POWER', 1], ['HULL DAMAGE', 1], ['STALL', 1], ['HULL CRITICAL', 1],
  ['QUIET RUNNING', 1], ['AUDIBLE', 1], ['LOUD', 1], ['EXPOSED', 1],
  ['OFF', 1], ['ON', 1],
  ['IDLE', 1], ['CHARGING', 1], ['SOUNDING', 1], ['COOLING', 1],
  ['CLEAR AIR', 0], ['HAZE', 0], ['THIN CLOUD', 0], ['CLOUD', 0], ['DENSE CLOUD', 0],
  ['NO PICTURE', 0], ['FAULT', 1],
];
export const SAY = { STABLE: 0, TURBULENCE: 1, LOW: 2, DAMAGE: 3, STALL: 4, CRITICAL: 5, QUIET: 6, AUDIBLE: 7, LOUD: 8, EXPOSED: 9, OFF: 10, ON: 11, SCAN: 12, AIR: 16, NOPIC: 21, FAULT: 22 };
/** Cells of the word sheet and the digit strip, in texels. */
export const WORD = { w: 336, h: 48, cap: 30, cols: 6 };
export const DIGIT = { set: '0123456789%-', w: 60, h: 100, cap: 80 };
