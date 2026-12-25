// A photo of the suppliers' balances -> its lines. What is read from a photo is a proposal: the owner sees the table and corrects
// it, and it can't be approved while the lines don't add up to the total that is written on it.
import { key, latin } from './read.js';

const NUM = /^[-–—(]?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?\)?-?$|^[-–—(]?\d+(?:\.\d{1,2})?\)?-?$/, MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const digits = (s) => latin(s).replace(/٬/g, ',').replace(/٫/g, '.').replace(/[−‐‑]/g, '-');
// «1,234.50» -> piasters; brackets or a minus on either side: below zero
export function money(s) { const t = digits(s).replace(/\s|ج\.?م\.?|جنيه/g, ''); if (!NUM.test(t)) return null; const n = Math.round(Number(t.replace(/[^\d.]/g, '')) * 100); return n <= 1e13 ? (/[-–—(]/.test(t) && n ? -n : n) : null; }
const strict = (s) => /^[-(]?\d{1,3}(,\d{3})*\.\d\d\)?$/.test(digits(s)); // the way QuickBooks writes an amount
const iso = (y, m, d) => { y = Number(y); if (y < 100) y += 2000; const t = new Date(Date.UTC(y, m - 1, d)); return y > 2000 && y < 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === Number(d) ? t.toISOString().slice(0, 10) : null; };
// the day of the balances: over the column in QuickBooks, or a written date
export function dayOf(text) {
  const t = digits(text); let m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2})\s*[,.]?\s*(\d{4}|\d{2})\b/i.exec(t); if (m) return iso(m[3], MON.indexOf(m[1].toLowerCase()) + 1, m[2]);
  m = /(\d{4})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})/.exec(t); if (m) return iso(m[1], +m[2], m[3]);
  m = /(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})/.exec(t); return m ? iso(m[3], +m[2], m[1]) : null;
}
const TOTAL = /^(total|totai|tota1|totals|الاجمالي|اجمالي|المجموع|مجموع|الجمله)/, OURS = /vendor|مورد/i;
const OTHER = /customer balance|sales by|open invoices|transaction (list|detail)|profit\s*&|balance sheet|cash flows|statement of|مديوني|العملاء|مبيعات|تحصيل/i;
const mid = (w) => (w.y0 + w.y1) / 2, over = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), ar = (s) => /[\u0621-\u064a]/.test(s), la = (s) => /[A-Za-z]/.test(s);
// words of one line as they are read: from the right, and what is Latin or a figure inside it from the left
function text(ws) {
  const out = []; let run = []; const flush = () => { out.push(...run.reverse()); run = []; };
  const list = [...ws].sort((a, b) => b.x1 - a.x1); if (!list.some((w) => ar(w.t))) return list.reverse().map((w) => w.t).join(' ');
  for (const w of list) if (/[A-Za-z0-9]/.test(w.t)) run.push(w); else { flush(); out.push(w); } flush();
  return out.map((w) => w.t).join(' ');
}
// the lines of a page: what the reader called a line, and pieces of one line that it kept apart
function linesOf(pg) {
  const ls = pg.lines.map((l) => ({ ws: l, y: l.reduce((n, w) => n + mid(w), 0) / l.length, h: Math.max(...l.map((w) => w.y1 - w.y0)) })).sort((a, b) => a.y - b.y), out = [];
  for (const l of ls) { const p = out.at(-1); if (p && Math.abs(p.y - l.y) < Math.min(p.h, l.h) * 0.5 && !p.ws.some((a) => l.ws.some((b) => over(a, b) > 4))) { p.ws.push(...l.ws); p.h = Math.max(p.h, l.h); } else out.push({ ...l, ws: [...l.ws] }); }
  return out;
}

