// Everything written on anything.
//
// Two halves that have to agree: PLACE says where each legend lives in a
// 1024-square atlas and is plain arithmetic, so the model can ask for it in
// node; paint() draws the atlas and needs a canvas.
//
// The lettering is a stroke font, not a typeface. Panels of this age were
// engraved by a pantograph following a groove, so every letter is a single line
// of constant width with round ends, and a real font of any kind looks like
// software. It is also the only way to get the same panel on every machine.
//
// Channels: R is white paint, G is a second colour the shader picks (red on
// dials, amber elsewhere), B is a dirt/print mask used by the chart.

export const ATLAS = 1024;

// Strokes on a 4 x 6 grid, y down. '|' lifts the pen.
const GLYPH = {
  A: '0,6 2,0 4,6|.7,4 3.3,4', B: '0,0 0,6 2.7,6 4,5.2 4,3.8 2.8,3 0,3|0,0 2.5,0 3.6,.7 3.6,2.3 2.8,3', C: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5',
  D: '0,0 0,6 2.4,6 4,4.6 4,1.4 2.4,0 0,0', E: '4,0 0,0 0,6 4,6|0,3 3,3', F: '4,0 0,0 0,6|0,3 3,3', G: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3.2 2.4,3.2',
  H: '0,0 0,6|4,0 4,6|0,3 4,3', I: '2,0 2,6', J: '4,0 4,5 3,6 1,6 0,5', K: '0,0 0,6|4,0 0,3.6|1.4,2.5 4,6', L: '0,0 0,6 4,6', M: '0,6 0,0 2,3.4 4,0 4,6', N: '0,6 0,0 4,6 4,0',
  O: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0', P: '0,6 0,0 3,0 4,.8 4,2.5 3,3.3 0,3.3', Q: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2.6,4.4 4.2,6.4', R: '0,6 0,0 3,0 4,.8 4,2.4 3,3.2 0,3.2|2,3.2 4,6',
  S: '4,1 3,0 1,0 0,1 0,2.1 1,2.9 3,3.2 4,4 4,5 3,6 1,6 0,5', T: '0,0 4,0|2,0 2,6', U: '0,0 0,5 1,6 3,6 4,5 4,0', V: '0,0 2,6 4,0', W: '0,0 .9,6 2,2.4 3.1,6 4,0', X: '0,0 4,6|4,0 0,6', Y: '0,0 2,3 4,0|2,3 2,6', Z: '0,0 4,0 0,6 4,6',
  0: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0', 1: '1,1.2 2.3,0 2.3,6', 2: '0,1 1,0 3,0 4,1 4,2.2 0,6 4,6', 3: '0,.8 1,0 3,0 4,.9 4,2.2 3,3 1.6,3|3,3 4,3.9 4,5.1 3,6 1,6 0,5.2', 4: '3,6 3,0 0,4.2 4,4.2',
  5: '4,0 .5,0 .3,2.6 2.8,2.4 4,3.4 4,5 3,6 1,6 0,5.2', 6: '3.6,.3 2,.2 .4,2 0,4 0,5 1,6 3,6 4,5 4,3.8 3,2.9 1,2.9 0,4', 7: '0,0 4,0 1.5,6', 8: '1,0 3,0 3.8,.8 3.8,2.1 3,2.9 1,2.9 .2,2.1 .2,.8 1,0|1,2.9 0,3.9 0,5.1 1,6 3,6 4,5.1 4,3.9 3,2.9', 9: '4,2.2 3,3.1 1,3.1 0,2.2 0,1 1,0 3,0 4,1 4,2.2 3.6,4.2 2.2,6 1,6',
  '-': '.8,3 3.2,3', '.': '2,5.8 2,6', '/': '0,6 4,0', '+': '2,1.4 2,4.6|.4,3 3.6,3', ':': '2,1.8 2,2|2,4.6 2,4.8', "'": '2,0 2,1.2', '>': '.6,.8 3.6,3 .6,5.2', '%': '0,6 4,0|.6,.4 .6,1.6|3.4,4.4 3.4,5.6',
};

