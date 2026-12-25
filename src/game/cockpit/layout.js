// Dimensions, in ship space, in metres. +X starboard, +Y up, -Z forward.
//
// The eye is at EYE and everything is laid out by what it subtends from there,
// because the only question that matters about a cockpit part is where it lands
// in the frame. `E(x, y, d)` is a point x to starboard, y above and d ahead of
// the eye; x / d and y / d are then its position in the image, in units where
// the frame at 62 degrees runs to +-1.068 by +-0.601 and at the 67 degrees the
// ship actually cruises at, +-1.19 by +-0.67.
//
// The openings are data and not just holes in a mesh. Three things read them:
// the model, which puts frames round them; the baker, which only lets sky in
// through them and aims rays at them; and the surface shader, which reflects
// them, so the windows you see in the gauge glass are the windows.

import { frame, into, at, norm, cross, sub } from './kit.js';

/** Must match CAMERA_DEFAULTS.eye in camera.js. */
export const EYE = [0, 0.55, 1.9];
export const E = (x, y, d) => [x, EYE[1] + y, EYE[2] - d];

/** Forward windscreen: a plane raked so its top is nearer the pilot. */
export const FRONT = { d0: 1.20, rake: 0.20 };          // d = d0 - rake * y
const frontD = (y) => FRONT.d0 - FRONT.rake * y;
/** Side walls lean in as they rise and close in toward the tail. */
export const wallX = (y, d) => 0.707 - 0.152 * y + 0.311 * d;
export const roofY = (d) => 0.655 + 0.05 * (d - 1.07);
export const FLOOR_Y = -1.02;
export const TAIL_D = -0.62;

export const FRONT_FRAME = frame(E(0, 0, FRONT.d0), [0, -FRONT.rake, 1]);
const port = (() => { const a = E(-wallX(0, 1), 0, 1), b = E(-wallX(0, 0), 0, 0), c = E(-wallX(0.5, 1), 0.5, 1); return norm(cross(sub(c, a), sub(b, a))); })();
export const PORT_FRAME = frame(E(-wallX(0, 0.8), 0, 0.8), port[0] > 0 ? port : port.map((v) => -v));
export const STAR_FRAME = frame(E(wallX(0, 0.8), 0, 0.8), [-PORT_FRAME.z[0], PORT_FRAME.z[1], PORT_FRAME.z[2]]);
export const ROOF_FRAME = frame(E(0, roofY(0.8), 0.8), [0, -1, 0.05], [0, 0, -1]);

/** Corner lists are in frame coordinates, counter-clockwise from inside. */
const planar = (f, pts) => {
  const q = pts.map((p) => into(f, p).slice(0, 2));
  let a = 0; for (let i = 0; i < q.length; i++) { const u = q[i], v = q[(i + 1) % q.length]; a += u[0] * v[1] - v[0] * u[1]; }
  return a < 0 ? q.reverse() : q;
};
// The forward pane follows the wall planes so its frame meets them all the way.
const fx = (y) => wallX(y, frontD(y)) - 0.052;
const frontPts = [[-1, -0.62], [1, -0.62], [1, 0.592], [-1, 0.592]].map(([s, y]) => E(s * fx(y), y, frontD(y)));
const sidePts = (s) => [[1.115, -0.205], [1.060, 0.405], [0.50, 0.385], [0.40, -0.165]].map(([d, y]) => E(s * wallX(y, d), y, d));
const browPts = (s) => [[0.36, 0.93], [0.70, 0.93], [0.62, 0.52], [0.36, 0.52]].map(([x, d]) => E(s * x, roofY(d), d));

export const OPENINGS = [
  { name: 'front', f: FRONT_FRAME, pts: planar(FRONT_FRAME, frontPts), r: 0.13 },
  { name: 'port', f: PORT_FRAME, pts: planar(PORT_FRAME, sidePts(-1)), r: 0.085 },
  { name: 'star', f: STAR_FRAME, pts: planar(STAR_FRAME, sidePts(1)), r: 0.085 },
  { name: 'eyebrowP', f: ROOF_FRAME, pts: planar(ROOF_FRAME, browPts(-1)), r: 0.06 },
  { name: 'eyebrowS', f: ROOF_FRAME, pts: planar(ROOF_FRAME, browPts(1)), r: 0.06 },
];
/** The same, as ship-space points, for anything that wants triangles. */
export const openingWorld = (o) => o.pts.map((p) => at(o.f, p[0], p[1]));

/**
 * The openings as the shader wants them: a plane, two in-plane axes, and four
 * half-planes whose minimum is the distance to the edge. Convex quads only.
 */
export function openingUniforms() {
  return OPENINGS.map((o) => {
    const e = [];
    for (let i = 0; i < 4; i++) {
      const a = o.pts[i], b = o.pts[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      // Inside is to the left of a counter-clockwise edge.
      e.push([-dy / l, dx / l, (dy * a[0] - dx * a[1]) / l]);
    }
    return { o: o.f.o, x: o.f.x, y: o.f.y, z: o.f.z, e };
  });
}

/**
 * The dash is three flat panels: a centre bay for the rear monitor and a wing
 * either side, yawed in so the outboard instruments face the pilot. Its top
 * edge is laid along a line of constant y / d, which is what makes the coaming
 * read as one straight horizon from the seat although it wraps around.
 */
export const DASH = {
  slope: -0.420,            // y / d of the top of the coaming
  dC: 0.800, xC: 0.170,     // centre bay
  dW: 0.625, xW: 0.800,     // wing tips
  tilt: 0.36,               // lean back, radians
  drop: 0.030,              // panel top below the coaming top
};
export const dashD = (x) => {
  const a = Math.abs(x);
  return a <= DASH.xC ? DASH.dC : DASH.dC + (DASH.dW - DASH.dC) * (a - DASH.xC) / (DASH.xW - DASH.xC);
};
/** Frame on a wing panel; origin at the inboard top corner, x toward starboard. */
export function wingFrame(side) {
  const a = E(side * DASH.xC, 0, DASH.dC), b = E(side * DASH.xW, 0, DASH.dW);
  const along = norm(sub(b, a));                          // outboard
  const r = side > 0 ? along : along.map((v) => -v);      // starboard
  const out = norm(cross(r, [0, 1, 0]));                  // toward the pilot, level
  const n = norm([out[0] * Math.cos(DASH.tilt), Math.sin(DASH.tilt), out[2] * Math.cos(DASH.tilt)]);
  return frame(E(side * DASH.xC, DASH.slope * DASH.dC - DASH.drop, DASH.dC), n);
}
export const wingSpan = Math.hypot(DASH.xW - DASH.xC, DASH.dW - DASH.dC);

/** The rear monitor: sized and leaned so the tube faces the eye square on. */
export const CRT = (() => {
  const o = E(0, -0.374, 0.706), n = norm(sub(EYE, o));
  // Two degrees off square, so the glass mirrors the dark behind the pilot's
  // shoulder and never the windscreen.
  const f = frame(o, [n[0], n[1] - 0.035, n[2]]);
  return { f, hx: 0.1060, hy: 0.0662 };
})();

export const LAYOUT = { DASH, CRT, FRONT, OPENINGS };
