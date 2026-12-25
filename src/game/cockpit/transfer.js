// The baked light, as a file.
//
//   "VWPR" | u32 json length | json | deflate-raw(filtered planes)
//
// Six RGBA8 layers the size of the atlas. Everything positive is stored as a
// square root against a per-channel scale; every directional coefficient is
// stored as a ratio to the channel it modulates, which is what keeps the dark
// corners smooth in eight bits. The planes are stored one channel at a time
// behind a left/up predictor, which about halves what deflate alone manages.
//
//   0  R sqrt D0            GBA D1 D2 D3 / D0       direct sky, order 0 and 1
//   1  R D4  G D5  B D7  A D8, all / D0             direct sky, order 2
//   2  R D6 / D0   G occlusion   B sqrt E0   A sqrt E1
//   3  RGB sqrt B0                  A sqrt E2       bounced sky colour
//   4  RGB B1 B2 B3 / B0            A sqrt E3
//   5  sqrt E4  sqrt E5  sqrt E6  sqrt E7           lamps and screens, bounces included
//
// Used by the browser to read and by tools/bake_cockpit.mjs to write.

export const LAYERS = 6;
const MAGIC = 0x52505756;   // 'VWPR'

const predict = (a, b, c) => { const p = a + b - c; return p < Math.min(a, b) ? Math.min(a, b) : p > Math.max(a, b) ? Math.max(a, b) : p; };

/** Interleaved RGBA layers -> predicted planes. */
export function filter(data, w, h, layers = LAYERS) {
  const out = new Uint8Array(data.length); let o = 0;
  for (let l = 0; l < layers; l++) for (let ch = 0; ch < 4; ch++) {
    const base = l * w * h * 4 + ch;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = base + (y * w + x) * 4, a = x ? data[i - 4] : 0, b = y ? data[i - w * 4] : 0, c = x && y ? data[i - w * 4 - 4] : 0;
      out[o++] = data[i] - (x && y ? predict(a, b, c) : a || b);
    }
  }
  return out;
}
export function unfilter(src, w, h, layers = LAYERS) {
  const out = new Uint8Array(w * h * 4 * layers); let o = 0;
  for (let l = 0; l < layers; l++) for (let ch = 0; ch < 4; ch++) {
    const base = l * w * h * 4 + ch;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = base + (y * w + x) * 4, a = x ? out[i - 4] : 0, b = y ? out[i - w * 4] : 0, c = x && y ? out[i - w * 4 - 4] : 0;
      out[i] = src[o++] + (x && y ? predict(a, b, c) : a || b);
    }
  }
  return out;
}

export function split(buf) {
  const v = new DataView(buf);
  if (v.getUint32(0, true) !== MAGIC) throw new Error('cockpit: transfer file is not a transfer file');
  const n = v.getUint32(4, true);
  return { head: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))), body: new Uint8Array(buf, 8 + n) };
}
export function join(head, body) {
  const j = new TextEncoder().encode(JSON.stringify(head)), out = new Uint8Array(8 + j.length + body.length), v = new DataView(out.buffer);
  v.setUint32(0, MAGIC, true); v.setUint32(4, j.length, true); out.set(j, 8); out.set(body, 8 + j.length); return out;
}

/** Fetch and unpack. Resolves to { head, data } or throws. */
export async function loadTransfer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`cockpit: no baked light at ${url} (${res.status})`);
  const { head, body } = split(await res.arrayBuffer());
  const raw = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  return { head, data: unfilter(raw, head.w, head.h) };
}

/**
 * The basis everything here is projected on. It has to be env_basis() in
 * frame.glsl.js, term for term: the baker projects windows on this one and the
 * shader dots the result with light projected on that one. The test runs both.
 */
export function shBasis(x, y, z, Y) {
  Y[0] = 0.282095; Y[1] = 0.488603 * y; Y[2] = 0.488603 * z; Y[3] = 0.488603 * x;
  Y[4] = 1.092548 * x * y; Y[5] = 1.092548 * y * z; Y[6] = 0.315392 * (3 * z * z - 1); Y[7] = 1.092548 * x * z; Y[8] = 0.546274 * (x * x - y * y);
  return Y;
}