// key: [text lines, w, h, style]. Style: 'plate' white-on-dark, 'stencil',
// 'dial:<name>', 'chart', 'tape'.
const LIST = [
  ['d_air', 'dial', 256, 256], ['d_energy', 'dial', 256, 256], ['d_attitude', 'dial', 256, 256], ['d_bearing', 'dial', 256, 256],
  ['d_turb', 'dial', 160, 160], ['d_density', 'dial', 160, 160], ['d_card', 'dial', 512, 64],
  ['chart', 'chart', 352, 288],
  ['photo', 'photo', 96, 120],
  ['s_sig', 'text', 256, 28, 'ACO THM PHO EMR WAK VEL'],
  ['p_aft', 'text', 176, 32, 'AFT VIEW'], ['p_hydro', 'text', 176, 28, 'HYDROPHONE'], ['p_emit', 'text', 176, 28, 'OWN EMISSION'],
  ['p_air', 'text', 128, 24, 'AIRSPEED'], ['p_att', 'text', 128, 24, 'ATTITUDE'], ['p_store', 'text', 128, 24, 'STORES'],
  ['p_thrust', 'text', 128, 24, 'THRUST'], ['p_boost', 'text', 96, 24, 'OVERRUN'], ['p_vent', 'text', 96, 24, 'VENT'],
  ['p_stall', 'text', 80, 24, 'STALL'], ['p_over', 'text', 80, 24, 'OVR'], ['p_lamp', 'text', 80, 24, 'LAMPS'], ['p_loud', 'text', 80, 24, 'LOUD'],
  ['p_brt', 'text', 64, 24, 'BRT'], ['p_con', 'text', 64, 24, 'CONT'], ['p_hold', 'text', 80, 24, 'V-HOLD'], ['p_gain', 'text', 80, 24, 'GAIN'],
  ['p_over1', 'text', 80, 24, 'NAV'], ['p_over2', 'text', 80, 24, 'CABIN'], ['p_over3', 'text', 80, 24, 'PUMP'], ['p_over4', 'text', 80, 24, 'DEICE'], ['p_over5', 'text', 80, 24, 'AUX'], ['p_over6', 'text', 80, 24, 'HORN'],
  ['p_silent', 'text', 224, 32, 'SILENT RUNNING'], ['p_jett', 'text', 128, 28, 'JETTISON'], ['p_emer', 'text', 224, 28, 'EMERGENCY LIGHT'],
  ['s_nostep', 'text', 224, 40, 'NO STEP'], ['s_press', 'text', 352, 40, 'CHECK SEAL BEFORE FLIGHT'], ['s_frame', 'text', 96, 40, 'FR 07'], ['s_frame8', 'text', 96, 40, 'FR 08'],
  ['s_hand', 'text', 288, 36, 'DO NOT USE AS HANDHOLD'], ['p_name', 'text', 320, 52, 'VEILWAKE  HULL 31'], ['p_quiet', 'text', 320, 30, 'LISTEN FIRST'],
];

/** key -> { x, y, w, h } in texels. */
export const PLACE = (() => {
  const o = {}; let x = 2, y = 2, h = 0;
  for (const [key, , w, hh] of LIST.map((l, i) => [...l.slice(0, 4), i]).sort((a, b) => b[3] - a[3] || b[2] - a[2] || a[4] - b[4])) {
    if (x + w + 4 > ATLAS) { x = 2; y += h + 4; h = 0; }
    o[key] = { x, y, w, h: hh }; x += w + 4; h = Math.max(h, hh);
  }
  if (y + h > ATLAS) throw new Error('cockpit: placard atlas overflow');
  return o;
})();

/** Atlas UV of a point (0..1, y up) on a placard. */
export function placeUV(key, u, v) { const p = PLACE[key]; return [(p.x + p.w * u) / ATLAS, (p.y + p.h * (1 - v)) / ATLAS]; }
export const aspect = (key) => PLACE[key].w / PLACE[key].h;

// --- painting --------------------------------------------------------------

