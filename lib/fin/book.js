// Opens an Excel workbook (.xlsx) and gives its sheets as rows of plain values. It runs in a thread of its own, like the PDF
// reader: a file made to blow up costs that thread, not the app.
import zlib from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const MAX = 160 * 1048576, MAX_SHEETS = 5000;
const odd = (code = 'broken') => Object.assign(new Error(code), { code });
function unzip(b) {
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw odd();
  const n = b.readUInt16LE(e + 10), files = new Map(); let p = b.readUInt32LE(e + 16), left = MAX;
  for (let i = 0; i < n; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw odd();
    if (b.readUInt16LE(p + 8) & 1) throw odd('password');
    const how = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), ln = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    files.set(b.toString('utf8', p + 46, p + 46 + ln), { how, size, at }); p += 46 + ln + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return { has: (f) => files.has(f), text(f) {
    const x = files.get(f); if (!x) return '';
    const s = x.at + 30 + b.readUInt16LE(x.at + 26) + b.readUInt16LE(x.at + 28), raw = b.subarray(s, s + x.size);
    let t; try { t = x.how === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, left) }); } catch (err) { throw odd(err.code === 'ERR_BUFFER_TOO_LARGE' ? 'big' : 'broken'); }
    left -= t.length; if (left <= 0) throw odd('big'); return t.toString('utf8');
  } };
}
const plain = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (_, h, d, n) => (n ? { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[n.toLowerCase()] : String.fromCodePoint(Math.min(0x10ffff, h ? parseInt(h, 16) : +d))));
const words = (x) => [...x.matchAll(/<(?:x:)?t(?:\s[^>]*)?>([^<]*)<\/(?:x:)?t>/g)].map((m) => plain(m[1])).join('');
const col = (ref) => { let n = 0; for (const c of ref) { const k = c.charCodeAt(0) - 64; if (k < 1 || k > 26) break; n = n * 26 + k; } return n - 1; };
// -> [{ name, rows: [[value]] }]; numbers are numbers, words are text, an empty cell is null
export function readBook(b) {
  const z = unzip(b), main = z.text('xl/workbook.xml'); if (!main) throw odd();
  const rel = new Map([...z.text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => [/\sId="([^"]*)"/.exec(m[0])?.[1], (/\sTarget="([^"]*)"/.exec(m[0])?.[1] || '').replace(/^\/?(xl\/)?/, 'xl/')]));
  const strings = [...z.text('xl/sharedStrings.xml').matchAll(/<(?:x:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:x:)?si>/g)].map((m) => words(m[1].replace(/<(?:x:)?rPh[\s\S]*?<\/(?:x:)?rPh>/g, '')));
  const sheets = [...main.matchAll(/<(?:x:)?sheet\s[^>]*>/g)].map((m) => ({ name: plain(/\sname="([^"]*)"/.exec(m[0])?.[1] || ''), file: rel.get(/\sr:id="([^"]*)"/.exec(m[0])?.[1]) }));
  if (sheets.length > MAX_SHEETS) throw odd('big');
  return sheets.map(({ name, file }) => {
    const rows = [], x = z.text(file);
    for (const m of x.matchAll(/<(?:x:)?c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:x:)?c>)/g)) {
      const at = /\br="([A-Z]{1,3})(\d{1,7})"/.exec(m[1]); if (!at || !m[2]) continue;
      const type = /\bt="(\w+)"/.exec(m[1])?.[1], v = /<(?:x:)?v(?:\s[^>]*)?>([^<]*)<\/(?:x:)?v>/.exec(m[2])?.[1];
      let val = null;
      if (type === 's') val = strings[+v] ?? null; else if (type === 'inlineStr') val = words(m[2]); else if (type === 'str') val = v === undefined ? null : plain(v); else if (type === 'e') val = null; else if (v !== undefined) val = Number(v);
      if (val === null || val === '' || Number.isNaN(val)) continue;
      const r = +at[2] - 1, c = col(at[1]); if (r > 100000 || c > 400) throw odd('big');
      (rows[r] ||= [])[c] = val;
    }
    return { name, rows: Array.from(rows, (r) => r || []) };
  });
}
if (!isMainThread && workerData?.book) { try { parentPort.postMessage({ sheets: readBook(Buffer.from(workerData.book)) }); } catch (e) { parentPort.postMessage({ error: ['password', 'big'].includes(e.code) ? e.code : 'broken' }); } }
export function sheetsOf(bytes, { ms = 60000 } = {}) {
  return new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { book: new Uint8Array(bytes) }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const fail = (code) => { clearTimeout(t); w.terminate(); no(odd(code)); }, t = setTimeout(() => fail('slow'), ms);
    w.on('message', (m) => { clearTimeout(t); w.terminate(); m.error ? no(odd(m.error)) : ok(m.sheets); }); w.on('error', () => fail('broken')); w.on('exit', () => fail('broken'));
  });
}
