// Prepares a photo for the reader: grey, its background made white (shade, a dark paper), and the drawn lines of a table taken out.
// The reader takes a table's lines for letters and loses whole rows because of them.
import jpeg from 'jpeg-js';
import zlib from 'node:zlib';

export function decode(bytes) {
  const { width: w, height: h, data: d } = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 400, maxResolutionInMP: 9 }), g = new Uint8Array(w * h);
  for (let i = 0, k = 0; i < g.length; i++, k += 3) g[i] = (d[k] * 77 + d[k + 1] * 150 + d[k + 2] * 29) >> 8;
  return { w, h, g };
}
export function clean({ w, h, g }) {
  const W = w + 1, sum = new Float64Array(W * (h + 1)); for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + s; } }
  // each point beside the light around it: ink is darker than its surroundings, whatever the light there is
  const R = Math.max(12, Math.round(w / 40)), dark = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1); for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), m = (sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0]) / ((x1 - x0) * (y1 - y0)), v = g[y * w + x]; dark[y * w + x] = v < m * 0.93 ? 1 : 0; out[y * w + x] = Math.max(0, Math.min(255, 255 - ((m * 0.97 - v) * 255) / (m * 0.55 + 1))); } }
  // a drawn line: ink without a break for longer than any letter. A line on a slope moves a point up or down, so its neighbours count too
  const P = Math.max(1, Math.round(w / 900)), cut = new Uint8Array(w * h), at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && dark[y * w + x];
  const run = (n, m, min, get, set) => { for (let a = 0; a < n; a++) for (let b = 0; b < m;) { if (!get(a, b)) { b++; continue; } let e = b; while (e < m && get(a, e)) e++; if (e - b >= min) for (let k = b; k < e; k++) set(a, k); b = e; } };
  const across = (y, x) => { for (let k = -P; k <= P; k++) if (at(x, y + k)) return true; return false; }, down = (x, y) => { for (let k = -P; k <= P; k++) if (at(x + k, y)) return true; return false; };
  run(h, w, Math.round(w * 0.16), across, (y, x) => { cut[y * w + x] = 1; }); run(w, h, Math.max(45, Math.round(w * 0.055)), down, (x, y) => { cut[y * w + x] = 1; });
  // the ends of a sloping line are shorter than that: thin ink that goes on from what was taken out
  const thin = (x, y) => { let n = 1; for (let k = 1; k <= 4 * P && at(x, y - k); k++) n++; for (let k = 1; k <= 4 * P && at(x, y + k); k++) n++; return n <= 3 * P + 1; };
  for (const dir of [1, -1]) for (let i = 0; i < w; i++) { const x = dir > 0 ? i : w - 1 - i, b = x - dir; if (b < 0 || b >= w) continue; for (let y = 0; y < h; y++) if (dark[y * w + x] && !cut[y * w + x] && (cut[y * w + b] || (y && cut[(y - 1) * w + b]) || (y < h - 1 && cut[(y + 1) * w + b])) && thin(x, y)) cut[y * w + x] = 1; }
  for (let i = 0; i < out.length; i++) if (cut[i]) out[i] = 255;
  return { w, h, g: out };
}
export function scale({ w, h, g }, k) {
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { const fy = Math.min(h - 1, y / k), a = fy | 0, a1 = Math.min(h - 1, a + 1), q = fy - a; for (let x = 0; x < W; x++) { const fx = Math.min(w - 1, x / k), b = fx | 0, b1 = Math.min(w - 1, b + 1), p = fx - b; o[y * W + x] = (g[a * w + b] * (1 - p) + g[a * w + b1] * p) * (1 - q) + (g[a1 * w + b] * (1 - p) + g[a1 * w + b1] * p) * q; } }
  return { w: W, h: H, g: o };
}
// as a PNG file, the form the reader takes
export function png({ w, h, g }) {
  const raw = Buffer.alloc((w + 1) * h); for (let y = 0; y < h; y++) raw.set(g.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t, 'latin1'), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(zlib.crc32(b), b.length + 4); return o; }, head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(raw, { level: 1 })), part('IEND', Buffer.alloc(0))]);
}
