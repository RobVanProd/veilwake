// Everything written on anything, and the fixed half of the displays.
//
// PLACE says where each piece lives in one 2048-square atlas and is plain
// arithmetic, so the model can ask for it in node; paint() draws the atlas and
// needs a canvas.
//
// The lettering is a stroke font, not a typeface: every letter a single line of
// constant width with round ends, which is what a pantograph engraves into a
// panel and also what a vector tube draws. It is the same on every machine,
// which a font is not.
//
// Channels. On placards R is ink. On display pages R is white phosphor, G is
// teal and B is amber, each by intensity; the shader owns the actual colours.

import { SCR, PAGES, WORDS, WORD, DIGIT, CHANNEL_LABELS } from './screens.js';

export const ATLAS = 2048;

// Strokes on a 4 x 6 grid, y down. '|' lifts the pen.
const GLYPH = {
  A: '0,6 2,0 4,6|.7,4 3.3,4', B: '0,0 0,6 2.7,6 4,5.2 4,3.8 2.8,3 0,3|0,0 2.5,0 3.6,.7 3.6,2.3 2.8,3', C: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5',
  D: '0,0 0,6 2.4,6 4,4.6 4,1.4 2.4,0 0,0', E: '4,0 0,0 0,6 4,6|0,3 3,3', F: '4,0 0,0 0,6|0,3 3,3', G: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3.2 2.4,3.2',
  H: '0,0 0,6|4,0 4,6|0,3 4,3', I: '2,0 2,6', J: '4,0 4,5 3,6 1,6 0,5', K: '0,0 0,6|4,0 0,3.6|1.4,2.5 4,6', L: '0,0 0,6 4,6', M: '0,6 0,0 2,3.4 4,0 4,6', N: '0,6 0,0 4,6 4,0',
  O: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0', P: '0,6 0,0 3,0 4,.8 4,2.5 3,3.3 0,3.3', Q: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2.6,4.4 4.2,6.4', R: '0,6 0,0 3,0 4,.8 4,2.4 3,3.2 0,3.2|2,3.2 4,6',
  S: '4,1 3,0 1,0 0,1 0,2.1 1,2.9 3,3.2 4,4 4,5 3,6 1,6 0,5', T: '0,0 4,0|2,0 2,6', U: '0,0 0,5 1,6 3,6 4,5 4,0', V: '0,0 2,6 4,0', W: '0,0 .9,6 2,2.4 3.1,6 4,0', X: '0,0 4,6|4,0 0,6', Y: '0,0 2,3 4,0|2,3 2,6', Z: '0,0 4,0 0,6 4,6',
  0: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0', 1: '1,1.2 2.3,0 2.3,6', 2: '0,1 1,0 3,0 4,1 4,2.2 0,6 4,6', 3: '0,.8 1,0 3,0 4,.9 4,2.2 3,3 1.6,3|3,3 4,3.9 4,5.1 3,6 1,6 0,5.2', 4: '3,6 3,0 0,4.2 4,4.2',
  5: '4,0 .5,0 .3,2.6 2.8,2.4 4,3.4 4,5 3,6 1,6 0,5.2', 6: '3.6,.3 2,.2 .4,2 0,4 0,5 1,6 3,6 4,5 4,3.8 3,2.9 1,2.9 0,4', 7: '0,0 4,0 1.5,6', 8: '1,0 3,0 3.8,.8 3.8,2.1 3,2.9 1,2.9 .2,2.1 .2,.8 1,0|1,2.9 0,3.9 0,5.1 1,6 3,6 4,5.1 4,3.9 3,2.9', 9: '4,2.2 3,3.1 1,3.1 0,2.2 0,1 1,0 3,0 4,1 4,2.2 3.6,4.2 2.2,6 1,6',
  '-': '.8,3 3.2,3', '|': '2,-.6 2,6.6', '.': '2,5.8 2,6', '/': '0,6 4,0', '+': '2,1.4 2,4.6|.4,3 3.6,3', ':': '2,1.8 2,2|2,4.6 2,4.8', "'": '2,0 2,1.2', '>': '.6,.8 3.6,3 .6,5.2', '%': '0,6 4,0|.6,.4 .6,1.6|3.4,4.4 3.4,5.6',
};


// key, kind, w, h, text
const LIST = [
  ...PAGES.map((p) => [p.key, 'page', p.w, p.h]),
  ['words', 'words', WORD.cols * WORD.w, Math.ceil(WORDS.length / WORD.cols) * WORD.h],
  ['digits', 'digits', DIGIT.w * DIGIT.set.length, DIGIT.h],
  ['l_pilot', 'text', 320, 96, 'PILOT'], ['l_serial', 'text', 288, 48, '0.15 60 HB'],
  ['s_frame', 'text', 160, 56, 'FR 07'], ['s_quiet', 'text', 640, 44, 'LISTEN FIRST'],
];

