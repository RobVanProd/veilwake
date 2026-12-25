// Holes in the cloud.
//
//   const carve = new CarveVolume();
//   carve.recentre(camX, camY, camZ);            // mass space, once per step
//   carve.capsule(a, b, { radius, amount });      // push vapour out of a tube
//   carve.step(t);                                // the medium closes over
//   carve.flush(renderer);                        // upload what changed
//
// --- why the first attempt could not do this --------------------------------
//
// The renderer used to carve by passing sixteen spheres to the march and testing
// every one of them at every density sample. That is why only the Listener ever
// had a corridor, why it was a string of beads sixteen beads long, and why the
// ship — which writes a new segment every tenth of a second — could not have one
// at all. The cost was linear in the number of holes, so the number of holes had
// to be tiny, so nothing the player did could leave a mark.
//
// Here the holes are a *field*, the same as the cloud is. One texture fetch per
// density sample whether the sky holds one hole or ten thousand, and it is
// cheaper than the loop it replaces.
//
// --- mass space -------------------------------------------------------------
//
// The volume does not live in world space. It lives in the frame the cloud
// bodies are advected in, `world + wind * t`, so a hole drifts with the mass it
// was punched through instead of sliding out of it at 12 m/s. The volume's
// period divides the shape noise's, which divides ORIGIN_QUANTUM, so the wrapped
// advection offset and the recentred origin both address the same texel and
// there is no seam anywhere.
//
// --- one set of bytes -------------------------------------------------------
//
// `data` is what the GPU samples and what `sample()` reads. GAME_VISION's first
// pillar is that the medium the player sees is the medium the creatures sense,
// and a hole is the sharpest possible test of it: if the player can see out
// through the hole they just made, so can everything else.

/** Cells per axis, and metres per cell. Period is 4096 x 2048 x 4096 m. */
export const CARVE = {
  NX: 320, NY: 160, NZ: 320,
  CELL: 12.8,
  BRICK: 16,
  /** Byte that means "undisturbed". Above it vapour is missing, below it piled. */
  NEUTRAL: 64,
  /** Bytes per unit of carve. 2.0 is the most a hole can hold. */
  UNIT: 95,
  PILE_UNIT: 63,
  /** The most a rim piles up. Past half scale it is new cloud; see billow(). */
  RIM_PILE: 0.5,
  /** Seconds for one unit of carve to heal, and for a full pile-up to relax. */
  HEAL: 120,
  SETTLE: 26,
};
CARVE.PX = CARVE.NX * CARVE.CELL;
CARVE.PY = CARVE.NY * CARVE.CELL;
CARVE.PZ = CARVE.NZ * CARVE.CELL;

const { NX, NY, NZ, CELL, BRICK, NEUTRAL, UNIT, PILE_UNIT } = CARVE;
const BX = NX / BRICK, BY = NY / BRICK, BZ = NZ / BRICK;
const BRICK_M = BRICK * CELL;
const mod = (a, n) => ((a % n) + n) % n;

/** Steps over which every live brick is healed once. 60 at 120 Hz is 2 Hz. */
const HEAL_PHASES = 60;

export class CarveVolume {
  constructor() {
    this.data = new Uint8Array(NX * NY * NZ).fill(NEUTRAL);
    const n = BX * BY * BZ;
    this.active = new Uint8Array(n);
    this.dirty = new Uint8Array(n);
    this.dirtyList = [];
    this.live = [];                        // indices of active bricks
    this.bx = new Int32Array(n);           // absolute brick coordinates
    this.by = new Int32Array(n);
    this.bz = new Int32Array(n);
    this.healedAt = new Float64Array(n);
    this.owed = new Float32Array(n);       // fractional bytes not yet applied
    this.owedPile = new Float32Array(n);
    this.cx = 0; this.cy = 0; this.cz = 0; // window centre, brick units
    this.now = 0;
    this.phase = 0;
    this.revision = 0;
    this.puffs = [];                       // new cloud, until it has settled
    this.texture = null;
  }

  // --- addressing ----------------------------------------------------------

