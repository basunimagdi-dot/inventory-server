// Puts the names of the warehouse beside the names of QuickBooks: «اترا فيرت · 500ملي» is «اترا فيرت ٥٠٠ ملل» there.
// Only the same name with the same size is sure; what is near is asked about once, and the rest is left alone.
import { key } from './read.js';

const UNIT = [[/^(كيلو|كجم|ك|كج|kg)$/, 1000, 'g'], [/^(جرام|جم|ج|gm?)$/, 1, 'g'], [/^(لتر|ل|l)$/, 1000, 'm'], [/^(ملل|ملي|مللي|مل|سم|سم3|ml|cc)$/, 1, 'm']], unit = (w) => UNIT.find(([r]) => r.test(w));
const PART = { 'نص': 0.5, 'نصف': 0.5, 'ربع': 0.25 };
// «منتج مثال ٢٠/٢٠/٢٠ ١ كيلو» -> { name: 'منتجمثال', nums: '20/20/20', size: 'g1000' }
export function sized(name, size = '') {
  const words = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).toLowerCase().replace(/[\u064b-\u0652\u0640\u200e\u200f]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىئ]/g, 'ي').replace(/ؤ/g, 'و').replace(/ايدها|edta/g, ' ').replace(/(\d)([^\d./٪%\s])/g, '$1 $2').replace(/([^\d./\s-])(\d)/g, '$1 $2').replace(/[()_*+،,:]/g, ' ').split(/\s+/).filter(Boolean);
  const take = (w) => { for (let i = w.length - 1; i >= 0; i--) { const u = unit(w[i]); if (!u) continue; const p = w[i - 1], n = PART[p] ?? (/^\d+(\.\d+)?$/.test(p || '') ? +p : null); w.splice(n === null ? i : i - 1, n === null ? 1 : 2); return u[2] + Math.round((n ?? 1) * u[1] * 1000) / 1000; } return ''; };
  const s = words(size), w = words(name), a = take(s) || '', b = take(w); return { size: a || b, name: w.filter((x) => !/\d/.test(x)).join('').replace(/[^\p{L}]/gu, ''), nums: w.filter((x) => /\d/.test(x)).map((x) => x.replace(/[%٪]/g, '')).join('/').split(/[/\-]/).filter(Boolean).sort((x, y) => x - y).join('/') };
}
// how many letters have to be changed to make a out of b, up to a limit
function far(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1; let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const r = [i]; for (let j = 1; j <= b.length; j++) r[j] = Math.min(r[j - 1] + 1, p[j] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = r; } return p[b.length];
}
// W: the warehouse, Q: QuickBooks, each { id, name, size? } -> { sure: [[w, q]], ask: [{ id, like: [q] }], none: [w] }
export function pairUp(W, Q) {
  const q = Q.map((x) => ({ id: x.id, ...sized(x.name) })), out = { sure: [], ask: [], none: [] };
  for (const w of W) {
    const s = sized(w.name, w.size), same = q.filter((x) => x.name === s.name && x.size === s.size && x.nums === s.nums); if (same.length === 1) { out.sure.push([w.id, same[0].id]); continue; }
    const like = same.length ? same : q.filter((x) => x.size === s.size || !s.size || !x.size).map((x) => ({ x, d: x.name === s.name ? (x.nums === s.nums ? 0 : 0.5) : x.name.length > 3 && s.name.length > 3 && (x.name.startsWith(s.name) || s.name.startsWith(x.name)) ? 1 : far(x.name, s.name, 2) })).filter((o) => o.d <= (s.name.length > 5 ? 2 : 1)).sort((a, b) => a.d - b.d).slice(0, 4).map((o) => o.x);
    if (like.length) out.ask.push({ id: w.id, like: like.map((x) => x.id) }); else out.none.push(w.id);
  }
  const used = new Map(); for (const [w, x] of out.sure) used.set(x, [...(used.get(x) || []), w]); // two of the warehouse for one there: asked
  for (const [x, l] of used) if (l.length > 1) { out.sure = out.sure.filter((p) => p[1] !== x); for (const w of l) out.ask.push({ id: w, like: [x] }); }
  return out;
}
export const norm = key;