/** key -> { x, y, w, h } in texels. */
export const PLACE = (() => {
  const o = {}; let x = 4, y = 4, h = 0;
  for (const [key, , w, hh] of LIST.map((l, i) => [...l.slice(0, 4), i]).sort((a, b) => b[3] - a[3] || b[2] - a[2] || a[4] - b[4])) {
    if (x + w + 8 > ATLAS) { x = 4; y += h + 8; h = 0; }
    o[key] = { x, y, w, h: hh }; x += w + 8; h = Math.max(h, hh);
  }
  if (y + h > ATLAS) throw new Error('cockpit: placard atlas overflow');
  return o;
})();

/** Atlas UV of a point (0..1, y up) on a placard. */
export function placeUV(key, u, v) { const p = PLACE[key]; return [(p.x + p.w * u) / ATLAS, (p.y + p.h * (1 - v)) / ATLAS]; }
export const aspect = (key) => PLACE[key].w / PLACE[key].h;

// --- painting --------------------------------------------------------------

/** Condensed: letters two thirds as wide as they would like to be. */
const COND = 0.66;
function text(g, s, cx, cy, size, { width = 0.13, color = '#f00', align = 0.5, cond = COND, track = 1.45, round = 0.75 } = {}) {
  const k = size / 6, kx = k * cond, adv = 4 * kx + track * k; let x = cx - (s.length * adv - track * k) * align;
  g.strokeStyle = color; g.lineWidth = size * width; g.lineCap = g.lineJoin = 'round';
  for (const ch of s) {
    const d = GLYPH[ch];
    if (d) for (const run of d.split('|')) {
      const pts = run.split(' ').map((p) => { const [a, b] = p.split(',').map(Number); return [x + a * kx, cy - size / 2 + b * k]; });
      const shut = pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6, n = pts.length;
      // Obtuse corners are rounded into the next stroke; acute ones stay points.
      const bend = (b, c, e) => {
        const p = [b[0] - c[0], b[1] - c[1]], q = [e[0] - c[0], e[1] - c[1]], lp = Math.hypot(...p), lq = Math.hypot(...q), ang = Math.acos(Math.max(-1, Math.min(1, (p[0] * q[0] + p[1] * q[1]) / (lp * lq))));
        if (ang < 1.35) g.lineTo(...c); else g.arcTo(c[0], c[1], e[0], e[1], Math.min(k * round, 0.5 * lp, 0.5 * lq) * Math.tan(ang / 2));
      };
      g.beginPath();
      if (shut) { const a = pts[0], b = pts[1]; g.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); for (let i = 1; i < n; i++) bend(pts[i - 1], pts[i], pts[i === n - 1 ? 1 : i + 1]); g.closePath(); }
      else { g.moveTo(...pts[0]); for (let i = 1; i < n - 1; i++) bend(pts[i - 1], pts[i], pts[i + 1]); g.lineTo(...pts[n - 1]); }
      g.stroke();
    }
    x += adv;
  }
}

const WHITE = (v = 1) => `rgb(${Math.round(255 * v)},0,0)`, TEAL = (v = 1) => `rgb(0,${Math.round(255 * v)},0)`, AMBER = (v = 1) => `rgb(0,0,${Math.round(255 * v)})`;
/** A page draws in fractions of itself, v downward, sizes in fractions of its height. */
const pen = (g, w, h) => ({
  t: (s, u, v, size, color, align = 0, o = {}) => text(g, s, u * w, v * h, size * h, { color, align, width: 0.125, ...o }),
  line: (u0, v0, u1, v1, px, color) => { g.strokeStyle = color; g.lineWidth = px; g.lineCap = 'butt'; g.beginPath(); g.moveTo(u0 * w, v0 * h); g.lineTo(u1 * w, v1 * h); g.stroke(); },
  frame: () => { g.strokeStyle = TEAL(0.55); g.lineWidth = 2.2; g.strokeRect(w * 0.016, h * 0.020, w * 0.968, h * 0.960); for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { g.strokeStyle = TEAL(0.9); g.lineWidth = 3; const x = w * (0.016 + 0.968 * a), y = h * (0.020 + 0.960 * b), l = h * 0.022; g.beginPath(); g.moveTo(x + (a ? -l : l), y); g.lineTo(x, y); g.lineTo(x, y + (b ? -l : l)); g.stroke(); } },
});