  _inWindow(bx, by, bz) {
    return Math.abs(bx - this.cx) < BX / 2 && Math.abs(by - this.cy) < BY / 2 && Math.abs(bz - this.cz) < BZ / 2;
  }

  /**
   * Keep the window on the camera. Coordinates are mass space, metres.
   *
   * Bricks are toroidal, so moving costs nothing except clearing what fell off
   * the trailing edge. A hole left four kilometres behind is gone when you come
   * back, which is also roughly how long it would have taken to close.
   */
  recentre(x, y, z) {
    const cx = Math.round(x / BRICK_M), cy = Math.round(y / BRICK_M), cz = Math.round(z / BRICK_M);
    if (cx === this.cx && cy === this.cy && cz === this.cz) return;
    this.cx = cx; this.cy = cy; this.cz = cz;
    for (let k = this.live.length - 1; k >= 0; k--) {
      const b = this.live[k];
      if (!this._inWindow(this.bx[b], this.by[b], this.bz[b])) this._clearBrick(b, k);
    }
  }

  /** Window centre in mass space, metres. The shader masks by distance to it. */
  centre(out) {
    out.x = this.cx * BRICK_M; out.y = this.cy * BRICK_M; out.z = this.cz * BRICK_M;
    return out;
  }

  _brickIndex(bx, by, bz) { return mod(bx, BX) + BX * (mod(by, BY) + BY * mod(bz, BZ)); }

  _claim(bx, by, bz) {
    const b = this._brickIndex(bx, by, bz);
    if (this.active[b] && (this.bx[b] !== bx || this.by[b] !== by || this.bz[b] !== bz)) {
      this._clearBrick(b, this.live.indexOf(b));
    }
    if (!this.active[b]) {
      this.active[b] = 1;
      this.bx[b] = bx; this.by[b] = by; this.bz[b] = bz;
      this.healedAt[b] = this.now;
      this.owed[b] = 0; this.owedPile[b] = 0;
      this.live.push(b);
    }
    return b;
  }

  _touch(b) { if (!this.dirty[b]) { this.dirty[b] = 1; this.dirtyList.push(b); } }

  _clearBrick(b, k) {
    const ox = (b % BX) * BRICK, oy = (Math.floor(b / BX) % BY) * BRICK, oz = Math.floor(b / (BX * BY)) * BRICK;
    for (let z = 0; z < BRICK; z++) for (let y = 0; y < BRICK; y++) {
      const o = ox + NX * ((oy + y) + NY * (oz + z));
      this.data.fill(NEUTRAL, o, o + BRICK);
    }
    this.active[b] = 0;
    this._touch(b);
    if (k >= 0) { this.live[k] = this.live[this.live.length - 1]; this.live.pop(); }
  }

  // --- making holes --------------------------------------------------------

