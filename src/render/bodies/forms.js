// Building bodies out of sheets.
//
//   const m = new Mesh();
//   m.sheet({ nu, nv, wrap, vert(u, v, o) { o.p...; } });
//   const geometry = m.geometry();
//
// Everything an animal is made of here is a grid that has been bent: a hull is a
// sheet closed on itself, a fin is one that is not, a tooth is a small one that
// comes to a point. Each vertex can carry two shapes (`p` and `q`, at rest and
// open) and gets a real normal for both, taken from its neighbours after the
// fact, so whatever a builder does to a surface the light finds out about it.

import * as THREE from 'three';

const STATION = 0;

/** What a builder fills in for one vertex. Reused; never kept. */
const makeVert = () => ({
  p: [0, 0, 0], q: null, qq: [0, 0, 0], s: 0, kind: 0, u: 0, v: 0,
  aux: [0, 0, 0, 0], skin: [1, 0, 0, 0], tone: [0, 0, 0, 0],
});

export class Mesh {
  /** @param {number} length metres from station 0 to station 1, for normals */
  constructor(length = 1) {
    this.length = length;
    this.p = []; this.q = []; this.n = []; this.m = []; this.part = []; this.aux = []; this.skin = []; this.tone = []; this.index = [];
    this.o = makeVert();
  }

  get count() { return this.p.length / 3; }
  get triangles() { return this.index.length / 3; }

  /**
   * @param {object} g
   * @param {number} g.nu quads along u, @param {number} g.nv quads along v
   * @param {boolean} g.wrap v closes on itself
   * @param {boolean} g.flip reverse the winding
   * @param {(u:number, v:number, o:object, i:number, j:number)=>void} g.vert
   * @param {(v:number)=>number} [g.nlift] optional sign for normals
   */
  sheet({ nu, nv, wrap = false, flip = false, vert, uAt = null }) {
    const base = this.count, cols = nv + 1, L = this.length, o = this.o;
    for (let i = 0; i <= nu; i++) {
      const u = uAt ? uAt(i / nu) : i / nu;
      for (let j = 0; j <= nv; j++) {
        const v = j / nv;
        o.q = null; o.s = 0; o.kind = 0; o.u = u; o.v = v;
        o.aux[0] = o.aux[1] = o.aux[2] = o.aux[3] = 0;
        o.skin[0] = 1; o.skin[1] = o.skin[2] = o.skin[3] = 0;
        o.tone[0] = o.tone[1] = o.tone[2] = o.tone[3] = 0;
        vert(u, wrap && j === nv ? 0 : v, o, i, wrap ? j % nv : j);
        const q = o.q || o.p;
        this.p.push(o.p[0], o.p[1], o.p[2]); this.q.push(q[0], q[1], q[2]);
        this.n.push(0, 0, 0); this.m.push(0, 0, 0);
        this.part.push(o.s, o.kind, o.u, wrap && j === nv ? 1 : o.v);
        this.aux.push(o.aux[0], o.aux[1], o.aux[2], o.aux[3]);
        this.skin.push(o.skin[0], o.skin[1], o.skin[2], o.skin[3]);
        this.tone.push(o.tone[0], o.tone[1], o.tone[2], o.tone[3]);
      }
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = base + i * cols + j, b = a + 1, c = a + cols, d = c + 1;
      // Alternate the diagonal so a smooth sheet has no grain.
      if ((i + j) & 1) { if (flip) this.index.push(a, c, b, b, c, d); else this.index.push(a, b, c, b, d, c); }
      else if (flip) this.index.push(a, c, d, a, d, b); else this.index.push(a, d, c, a, b, d);
    }
    this._normals(base, nu, nv, wrap, flip, L);
    return this;
  }

  _normals(base, nu, nv, wrap, flip, L) {
    const cols = nv + 1, sgn = flip ? 1 : -1;
    const at = (src, i, j) => {
      const k = base + i * cols + j;
      return [src[k * 3], src[k * 3 + 1], src[k * 3 + 2] - this.part[k * 4 + STATION] * L];
    };
    for (const [src, dst] of [[this.p, this.n], [this.q, this.m]]) {
      for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
        const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, nu);
        const j0 = wrap ? (j + nv - 1) % nv : Math.max(j - 1, 0), j1 = wrap ? (j + 1) % nv : Math.min(j + 1, nv);
        const a = at(src, i0, j), b = at(src, i1, j), c = at(src, i, j0), d = at(src, i, j1);
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2];
        let x = (uy * vz - uz * vy) * sgn, y = (uz * vx - ux * vz) * sgn, z = (ux * vy - uy * vx) * sgn;
        const l = Math.hypot(x, y, z);
        const k = (base + i * cols + j) * 3;
        if (l > 1e-9) { dst[k] = x / l; dst[k + 1] = y / l; dst[k + 2] = z / l; } else { dst[k + 2] = 1; }
      }
    }
  }

  /** Darken what sits below its surroundings. For hulls, where every fold is a height. */
  occlude(from, cols, rows, height, { reach = 3, gain = 1, wrap = true } = {}) {
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
      let sum = 0, n = 0;
      for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
        const ii = i + a; if (ii < 0 || ii > rows) continue;
        const jj = wrap ? ((j + b) % cols + cols) % cols : Math.min(Math.max(j + b, 0), cols);
        sum += height[ii * (cols + 1) + jj]; n++;
      }
      const d = sum / n - height[i * (cols + 1) + j];
      const k = (from + i * (cols + 1) + j) * 4;
      this.skin[k] = Math.min(1, Math.max(0.08, this.skin[k] * (1 - gain * d)));
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry(), n = this.count;
    const f32 = (a, k) => new THREE.BufferAttribute(new Float32Array(a), k);
    const s16 = (a) => { const o = new Int16Array(n * 4); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) o[i * 4 + c] = Math.round(a[i * 3 + c] * 32767); return new THREE.BufferAttribute(o, 4, true); };
    const u8 = (a) => { const o = new Uint8Array(n * 4); for (let i = 0; i < n * 4; i++) o[i] = Math.max(0, Math.min(255, Math.round(a[i] * 255))); return new THREE.BufferAttribute(o, 4, true); };
    g.setAttribute('position', f32(this.p, 3)); g.setAttribute('normal', s16(this.n));
    let two = false; for (let i = 0; i < this.p.length && !two; i++) two = this.p[i] !== this.q[i];
    if (two) { g.setAttribute('aOpen', f32(this.q, 3)); g.setAttribute('aOpenN', s16(this.m)); }
    g.setAttribute('aPart', f32(this.part, 4)); g.setAttribute('aAux', f32(this.aux, 4));
    g.setAttribute('aSkin', u8(this.skin)); g.setAttribute('aTone', u8(this.tone));
    g.setIndex(n > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.index), 1) : new THREE.BufferAttribute(new Uint16Array(this.index), 1));
    // Bodies are posed on the GPU, so any bound taken from here would be a lie.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), this.length * 1.4);
    return g;
  }
}

/** Cubic through (x, y) pairs, flat outside, no overshoot. For profiles. */
export function curve(pts) {
  const n = pts.length, m = new Array(n).fill(0);
  const d = (i) => (pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]);
  for (let i = 1; i < n - 1; i++) { const a = d(i - 1), b = d(i); m[i] = a * b <= 0 ? 0 : (2 * a * b) / (a + b); }
  m[0] = d(0); m[n - 1] = d(n - 2);
  return (x) => {
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0; while (x > pts[i + 1][0]) i++;
    const h = pts[i + 1][0] - pts[i][0], t = (x - pts[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}