const PAGE = {
  flight(g, w, h) {
    const p = pen(g, w, h), s = SCR.flight, c = [s.dial[0] * w, s.dial[1] * h], R = s.dial[2] * h; p.frame();
    p.t('VW', 0.040, 0.062, 0.024, TEAL(0.8)); p.t('2-31', 0.960, 0.062, 0.024, TEAL(0.8), 1);
    p.line(0.035, 0.100, 0.965, 0.100, 1.4, TEAL(0.22));
    const N = 58; for (let i = 0; i <= N; i++) {
      const f = i / N, a = s.sweep[0] + (s.sweep[1] - s.sweep[0]) * f, big = i % 5 === 0 && i <= 50, red = f >= s.redline, sn = Math.sin(a), cs = -Math.cos(a), r0 = R * (big ? 0.875 : 0.925);
      g.strokeStyle = red ? AMBER(1) : TEAL(big ? 1 : 0.85); g.lineWidth = red ? h * 0.0075 : h * (big ? 0.0062 : 0.0044); g.lineCap = 'butt'; g.beginPath(); g.moveTo(c[0] + sn * r0, c[1] + cs * r0); g.lineTo(c[0] + sn * R, c[1] + cs * R); g.stroke();
    }
    p.t('M/S', s.unit[0], s.unit[1], 0.038, WHITE(0.95), 0.5); p.t('THRUST', s.thrust[0], 0.170, 0.034, WHITE(0.95), 1);
    p.line(0.035, s.rule, 0.965, s.rule, 1.8, TEAL(0.45));
    p.t('NAV', 0.040, s.foot, 0.038, WHITE(0.95)); p.t('|', 0.122, s.foot, 0.034, TEAL(0.45)); p.t('STB', 0.150, s.foot, 0.038, TEAL(0.75));
  },
  audio(g, w, h) {
    const p = pen(g, w, h), s = SCR.audio; p.frame();
    p.t('AUDIO / LISTENING SET', 0.045, 0.075, 0.037, AMBER(1)); p.t('2-15', 0.957, 0.075, 0.026, TEAL(0.7), 1);
    p.line(0.028, 0.118, 0.972, 0.118, 1.4, TEAL(0.25));
    CHANNEL_LABELS.forEach((t, i) => p.t(t, s.col[0] + (i + 0.5) * s.col[1], 0.165, 0.032, WHITE(0.95), 0.5));
    p.line(0.028, 0.862, 0.972, 0.862, 1.4, TEAL(0.25));
    // Dead ahead, and dead astern at both ends. Nothing else to read a number off.
    p.line(0.5, s.trace[3] + 0.006, 0.5, s.trace[3] + 0.030, 2.4, TEAL(0.55));
    p.t('HULL VIBRATION', 0.040, s.foot, 0.034, TEAL(0.85));
  },
  cloud(g, w, h) {
    const p = pen(g, w, h), s = SCR.cloud; p.frame();
    p.t('CLOUD / SYSTEMS', 0.055, 0.075, 0.038, AMBER(1));
    ['LAMPS', 'SCAN', 'POWER'].forEach((t, i) => { p.t(t, 0.055, s.row[i], 0.036, WHITE(0.95)); p.line(0.045, s.row[i] + 0.056, 0.955, s.row[i] + 0.056, 1.4, TEAL(0.32)); });
    p.t('VAPOR DENSITY', 0.055, 0.555, 0.036, WHITE(0.85));
    p.t('L LAMPS', 0.060, s.hint, 0.036, AMBER(1)); p.t('F SCAN', 0.330, s.hint, 0.036, AMBER(1));
  },
  // The right display's other face. Only the furniture; the picture is a camera's.
  aft(g, w, h) {
    const p = pen(g, w, h); p.frame(); p.t('AFT', 0.055, 0.075, 0.040, AMBER(1)); p.t('CAM 2', 0.945, 0.075, 0.034, WHITE(0.9), 1);
  },
};

/** Draw the whole atlas. */
export function paint(scale = 1) {
  const cv = document.createElement('canvas'); cv.width = cv.height = ATLAS * scale;
  const g = cv.getContext('2d'); g.scale(scale, scale); g.fillStyle = '#000'; g.fillRect(0, 0, ATLAS, ATLAS);
  g.globalCompositeOperation = 'lighter';
  for (const [key, kind, w, h, str] of LIST) {
    const p = PLACE[key]; g.save(); g.translate(p.x, p.y); g.beginPath(); g.rect(0, 0, w, h); g.clip();
    if (kind === 'page') PAGE[key](g, w, h);
    else if (kind === 'words') WORDS.forEach(([s, right], i) => { const x = (i % WORD.cols) * WORD.w, y = Math.floor(i / WORD.cols) * WORD.h; text(g, s, x + (right ? WORD.w - 5 : 5), y + WORD.h / 2, WORD.cap, { color: '#f00', align: right ? 1 : 0, width: 0.125 }); });
    else if (kind === 'digits') [...DIGIT.set].forEach((c, i) => text(g, c, (i + 0.5) * DIGIT.w, DIGIT.h / 2, DIGIT.cap, { width: 0.118, cond: 0.74 }));
    else text(g, str, w / 2, h / 2, Math.min(h * 0.62, w * 0.92 / (str.length * (4 * COND + 1.45) - 1.45) * 6), { width: 0.19 });
    g.restore();
  }
  return cv;
}
