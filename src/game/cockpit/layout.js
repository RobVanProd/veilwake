// Dimensions, in ship space, in metres. +X starboard, +Y up, -Z forward.
//
// The eye is at EYE and everything is laid out by what it subtends from there,
// because the only question that matters about a cockpit part is where it lands
// in the frame. `E(x, y, d)` is a point x to starboard, y above and d ahead of
// the eye; x / d and y / d are then its position in the image.
//
// The design was drawn as a picture, 1672 x 941. `P(px, py, d)` is the point d
// metres ahead that lands on pixel (px, py) of that picture, at the field of view
// the ship has when she is cruising at 58 m/s. At rest the lens is a little
// longer and crops it by six per cent; flat out it is wider and shows more wall.
//
// The openings are data and not just holes in a mesh. Three things read them:
// the model, which puts frames round them; the baker, which only lets sky in
// through them and aims rays at them; and the surface shader, which reflects
// them, so the window you see in wet paint is the window.

import { frame, into, at, norm, shift, offset } from './kit.js';

/** Must match CAMERA_DEFAULTS.eye in camera.js. */
export const EYE = [0, 0.55, 1.9];
export const E = (x, y, d) => [x, EYE[1] + y, EYE[2] - d];
/** Degrees: baseFov + fovAtMaxSpeed * 58 / 210, from camera.js. */
export const CRUISE_FOV = 62 + 12 * 58 / 210;
const S = Math.tan(CRUISE_FOV * Math.PI / 360);
export const PICTURE = { w: 1672, h: 941 };
export const pictureU = (px) => (px - 836) / 470.5 * S;
export const pictureV = (py) => (470.5 - py) / 470.5 * S;
export const P = (px, py, d) => E(pictureU(px) * d, pictureV(py) * d, d);
/** The same for the coordinates the design is dimensioned in: image units at 62 degrees. */
const K = S / Math.tan(31 * Math.PI / 180);

/** The canopy: one plane, raked so its top is nearer the pilot. d = d0 - rake * y. */
export const FRONT = { d0: 1.06, rake: 0.12 };
export const FRONT_FRAME = frame(E(0, 0, FRONT.d0), [0, -FRONT.rake, 1]);
/** Where the sight line through image point (u, v) meets the canopy plane. */
export const onFront = (u, v) => { const d = FRONT.d0 / (1 + FRONT.rake * v); return E(u * d, v * d, d); };

/** Counter-clockwise from the lower right, as the pilot sees it. */
const OCT = [[0.835, -0.325], [0.97, -0.12], [0.97, 0.19], [0.76, 0.55], [-0.76, 0.55], [-0.97, 0.19], [-0.97, -0.12], [-0.835, -0.325]];
/** Its edges, by index. */
export const EDGE = { LOW_S: 0, SIDE_S: 1, HIGH_S: 2, TOP: 3, HIGH_P: 4, SIDE_P: 5, LOW_P: 6, SILL: 7 };
export const TAIL_D = -0.62;

/** Corner lists are in frame coordinates, counter-clockwise from inside. */
const planar = (f, pts) => {
  const q = pts.map((p) => into(f, p).slice(0, 2));
  let a = 0; for (let i = 0; i < q.length; i++) { const u = q[i], v = q[(i + 1) % q.length]; a += u[0] * v[1] - v[0] * u[1]; }
  return a < 0 ? q.reverse() : q;
};

const CANOPY = planar(FRONT_FRAME, OCT.map(([x, y]) => onFront(x * K, y * K)));
/** How far each edge's beam reaches outward from the glass. */
export const BEAM = [0.112, 0.112, 0.186, 0.092, 0.186, 0.112, 0.112, 0.020];
/** The frame's own outline: the canopy, with the two lower beams carried straight on down past the sill to the deck. */
export const FRAME = offset(CANOPY, [0, 0, 0, 0, 0, 0, 0, 0.30]);
/** The hull behind the frame: an eight-sided tube running aft from the beams' outer edges. */
export const HULL = offset(FRAME, BEAM).map(([x, y]) => at(FRONT_FRAME, x, y, -0.014));
/**
 * Frame on hull wall i: x along the wall counter-clockwise from its first
 * corner, y the distance ahead of the eye, z into the cabin.
 */