  /**
   * Push the vapour out of a capsule, and pile some of it up around the rim.
   *
   * The profile is a paraboloid rather than a plateau, and that is what makes a
   * hole close convincingly: healing subtracts evenly, so the contour where the
   * cloud begins again walks inward and the tunnel narrows to a thread before it
   * shuts. A flat-bottomed profile would fade everywhere at once, which is a
   * decal being turned off rather than weather coming back.
   *
   * @param {{x,y,z}} a  mass space
   * @param {{x,y,z}} b
   * `lobes` is how far from round the hole is, as a fraction of its radius. Looking
   * down a tunnel you see the narrowest it gets in each direction, and noise that
   * differs from slice to slice averages that to a perfect circle whatever its
   * size: it was measured at 2 % out of round with the wall six metres rough. So
   * the shape is in the bore, and turns slowly along it.
   *
   * @param {{radius:number, amount?:number, pile?:number, taper?:number, lobes?:number}} o
   *   `amount` up to 2. The visible wall sits where the profile crosses about
   *   0.48, and one unit heals in CARVE.HEAL seconds, so amount sets lifetime.
   *   `taper` scales the radius at `b`.
   */
  capsule(a, b, { radius, amount = 1, pile = 0.6, taper = 1, lobes = 0 }) {
    const RIM = pile > 0 ? 1.5 : 1;
    const reach = radius * RIM * Math.max(1, taper) * (1 + lobes);
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const L2 = dx * dx + dy * dy + dz * dz;
    // Across the bore: level, and square to that. A bore straight up has no level.
    let ux = 0, uz = 0, vx = 0, vy = 0, vz = 0;
    const flat = Math.hypot(dx, dz), shaped = lobes > 0 && flat > 1e-3, far2 = (RIM * (1 + lobes)) ** 2;
    if (shaped) {
      const L = Math.sqrt(L2);
      ux = -dz / flat; uz = dx / flat;
      vx = -uz * dy / L; vy = (uz * dx - ux * dz) / L; vz = ux * dy / L;
    }
    // A function of where it is, so that one stamp meets the next.
    const turn = (a.x * 0.7 + a.y * 0.4 + a.z * 0.6) * 0.0022;
    const c2 = Math.cos(turn), s2 = Math.sin(turn), c3 = Math.cos(1 - turn * 1.7), s3 = Math.sin(1 - turn * 1.7);
    const c5 = Math.cos(2 + turn * 2.3), s5 = Math.sin(2 + turn * 2.3);
    const lo = (p, q) => Math.floor((Math.min(p, q) - reach) / CELL - 0.5);
    const hi = (p, q) => Math.ceil((Math.max(p, q) + reach) / CELL - 0.5);
    const x0 = lo(a.x, b.x), x1 = hi(a.x, b.x);
    const y0 = lo(a.y, b.y), y1 = hi(a.y, b.y);
    const z0 = lo(a.z, b.z), z1 = hi(a.z, b.z);
    const D = this.data;
    let wrote = false;

    // Brick by brick, so ownership and dirtiness are decided once per brick
    // rather than once per cell.
    for (let Bz = Math.floor(z0 / BRICK); Bz <= Math.floor(z1 / BRICK); Bz++)
      for (let By = Math.floor(y0 / BRICK); By <= Math.floor(y1 / BRICK); By++)
        for (let Bx = Math.floor(x0 / BRICK); Bx <= Math.floor(x1 / BRICK); Bx++) {
          if (!this._inWindow(Bx, By, Bz)) continue;
          let id = -1, touched = false;
          const zs = Math.max(z0, Bz * BRICK), ze = Math.min(z1, Bz * BRICK + BRICK - 1);
          const ys = Math.max(y0, By * BRICK), ye = Math.min(y1, By * BRICK + BRICK - 1);
          const xs = Math.max(x0, Bx * BRICK), xe = Math.min(x1, Bx * BRICK + BRICK - 1);
          for (let k = zs; k <= ze; k++) {
            const pz = (k + 0.5) * CELL - a.z;
            for (let j = ys; j <= ye; j++) {
              const py = (j + 0.5) * CELL - a.y;
              const row = NX * (mod(j, NY) + NY * mod(k, NZ));
              for (let i = xs; i <= xe; i++) {
                const px = (i + 0.5) * CELL - a.x;
                let u = L2 > 0 ? (px * dx + py * dy + pz * dz) / L2 : 0;
                u = u < 0 ? 0 : u > 1 ? 1 : u;
                const ex = px - dx * u, ey = py - dy * u, ez = pz - dz * u;
                const r = radius * (1 + (taper - 1) * u);
                const e2 = ex * ex + ey * ey + ez * ez;
                let q2 = e2 / (r * r);
                if (q2 >= far2) continue;
                if (shaped && q2 > 0.04) {
                  const k = 1 / Math.sqrt(e2), c = (ex * ux + ez * uz) * k, s = (ex * vx + ey * vy + ez * vz) * k;
                  const a2 = c * c - s * s, b2 = 2 * c * s, a3 = a2 * c - b2 * s, b3 = a2 * s + b2 * c;
                  const a5 = a2 * a3 - b2 * b3, b5 = a2 * b3 + b2 * a3;
                  const m = 1 + lobes * (0.45 * (a2 * c2 - b2 * s2) + 0.33 * (a3 * c3 - b3 * s3) + 0.22 * (a5 * c5 - b5 * s5));
                  q2 /= m * m;
                }
                if (q2 >= RIM * RIM) continue;
                if (id < 0) id = this._claim(Bx, By, Bz);
                const o = mod(i, NX) + row;
                const old = D[o];
                if (q2 < 1) {
                  const v = NEUTRAL + amount * (1 - q2) * UNIT;
                  if (v > old) { D[o] = v > 255 ? 255 : v; touched = true; }
                } else if (old <= NEUTRAL) {
                  const w = (Math.sqrt(q2) - 1) / (RIM - 1);      // 0 at the wall, 1 at the rim's edge
                  const v = NEUTRAL - pile * CARVE.RIM_PILE * PILE_UNIT * 4 * w * (1 - w);
                  if (v < old) { D[o] = v; touched = true; }
                }
              }
            }
          }
          if (touched) { this._touch(id); wrote = true; }
        }
    if (wrote) this.revision++;
    return wrote;
  }