function text(g, s, cx, cy, size, { width = 0.13, color = '#f00', align = 0.5, track = 1.5, bold = 1 } = {}) {
  const k = size / 6, adv = 4 * k + track * k; let x = cx - (s.length * adv - track * k) * align;
  g.strokeStyle = color; g.lineWidth = size * width * bold; g.lineCap = g.lineJoin = 'round';
  for (const ch of s) {
    const d = GLYPH[ch];
    if (d) for (const run of d.split('|')) {
      g.beginPath();
      run.split(' ').forEach((p, i) => { const [a, b] = p.split(',').map(Number); const X = x + a * k, Y = cy - size / 2 + b * k; if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.stroke();
    }
    x += adv;
  }
}
const W = '#f00', R = '#0f0', B = '#00f';

function ticks(g, c, r0, r1, a0, a1, n, lw, color = W) {
  g.strokeStyle = color; g.lineWidth = lw; g.lineCap = 'butt';
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n, s = Math.sin(a), k = -Math.cos(a); g.beginPath(); g.moveTo(c + s * r0, c + k * r0); g.lineTo(c + s * r1, c + k * r1); g.stroke(); }
}
function band(g, c, r, lw, a0, a1, color) { g.strokeStyle = color; g.lineWidth = lw; g.lineCap = 'butt'; g.beginPath(); g.arc(c, c, r, a0 - Math.PI / 2, a1 - Math.PI / 2); g.stroke(); }

/** Sweep of every round gauge: 270 degrees, opening at the bottom. Shared with the shader. */
export const SWEEP = [-2.356, 2.356];

const DIAL = {
  d_air(g, n) {
    const c = n / 2, [a, b] = SWEEP;
    ticks(g, c, c * 0.72, c * 0.90, a, b, 7, n * 0.016); ticks(g, c, c * 0.80, c * 0.90, a, b, 14, n * 0.009); ticks(g, c, c * 0.845, c * 0.90, a, b, 42, n * 0.005);
    band(g, c, c * 0.935, n * 0.018, a, a + (b - a) * 0.16, R); band(g, c, c * 0.935, n * 0.018, a + (b - a) * 0.86, b, R);
    for (let i = 0; i <= 7; i++) { const t = a + (b - a) * i / 7; text(g, String(i * 3), c + Math.sin(t) * c * 0.565, c - Math.cos(t) * c * 0.565, n * 0.072); }
    text(g, 'AIR', c, c * 1.40, n * 0.052); text(g, 'X10 M/S', c, c * 1.56, n * 0.034, { bold: 0.9 });
  },
  d_energy(g, n) {
    const c = n / 2, [a, b] = SWEEP;
    ticks(g, c, c * 0.74, c * 0.90, a, b, 4, n * 0.018); ticks(g, c, c * 0.80, c * 0.90, a, b, 20, n * 0.007);
    band(g, c, c * 0.935, n * 0.022, a, a + (b - a) * 0.22, R);
    ['E', '1/4', '1/2', '3/4', 'F'].forEach((s, i) => { const t = a + (b - a) * i / 4; text(g, s, c + Math.sin(t) * c * 0.56, c - Math.cos(t) * c * 0.56, n * 0.066); });
    text(g, 'STORES', c, c * 1.44, n * 0.048);
  },
  d_attitude(g, n) {                    // the fixed ring in front of the ball
    const c = n / 2;
    ticks(g, c, c * 0.80, c * 0.94, -Math.PI / 2, Math.PI / 2, 2, n * 0.018); ticks(g, c, c * 0.86, c * 0.94, -Math.PI / 3, Math.PI / 3, 4, n * 0.012); ticks(g, c, c * 0.90, c * 0.94, -Math.PI / 6, Math.PI / 6, 6, n * 0.007);
  },
  d_bearing(g, n) {
    // Four strokes and a ship. Deliberately nothing to read a number off.
    const c = n / 2;
    ticks(g, c, c * 0.90, c * 0.985, 0, Math.PI * 2, 4, n * 0.014); ticks(g, c, c * 0.94, c * 0.985, 0, Math.PI * 2, 24, n * 0.006);
    g.strokeStyle = W; g.lineWidth = n * 0.006;
    for (const r of [0.33, 0.62]) { g.beginPath(); g.arc(c, c, c * r, 0, 7); g.stroke(); }
    g.lineWidth = n * 0.012; g.lineJoin = 'round'; g.beginPath(); g.moveTo(c, c - n * 0.035); g.lineTo(c + n * 0.018, c + n * 0.03); g.lineTo(c - n * 0.018, c + n * 0.03); g.closePath(); g.stroke();
  },
  d_turb(g, n) { small(g, n, 'HULL', 0.68); },
  d_density(g, n) { small(g, n, 'VAPOUR', 2); },
  d_card(g, w, h) {
    // The compass card, unrolled. Letters every thirty degrees.
    const L = ['N', '3', '6', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33'];
    g.strokeStyle = W;
    for (let i = 0; i < 72; i++) { g.lineWidth = i % 6 ? 1.6 : 3.2; g.beginPath(); const x = (i + 0.5) / 72 * w; g.moveTo(x, h); g.lineTo(x, h * (i % 6 ? (i % 2 ? 0.86 : 0.78) : 0.66)); g.stroke(); }
    L.forEach((s, i) => text(g, s, (i * 6 + 0.5) / 72 * w, h * 0.34, h * (s.length > 1 ? 0.34 : 0.46), { width: 0.15 }));
  },
};
function small(g, n, name, red) {
  const c = n / 2, [a, b] = SWEEP;
  ticks(g, c, c * 0.68, c * 0.90, a, b, 5, n * 0.026); ticks(g, c, c * 0.78, c * 0.90, a, b, 10, n * 0.014);
  if (red < 1) band(g, c, c * 0.92, n * 0.035, a + (b - a) * red, b, R);
  text(g, name, c, c * 1.45, n * 0.088);
}

/** A pencilled chart: soundings that stop, and a line that turned back. */
function chart(g, w, h) {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.strokeStyle = B; g.lineCap = 'round';
  g.lineWidth = 1; for (let i = 1; i < 12; i++) { g.globalAlpha = 0.45; g.beginPath(); g.moveTo(i * w / 12, 0); g.lineTo(i * w / 12, h); g.stroke(); }
  for (let i = 1; i < 10; i++) { g.beginPath(); g.moveTo(0, i * h / 10); g.lineTo(w, i * h / 10); g.stroke(); }
  g.globalAlpha = 0.9; g.lineWidth = 1.7;
  for (let k = 0; k < 9; k++) {           // isobars, or coastlines, or neither
    const cx = w * (0.62 + 0.05 * Math.sin(k)), cy = h * 0.42, r = 14 + k * 17; g.beginPath();
    for (let i = 0; i <= 60; i++) { const t = i / 60 * Math.PI * 2, q = r * (1 + 0.16 * Math.sin(t * 3 + k * 0.4) + 0.08 * Math.sin(t * 7 + k)); const X = cx + Math.cos(t) * q * 1.15, Y = cy + Math.sin(t) * q * 0.85; if (i) g.lineTo(X, Y); else g.moveTo(X, Y); }
    g.stroke();
  }
  for (let i = 0; i < 34; i++) text(g, String(10 + Math.floor(rnd() * 80)), w * (0.06 + rnd() * 0.6), h * (0.08 + rnd() * 0.84), 8, { color: B, width: 0.14 });
  // Grease pencil: the track, the last fix, and a circle drawn hard, twice.
  g.globalAlpha = 1; g.strokeStyle = R; g.lineWidth = 3.4; g.beginPath(); g.moveTo(w * 0.05, h * 0.93); g.bezierCurveTo(w * 0.2, h * 0.75, w * 0.3, h * 0.8, w * 0.42, h * 0.58); g.lineTo(w * 0.47, h * 0.50); g.stroke();
  for (let k = 0; k < 2; k++) { g.lineWidth = 3.2; g.beginPath(); g.ellipse(w * 0.62 + k * 3, h * 0.42 + k * 2, 44 + k * 4, 34 + k * 3, 0.2 + k * 0.3, 0.3 * k, 6.4 + k * 0.5); g.stroke(); }
  text(g, 'NO', w * 0.62, h * 0.42, 24, { color: R, width: 0.16 }); text(g, 'QUIET', w * 0.24, h * 0.62, 11, { color: R, width: 0.2 });
}
/** Two people on a jetty, small, faces lost to the sun. */
function photo(g, w, h) {
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#d00'); gr.addColorStop(0.52, '#b00'); gr.addColorStop(0.55, '#600'); gr.addColorStop(1, '#300');
  g.fillStyle = gr; g.fillRect(5, 5, w - 10, h - 20); g.fillStyle = '#100';
  for (const [x, s] of [[0.42, 1], [0.60, 0.82]]) { const X = w * x, Y = h * 0.74; g.beginPath(); g.ellipse(X, Y - 26 * s, 8 * s, 20 * s, 0, 0, 7); g.fill(); g.beginPath(); g.arc(X, Y - 52 * s, 6 * s, 0, 7); g.fill(); }
}

/** Draw the whole atlas. */
export function paint() {
  const cv = document.createElement('canvas'); cv.width = cv.height = ATLAS;
  const g = cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, ATLAS, ATLAS);
  g.globalCompositeOperation = 'lighter';
  for (const [key, kind, w, h, str] of LIST) {
    const p = PLACE[key]; g.save(); g.translate(p.x, p.y); g.beginPath(); g.rect(0, 0, w, h); g.clip();
    if (kind === 'dial') DIAL[key](g, w, h);
    else if (kind === 'chart') chart(g, w, h);
    else if (kind === 'photo') { g.globalCompositeOperation = 'source-over'; photo(g, w, h); }
    else {
      const size = Math.min(h * 0.58, w * 0.90 / (str.length * 5.5 - 1.5) * 6);
      text(g, str, w / 2, h / 2, size, { width: key[0] === 's' && key !== 's_sig' ? 0.19 : 0.145 });
    }
    g.restore();
  }
  return cv;
}