export function wall(i) {
  const a = HULL[i], b = HULL[(i + 1) % 8], x = norm([b[0] - a[0], b[1] - a[1], 0]);
  return { f: { o: [a[0], a[1], EYE[2]], x, y: [0, 0, -1], z: [-x[1], x[0], 0] }, w: Math.hypot(b[0] - a[0], b[1] - a[1]), d0: EYE[2] - a[2], d1: EYE[2] - b[2] };
}
/**
 * Lights in the hull aft of the frame, by the wall they are in: x along the
 * wall, d ahead of the eye. All of them are outside the picture at every field
 * of view the ship has, and they are most of how it is lit: the frame's faces
 * look aft, and only these throw daylight on them.
 */
const roofMid = wall(EDGE.TOP).w / 2;
export const HULL_LIGHTS = {
  [EDGE.SIDE_P]: { x0: 0.070, x1: 0.480, d0: -0.22, d1: 0.555 },
  [EDGE.SIDE_S]: { x0: wall(EDGE.SIDE_S).w - 0.480, x1: wall(EDGE.SIDE_S).w - 0.070, d0: -0.22, d1: 0.555 },
  [EDGE.TOP]: { x0: roofMid - 0.46, x1: roofMid + 0.46, d0: -0.22, d1: 0.555 },
};
const light = (i) => { const s = HULL_LIGHTS[i]; return [wall(i).f, [[s.x0, s.d0], [s.x1, s.d0], [s.x1, s.d1], [s.x0, s.d1]]]; };

const opening = (name, f, pts) => ({ name, f, pts });
export const OPENINGS = [opening('front', FRONT_FRAME, CANOPY), opening('port', ...light(EDGE.SIDE_P)), opening('star', ...light(EDGE.SIDE_S)), opening('roof', ...light(EDGE.TOP))];
/** The same, as ship-space points, for anything that wants triangles. */
export const openingWorld = (o) => o.pts.map((p) => at(o.f, p[0], p[1]));
/** Number of edges of each, and in all: the shader unrolls over these. */
export const EDGES = OPENINGS.map((o) => o.pts.length);
export const NEDGE = EDGES.reduce((a, b) => a + b, 0);

/**
 * The openings as the shader wants them: a plane, two in-plane axes, and a
 * half-plane per edge whose minimum is the distance to the edge. Any convex
 * polygon will do.
 */
export function openingUniforms() {
  return OPENINGS.map((o) => {
    const e = o.pts.map((a, i) => {
      const b = o.pts[(i + 1) % o.pts.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      // Inside is to the left of a counter-clockwise edge.
      return [-dy / l, dx / l, (dy * a[0] - dx * a[1]) / l];
    });
    return { o: o.f.o, x: o.f.x, y: o.f.y, z: o.f.z, e };
  });
}

/**
 * The three displays. Each is a real rectangle: the poses are the least-squares
 * fit of one to the corners in the drawing, with the outer two yawed six degrees
 * in toward the pilot. hx, hy are the housing's half size; the glass is inset.
 */
const RAD = Math.PI / 180;
function display(name, u, v, d, yaw, tilt, roll, hx, hy) {
  const c = Math.cos(tilt * RAD), n = [Math.sin(yaw * RAD) * c, Math.sin(tilt * RAD), Math.cos(yaw * RAD) * c];
  const f = shift(frame(E(u * d, v * d, d), n), 0, 0, 0, roll * RAD);
  return { name, f, hx, hy, gx: hx - 0.0235, gy: hy - 0.0215, sink: 0.0085 };
}
export const DISPLAYS = [
  display('flight', -0.542, -0.375, 0.74, 6, 22.7, -1.2, 0.1739, 0.1386),
  display('audio', 0.008, -0.396, 0.74, 0, 28.4, 0, 0.2190, 0.1335),
  display('cloud', 0.557, -0.391, 0.74, -6, 25.2, 1.2, 0.1618, 0.1276),
];
/** A point on the glass, u and v from 0 to 1, v up. */
export const onGlass = (D, u, v) => at(D.f, (u * 2 - 1) * D.gx, (v * 2 - 1) * D.gy, -D.sink);

export const LAYOUT = { FRONT, OPENINGS, DISPLAYS, CRUISE_FOV };