  /**
   * Heap vapour up until there is cloud where there was none.
   *
   * The lower half of the pile scale thickens cloud that is already there, which
   * is all a rim should do. The upper half makes it, out of the same noise as
   * the rest of the sky, so what a creature pushes in front of it is weather and
   * not a grey ball. It never fills a hole: something that has been through is
   * still open behind it.
   *
   * @param {{x,y,z}} c  mass space
   * @param {{radius:number, amount?:number}} o  `amount` 0 to 1, how solid
   */
  billow(c, { radius, amount = 1 }) {
    const lo = (p) => Math.floor((p - radius) / CELL - 0.5), hi = (p) => Math.ceil((p + radius) / CELL - 0.5);
    const D = this.data, R2 = radius * radius;
    let wrote = false;
    for (let Bz = Math.floor(lo(c.z) / BRICK); Bz <= Math.floor(hi(c.z) / BRICK); Bz++)
      for (let By = Math.floor(lo(c.y) / BRICK); By <= Math.floor(hi(c.y) / BRICK); By++)
        for (let Bx = Math.floor(lo(c.x) / BRICK); Bx <= Math.floor(hi(c.x) / BRICK); Bx++) {
          if (!this._inWindow(Bx, By, Bz)) continue;
          let id = -1, touched = false;
          for (let k = Bz * BRICK; k < (Bz + 1) * BRICK; k++) {
            const ez = (k + 0.5) * CELL - c.z;
            for (let j = By * BRICK; j < (By + 1) * BRICK; j++) {
              const ey = (j + 0.5) * CELL - c.y, yz = ey * ey + ez * ez;
              if (yz >= R2) continue;
              const row = NX * (mod(j, NY) + NY * mod(k, NZ));
              for (let i = Bx * BRICK; i < (Bx + 1) * BRICK; i++) {
                const ex = (i + 0.5) * CELL - c.x, q2 = (ex * ex + yz) / R2;
                if (q2 >= 1) continue;
                if (id < 0) id = this._claim(Bx, By, Bz);
                const o = mod(i, NX) + row, old = D[o];
                if (old > NEUTRAL) continue;
                // Rounded, for the reason capsule() is: it has to come apart
                // from the outside in, and a flat one goes out like a lamp.
                const v = NEUTRAL - PILE_UNIT * Math.min(1, 1.15 * amount * (1 - q2));
                if (v < old) { D[o] = v; touched = true; }
              }
            }
          }
          if (touched) { this._touch(id); wrote = true; }
        }
    if (wrote) { this.revision++; this.puffs.push({ x: c.x, y: c.y, z: c.z, r: radius, until: this.now + CARVE.SETTLE + 1 }); }
    return wrote;
  }

  /** Whether there may be cloud here that the weather knows nothing about. */
  get billowing() { return this.puffs.length > 0 && this.live.length > 0; }