// how many letters must change to make one name of the other
function apart(a, b) { let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; } return p[b.length]; }
// QuickBooks and Excel draw «محمد», and the end of «احمد», as one joined sign, and the reader takes it for one of these. Always for him to look at.
const JOINED = { ...Object.fromEntries(['د', 'عد', 'كد', 'مد', 'ند', 'حد', 'لد', 'عمد', 'ﷴ', 'محد', 'ممد'].map((x) => [x, 'محمد'])), امد: 'احمد' };
// known.all: names we already have (customers, suppliers of before), to write a name the way it is written there. known.suppliers: the
// names of the lists before; a name read a little wrong is one of them when no other comes near it.
export function readPhoto(pages, known = {}) {
  const names = new Map((known.all || []).map((n) => [key(n), n])), before = [...new Map((known.suppliers || []).map((n) => [key(n), n]))], rows = [], totals = [], head = []; let title = '';
  const like = (list) => { const l = before.map(([k, n]) => ({ n, d: Math.min(...list.map((x) => apart(x, k) / Math.max(x.length, k.length))) })).sort((a, b) => a.d - b.d); return l[0]?.d <= 0.36 && (l.length < 2 || l[1].d - l[0].d >= 0.15) ? l[0].n : null; };
  const trim = (s) => s.replace(/^[\s.|،,:_"'\-]+|[\s|:_"'\-]+$/g, '').trim(), conf = (ws) => { const n = ws.reduce((m, w) => m + w.t.length, 0); return n ? ws.reduce((m, w) => m + w.c * w.t.length, 0) / n : 0; };
  for (const pg of pages) {
    const lines = linesOf(pg), again = linesOf({ lines: pg.names }), good = (w) => w.c > 40 && money(w.t) != null && /\d{3}|\.\d/.test(digits(w.t)), at = [...pg.figures, ...pg.lines.flat()].filter(good);
    // the column of the amounts: where most of them are, one under the other
    const col = at.map((w) => ({ w, n: at.filter((x) => over(x, w) > 0).length })).sort((a, b) => b.n - a.n)[0]; if (!col || col.n < 2) { head.push(...lines.map((l) => text(l.ws))); continue; }
    const same = at.filter((x) => over(x, col.w) > 0), band = { x0: Math.min(...same.map((w) => w.x0)), x1: Math.max(...same.map((w) => w.x1)) }, inBand = (w) => over(w, band) > (w.x1 - w.x0) * 0.5; let open = false;
    for (const l of lines) {
      const near = (w) => Math.abs(mid(w) - l.y) < l.h * 0.6, pick = (ws) => ws.filter((w) => inBand(w) && money(w.t) != null).sort((a, b) => b.t.length - a.t.length)[0], A = pick(l.ws), B = pick(pg.figures.filter((w) => near(w) && w.c > 20)), a = A && money(A.t), b = B && money(B.t);
      const v = B && strict(B.t) ? b : A && strict(A.t) ? a : a ?? b ?? null, all = text(l.ws), said = (ws) => ws.filter((w) => !inBand(w) && (/[\p{L}\d]/u.test(w.t) || w.t === '-')).map((w) => (JOINED[w.t] ? { ...w, t: JOINED[w.t], c: Math.min(w.c, 39) } : w));
      // the name twice: as it was read with everything, and in the other size. Two readings may make the same mistake in a small, blurred
      // photo, so both must be certain as well
      const ws1 = said(l.ws.filter((w) => w !== A)), box = ws1.length ? { y: ws1.reduce((n, w) => n + mid(w), 0) / ws1.length } : l, two = again.map((x) => ({ ws: said(x.ws), d: Math.abs(x.y - box.y) })).filter((x) => x.ws.length && x.d < l.h * 0.5).sort((x, y) => x.d - y.d)[0]?.ws || [];
      const n1 = trim(text(ws1)), n2 = trim(text(two)), k1 = key(n1), k2 = key(n2), latin1 = ws1.some((w) => la(w.t)), agree = k1 && k1 === k2;
      if (v == null || Math.max(k1.length, k2.length) < 2 || !/\p{L}/u.test(n1 + n2)) { if (!open) head.push(all); else if (v == null && k1.length > 2 && !/^page/i.test(n1)) rows.push({ name: n1, v: null, sure: false }); else if (v != null && k1.length < 2) rows.push({ name: '', v, sure: false }); continue; }
      open = true; if (TOTAL.test(k1) || TOTAL.test(k2)) { totals.push(v); continue; }
      const have = names.get(k1) || names.get(k2), old = have ? null : like([k1, k2].filter((k) => k.length > 2)), better = conf(two) + (latin1 && ar(n2) ? 40 : 0) > conf(ws1) + 4 && k2.length > 2;
      const amount = a != null && b != null ? a === b : (B && strict(B.t) && B.c > 80) || (A && strict(A.t) && A.c > 80);
      rows.push({ name: have || old || (better ? n2 : n1), v, sure: !!amount && (!!have || (agree && !/\d/.test(n1) && Math.min(...[...ws1, ...two].map((w) => w.c)) >= 84)) });
    }
  }
  while (rows.length && rows.at(-1).v == null) rows.pop(); // the foot of the page
  title = head.find((h) => OURS.test(h) || OTHER.test(h)) || ''; const words = head.join('\n');
  return { title: title.split(' ').filter((w) => /\p{L}|&/u.test(w)).join(' ').slice(0, 80), kind: OURS.test(words) ? 'vendor' : OTHER.test(words) ? 'other' : '', asOf: dayOf(words), rows, total: totals.length ? totals.at(-1) : null };
}

// ---------- the photos as a file ----------
// They are kept as one PDF with a photo on each page, so «open the file» works as for any other report. Only JPEG: the screen makes
// every photo a JPEG, upright and of a suitable size, before it sends it.
export function jpegSize(b) {
  if (b.length < 200 || b.readUInt16BE(0) !== 0xffd8) return null;
  for (let i = 2; i + 9 < b.length;) { if (b[i] !== 0xff) return null; const m = b[i + 1]; if (m === 0xff) { i++; continue; } if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), n: b[i + 9] }; if (m === 0xd9 || m === 0xda) return null; i += 2 + b.readUInt16BE(i + 2); }
  return null;
}
const MARK = '%photos of the app\n';
export function photosPdf(jpgs) {
  const out = [Buffer.from('%PDF-1.4\n' + MARK)], at = []; let size = out[0].length; const put = (x) => { const b = Buffer.isBuffer(x) ? x : Buffer.from(x, 'latin1'); out.push(b); size += b.length; }, obj = (n, ...x) => { at[n] = size; put(`${n} 0 obj\n`); x.forEach(put); put('\nendobj\n'); };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>'); obj(2, `<< /Type /Pages /Count ${jpgs.length} /Kids [${jpgs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  jpgs.forEach((b, i) => {
    const { w, h, n } = jpegSize(b), k = 595 / Math.max(w, 1), W = 595, H = Math.round(h * k), id = 3 + i * 3, draw = `q ${W} 0 0 ${H} 0 0 cm /P Do Q`;
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`); obj(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(id + 2, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /Device${n === 1 ? 'Gray' : 'RGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${b.length} >>\nstream\n`, b, '\nendstream');
  });
  const start = size, n = at.length; put(`xref\n0 ${n}\n0000000000 65535 f \n${at.slice(1).map((x) => String(x).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(out);
}
// the photos back out of the file: the lengths are written before each one, so nothing inside a photo is searched
export function photosOf(pdf) {
  if (!pdf.subarray(0, 60).includes(MARK)) return []; const out = [];
  for (let i = 0; ;) { const a = pdf.indexOf('/Filter /DCTDecode /Length ', i); if (a < 0) return out; const m = /^(\d+) >>\nstream\n/.exec(pdf.subarray(a + 27, a + 60).toString('latin1')); if (!m) return out; const s = a + 27 + m[0].length, e = s + Number(m[1]); out.push(pdf.subarray(s, e)); i = e; }
}