  /** The box all of it is in, mass space, so that a ray nowhere near pays nothing. */
  billowBox(centre, half) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of this.puffs) {
      const q = [p.x, p.y, p.z];
      for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q[i] - p.r); hi[i] = Math.max(hi[i], q[i] + p.r); }
    }
    centre.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
    half.set((hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2).addScalar(CELL);
  }

  // --- closing -------------------------------------------------------------

  /** Advance the clock and heal one phase of the live bricks. */
  step(t) {
    this.now = t;
    while (this.puffs.length && this.puffs[0].until < t) this.puffs.shift();
    this.phase = (this.phase + 1) % HEAL_PHASES;
    for (let k = this.live.length - 1; k >= 0; k--) {
      const b = this.live[k];
      if (b % HEAL_PHASES !== this.phase) continue;
      const dt = t - this.healedAt[b];
      this.healedAt[b] = t;
      const heal = this.owed[b] + dt * UNIT / CARVE.HEAL;
      const settle = this.owedPile[b] + dt * CARVE.RIM_PILE * PILE_UNIT / CARVE.SETTLE;
      const h = Math.floor(heal), s = Math.floor(settle);
      this.owed[b] = heal - h; this.owedPile[b] = settle - s;
      if (h === 0 && s === 0) continue;
      this._heal(b, k, h, s);
    }
  }

  _heal(b, k, h, s) {
    const D = this.data;
    const ox = (b % BX) * BRICK, oy = (Math.floor(b / BX) % BY) * BRICK, oz = Math.floor(b / (BX * BY)) * BRICK;
    let alive = false;
    for (let z = 0; z < BRICK; z++) for (let y = 0; y < BRICK; y++) {
      let o = ox + NX * ((oy + y) + NY * (oz + z));
      for (const e = o + BRICK; o < e; o++) {
        const v = D[o];
        if (v > NEUTRAL) { D[o] = v - h > NEUTRAL ? (alive = true, v - h) : NEUTRAL; }
        else if (v < NEUTRAL) { D[o] = v + s < NEUTRAL ? (alive = true, v + s) : NEUTRAL; }
      }
    }
    this.revision++;
    this._touch(b);
    if (!alive) {
      this.active[b] = 0;
      this.live[k] = this.live[this.live.length - 1]; this.live.pop();
    }
  }

  reset() {
    this.puffs.length = 0;
    for (let k = this.live.length - 1; k >= 0; k--) this._clearBrick(this.live[k], k);
    this.revision++;
  }

  // --- reading -------------------------------------------------------------

  /** Raw byte at a mass-space point, trilinear, exactly as the sampler does it. */
  sample(x, y, z) {
    if (this.live.length === 0) return NEUTRAL;
    const u = x / CELL - 0.5, v = y / CELL - 0.5, w = z / CELL - 0.5;
    const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
    const fx = u - i, fy = v - j, fz = w - k;
    const i0 = mod(i, NX), i1 = mod(i + 1, NX);
    const j0 = NX * mod(j, NY), j1 = NX * mod(j + 1, NY);
    const k0 = NX * NY * mod(k, NZ), k1 = NX * NY * mod(k + 1, NZ);
    const D = this.data;
    const a = D[i0 + j0 + k0] * (1 - fx) + D[i1 + j0 + k0] * fx;
    const b = D[i0 + j1 + k0] * (1 - fx) + D[i1 + j1 + k0] * fx;
    const c = D[i0 + j0 + k1] * (1 - fx) + D[i1 + j0 + k1] * fx;
    const d = D[i0 + j1 + k1] * (1 - fx) + D[i1 + j1 + k1] * fx;
    return (a * (1 - fy) + b * fy) * (1 - fz) + (c * (1 - fy) + d * fy) * fz;
  }

  // --- the GPU half --------------------------------------------------------

  createTexture(THREE) {
    const t = new THREE.Data3DTexture(this.data, NX, NY, NZ);
    t.format = THREE.RedFormat;
    t.type = THREE.UnsignedByteType;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    this.texture = t;
    return t;
  }

  /**
   * Upload dirty bricks straight out of the live array.
   *
   * By hand rather than through `needsUpdate`, which would re-send all sixteen
   * megabytes because a ship moved six metres. A brick is four kilobytes and a
   * busy frame touches a dozen of them.
   */
  flush(renderer) {
    if (this.dirtyList.length === 0) return 0;
    const props = renderer.properties.get(this.texture);
    if (!props.__webglTexture) {
      renderer.initTexture(this.texture);
      this._clearDirty();
      return -1;
    }
    const gl = renderer.getContext();
    renderer.state.bindTexture(gl.TEXTURE_3D, props.__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, NX);
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, NY);
    for (const b of this.dirtyList) {
      const ox = (b % BX) * BRICK, oy = (Math.floor(b / BX) % BY) * BRICK, oz = Math.floor(b / (BX * BY)) * BRICK;
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, ox);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, oy);
      gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, oz);
      gl.texSubImage3D(gl.TEXTURE_3D, 0, ox, oy, oz, BRICK, BRICK, BRICK, gl.RED, gl.UNSIGNED_BYTE, this.data);
    }
    for (const p of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES]) gl.pixelStorei(p, 0);
    const n = this.dirtyList.length;
    this._clearDirty();
    return n;
  }

  _clearDirty() {
    for (const b of this.dirtyList) this.dirty[b] = 0;
    this.dirtyList.length = 0;
  }

  stats() { return { bricks: this.live.length, dirty: this.dirtyList.length, revision: this.revision }; }
}

// ---------------------------------------------------------------------------
// Who makes the holes
// ---------------------------------------------------------------------------

/**
 * The hole the player's own ship leaves.
 *
 * Radius and lifetime both grow with speed, so this is Pillar 2 in one object:
 * at a crawl the cloud closes round the hull and hides you, and at a sprint you
 * are drawing a hundred-metre tunnel that points at yourself and stays open for
 * a minute. Nothing scripts that trade — the creatures look through the same
 * density the hole was cut from.
 *
 * The bow stamp leads the ship by half a second. Without it the wall of a cloud
 * stays shut until the camera is inside it and the hole only exists behind you,
 * where you cannot see it; with it the vapour is seen to *part*.
 */
export class ShipWake {
  constructor(opts = {}) {
    this.cfg = {
      minSpeed: 9,
      radius: 20, radiusPerSpeed: 0.42, radiusMax: 78,
      amount: 0.62, amountPerSpeed: 0.0048, amountMax: 1.25,
      lead: 0.55, spacing: 7,
      ...opts,
    };
    this._last = { x: 0, y: 0, z: 0, has: false };
    this._a = { x: 0, y: 0, z: 0 };
    this._b = { x: 0, y: 0, z: 0 };
  }

  /** @param {CarveVolume} vol  @param {{x,y,z}} p mass space  @param {{x,y,z}} v m/s */
  update(vol, p, v) {
    const c = this.cfg, l = this._last;
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed < c.minSpeed) { l.has = false; return false; }
    if (l.has) {
      const d2 = (p.x - l.x) ** 2 + (p.y - l.y) ** 2 + (p.z - l.z) ** 2;
      if (d2 < c.spacing * c.spacing) return false;
      // A teleport — a restart, a test — is not a flight path.
      if (d2 > 400 * 400) l.has = false;
    }
    const radius = Math.min(c.radius + speed * c.radiusPerSpeed, c.radiusMax);
    const amount = Math.min(c.amount + speed * c.amountPerSpeed, c.amountMax);
    const a = this._a, b = this._b;
    if (l.has) { a.x = l.x; a.y = l.y; a.z = l.z; } else { a.x = p.x; a.y = p.y; a.z = p.z; }
    vol.capsule(a, p, { radius, amount, pile: 0.75, lobes: 0.26 });
    b.x = p.x + v.x * c.lead; b.y = p.y + v.y * c.lead; b.z = p.z + v.z * c.lead;
    vol.capsule(p, b, { radius, amount, pile: 0, taper: 0.45, lobes: 0.26 });
    l.x = p.x; l.y = p.y; l.z = p.z; l.has = true;
    return true;
  }

  reset() { this._last.has = false; }
}
