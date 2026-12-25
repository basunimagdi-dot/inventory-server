// Backups: the file format, automatic copies kept on the server, and checking/restoring a file.
//   nightly-YYYY-MM-DD.json.gz   one a day (the last 14 are kept)
//   before-<time>.json.gz        taken by itself before any import or restore (the last 10 are kept)
//   .upload-<user>-<id>.part     a file the owner is sending from his device, removed after use
// Pictures can make a copy hundreds of megabytes, so nothing here holds a whole copy in memory.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable, Transform, pipeline as streamPipeline } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { LOCK, logRow, newId, primeClock } from './tx.js';
import { COLLECTIONS } from './rules.js';
import { TABLES as FIN, relive, migrateFin } from './fin/store.js';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEEP = { nightly: 14, before: 10 };
const NAME_RE = /^(nightly|before)-[0-9T-]{10,24}\.json\.gz$/;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
// The same kinds of file the app stores: pictures and stocktake sheets.
const MIME_RE = /^(image\/[a-z+.-]+|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|text\/csv)$/;
export class BackupError extends Error {}
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Next to the app folder, so an update of the app never touches it; inside it if that is not writable.
let dir = null;
export function backupDir() {
  if (dir) return dir;
  for (const d of [process.env.BACKUP_DIR, path.join(app, '..', 'inventory-backups'), path.join(app, 'backups')].filter(Boolean)) {
    try { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); fs.accessSync(d, fs.constants.W_OK); return (dir = d); } catch { /* try the next one */ }
  }
  throw new BackupError('مفيش مكان على السيرفر تتحفظ فيه النسخة.');
}

// Writes the whole backup as JSON text, one record and one file at a time, from one consistent moment.
// pictures: false leaves the pictures and files out (a small file with all the records).
// hold: for the copy before an import. The pictures take long, so they are written first; then hold() stops everybody's
// saves, and the records are read after that: a save that was accepted meanwhile is in the copy.
// finance: false leaves «التحليل المالي» out, for a general manager who doesn't see it.
export async function writeBackup(out, { pictures = true, finance = true, hold } = {}) {
  // wait for a slow reader, and stop if it went away
  const put = async (s) => {
    if (out.destroyed) throw new Error('backup reader closed');
    if (out.write(s)) return;
    await new Promise((ok, no) => {
      const end = (f, v) => () => { out.off('drain', yes); out.off('close', gone); f(v); }, yes = end(ok), gone = end(no, new Error('backup reader closed'));
      out.on('drain', yes); out.on('close', gone);
    });
  };
  const c = await pool.connect(), begin = () => c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'), sent = new Set();
  let docs = 0;
  const records = async () => {
    const { rows } = await c.query('SELECT collection, id, data FROM docs ORDER BY collection, created_at, id');
    const by = {};
    for (const r of rows) (by[r.collection] ||= []).push({ id: r.id, data: r.data });
    await put(`"exportedAt":${JSON.stringify(new Date().toISOString())},"collections":{`);
    let n = 0;
    for (const [k, list] of Object.entries(by)) await put(`${n++ ? ',' : ''}${JSON.stringify(k)}:${JSON.stringify(list)}`);
    await put('}');
    docs = rows.length;
    if (!finance) return;
    // the finance reports: their tables, and then the PDF files themselves, one at a time
    await put(',"finance":{'); n = 0;
    for (const t of FIN.filter((t) => t !== 'fin_files')) await put(`${n++ ? ',' : ''}"${t}":${JSON.stringify((await c.query(`SELECT to_jsonb(t) AS r FROM ${t} t ORDER BY id`)).rows.map((r) => r.r))}`);
    await put('},"financeFiles":['); n = 0;
    if (pictures) for (const { id } of (await c.query('SELECT id FROM fin_files ORDER BY created_at, id')).rows) {
      const f = (await c.query('SELECT id, name, bytes, created_at, created_by FROM fin_files WHERE id = $1', [id])).rows[0];
      await put((n++ ? ',' : '') + JSON.stringify({ id: f.id, name: f.name, created_at: f.created_at, created_by: f.created_by, data: f.bytes.toString('base64') }));
    }
    await put(']');
  };
  const files = async () => {
    for (const { id } of (await c.query('SELECT id FROM assets ORDER BY created_at, id')).rows) {
      const a = !sent.has(id) && (await c.query('SELECT id, mime, name, bytes FROM assets WHERE id = $1', [id])).rows[0];
      if (!a) continue;
      await put((sent.size ? ',' : '') + JSON.stringify({ id: a.id, mime: a.mime, ...(a.name ? { name: a.name } : {}), data: a.bytes.toString('base64') }));
      sent.add(id);
    }
  };
  try {
    await begin();
    if (hold) {
      await put('{"assets":[');
      await files();
      await c.query('COMMIT'); // this connection is kept: with everybody waiting there may be no other one to get
      await hold();
      await begin();
      await files(); // the few that arrived meanwhile
      await put('],');
      await records();
      await put('}');
    } else {
      await put('{');
      await records();
      await put(',"assets":[');
      if (pictures) await files();
      await put(']}');
    }
    await c.query('COMMIT');
    return { docs, assets: sent.size };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// How big the data is: the records as text, and the pictures and files.
export async function dataSize() {
  const { rows } = await pool.query(`SELECT (SELECT coalesce(sum(octet_length(data::text)), 0) FROM docs)::float8 AS data,
    (SELECT count(*) FROM assets)::int AS files, (SELECT coalesce(sum(octet_length(bytes)), 0) FROM assets)::float8 AS pictures,
    (SELECT coalesce(sum(octet_length(bytes)), 0) FROM fin_files)::float8 AS reports, (${FIN.filter((t) => t !== 'fin_files').map((t) => `(SELECT count(*) FROM ${t})`).join(' + ')})::float8 * 300 AS finance`);
  return rows[0];
}
// The copies share the disk with the database and with the other site on the server, so they must never fill it.
// RESERVE is the comfortable free space; least() is what must really stay free after writing this much.
const MB = 1048576, RESERVE = (Number(process.env.BACKUP_RESERVE_MB) || 1500) * MB;
const least = (need) => Math.min(need * 2, 300 * MB);
export const freeSpace = () => { const s = fs.statfsSync(backupDir()); return s.bavail * s.bsize; };
const copies = (kind) => fs.readdirSync(backupDir()).filter((f) => NAME_RE.test(f) && f.startsWith(kind + '-')).sort().reverse();
const drop = (f) => fs.rmSync(path.join(backupDir(), f), { force: true });
const prune = (kind) => copies(kind).slice(KEEP[kind]).forEach(drop);
const noRoom = () => new BackupError('مفيش مساحة كفاية على السيرفر لنسخة الأمان، فمحصلش أي تغيير. لازم مساحة تفضى على السيرفر الأول.');
// When space is short the oldest copies go first, only as many as it takes, and none if that would not be enough.
// For the comfortable space a week of nights stays; when the new copy itself doesn't fit, the last few.
function makeRoom(need, using) {
  const old = (before, nightly) => [...copies('before').slice(before).reverse(), ...copies('nightly').slice(nightly).reverse()].filter((f) => f !== using).map((f) => [f, fs.statSync(path.join(backupDir(), f)).size]);
  let left = freeSpace() - need;
  for (const [want, list] of [[RESERVE, old(5, 7)], [least(need), old(2, 3)]]) {
    if (left + list.reduce((n, [, size]) => n + size, 0) < want) continue;
    for (const [f, size] of list) { if (left >= want) break; drop(f); left += size; console.log('disk space is short, removed the old copy', f); }
    if (left < RESERVE) console.warn(`disk space is low: ${Math.round(left / MB)} MB will be left after this copy`);
    return;
  }
  throw noRoom();
}
// extra: what the import itself is about to add. using: the copy being brought back, which must stay. hold: see writeBackup
export async function snapshot(kind, { extra = 0, using, hold } = {}) {
  const d = backupDir(), z = await dataSize();
  makeRoom((z.data + z.finance) * 0.3 + (z.pictures + z.reports) * 1.05 + extra, using);
  const stamp = kind === 'nightly' ? cairo().day : new Date().toISOString().slice(0, 23).replace(/[:.]/g, '-');
  const name = `${kind}-${stamp}.json.gz`, tmp = path.join(d, `.${name}.part`);
  const gz = zlib.createGzip(), file = fs.createWriteStream(tmp, { mode: 0o600 });
  const done = new Promise((ok, no) => { file.on('finish', ok); file.on('error', no); gz.on('error', no); });
  done.catch(() => {});
  gz.pipe(file);
  const work = writeBackup(gz, { hold });
  try { await Promise.race([work, done]); gz.end(); await done; } catch (e) {
    gz.destroy(); file.destroy();
    await work.catch(() => {}); // hold() may still be busy with the import's own connection
    fs.rmSync(tmp, { force: true }); throw e.code === 'ENOSPC' ? noRoom() : e;
  }
  fs.renameSync(tmp, path.join(d, name)); // a half-written copy never gets the final name
  prune(kind);
  return name;
}
// The first start of a version that changes the tables keeps a copy of the data as it was.
export async function beforeUpgrade() {
  const { rows } = await pool.query("SELECT to_regclass('docs') IS NOT NULL AND to_regclass('assets') IS NOT NULL AND to_regclass('login_tries') IS NULL AS old");
  if (!rows[0].old || !(await pool.query('SELECT 1 FROM docs LIMIT 1')).rowCount) return;
  try { await migrateFin(); console.log('copy before the update:', await snapshot('before')); } catch (e) { console.error('copy before the update:', e.message); }
}
export function listSnapshots() {
  const d = backupDir();
  return fs.readdirSync(d).filter((f) => NAME_RE.test(f)).map((f) => {
    const s = fs.statSync(path.join(d, f));
    return { name: f, kind: f.split('-')[0], size: s.size, at: s.mtime.toISOString() };
  }).sort((a, b) => (a.at < b.at ? 1 : -1));
}
export function snapshotPath(name) {
  if (!NAME_RE.test(String(name))) throw new BackupError('اسم النسخة مش صالح.');
  const p = path.join(backupDir(), name);
  if (!fs.existsSync(p)) throw new BackupError('النسخة دي مش موجودة على السيرفر.');
  return p;
}

function cairo(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
// One copy a day, after 2 at night Cairo time; a server that was off then takes it when it comes back.
let busy = false;
async function nightly() {
  if (busy) return;
  busy = true;
  try {
    const { day, hour } = cairo();
    if (hour >= 2 && !fs.existsSync(path.join(backupDir(), `nightly-${day}.json.gz`))) console.log('backup saved:', await snapshot('nightly'));
  } catch (e) { console.error('nightly backup:', e.message); } finally { busy = false; }
}
export function startNightly() {
  const run = () => { nightly(); dropStale(); };
  setTimeout(run, 20e3).unref();
  setInterval(run, 20 * 60e3).unref();
}

// ---------- a file sent from the owner's device, in pieces ----------
// nginx refuses anything over 60 MB in one request, and a phone can't hold a big file in memory, so the page
// sends the file piece by piece. The state is the file itself: its length says where to go on, also after a restart.
export const PIECE = 8 * MB, MAX_FILE = 4096 * MB;
const UP_RE = /^\.upload-\d+-[a-z0-9]{10,40}\.part$/;
const uploads = () => fs.readdirSync(backupDir()).filter((f) => UP_RE.test(f));
const HALF_RE = /^\.(nightly|before)-.*\.part$/; // a copy the server was stopped in the middle of
function dropStale() {
  try { for (const f of fs.readdirSync(backupDir()).filter((f) => UP_RE.test(f) || HALF_RE.test(f))) if (Date.now() - fs.statSync(path.join(backupDir(), f)).mtimeMs > 6 * 3600e3) drop(f); } catch (e) { console.error('old uploads:', e.message); }
}
export function uploadPath(userId, id) {
  const f = `.upload-${Number(userId)}-${id}.part`, p = path.join(backupDir(), f);
  if (!UP_RE.test(f) || !fs.existsSync(p)) throw new BackupError('الملف اللي بيترفع مبقاش موجود على السيرفر. ارفعه من الأول.');
  return p;
}
export function startUpload(userId, size) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new BackupError('الملف فاضي، مفيهوش أي بيانات. محصلش أي تغيير.');
  if (size > MAX_FILE) throw new BackupError('الملف أكبر من 4 جيجا، ومش هينفع يترفع من هنا.');
  dropStale();
  for (const f of uploads()) if (f.startsWith(`.upload-${Number(userId)}-`)) drop(f); // one at a time for each user
  if (freeSpace() - size < least(size)) throw new BackupError('مفيش مساحة كفاية على السيرفر للملف ده. محصلش أي تغيير.');
  const id = newId();
  fs.writeFileSync(path.join(backupDir(), `.upload-${Number(userId)}-${id}.part`), '', { mode: 0o600, flag: 'wx' });
  return id;
}
// Returns the length so far. The same piece sent again (its reply got lost) lands on the same place.
export async function addPiece(userId, id, at, buf) {
  const fh = await fs.promises.open(uploadPath(userId, id), 'r+');
  try {
    const { size } = await fh.stat();
    if (!Number.isSafeInteger(at) || at < 0 || at > size || !buf?.length) return size;
    if (at + buf.length > MAX_FILE) throw new BackupError('الملف أكبر من 4 جيجا، ومش هينفع يترفع من هنا.');
    await fh.write(buf, 0, buf.length, at);
    return Math.max(size, at + buf.length);
  } finally { await fh.close(); }
}
export function dropUpload(userId, id) { try { fs.rmSync(uploadPath(userId, id), { force: true }); } catch { /* already gone */ } }
// The whole file in one request: what the page did before pieces.
export async function saveStream(userId, stream) {
  const id = startUpload(userId, 1); let n = 0;
  try {
    const cap = new Transform({ transform(c, e, next) { n += c.length; next(n > MAX_FILE ? new BackupError('الملف كبير قوي.') : null, c); } });
    await pipeline(stream, cap, fs.createWriteStream(uploadPath(userId, id), { flags: 'r+' }));
    return id;
  } catch (e) { dropUpload(userId, id); throw e; }
}

// ---------- reading a backup file ----------
const broken = () => new BackupError('الملف ده مش نسخة احتياطية سليمة.');
const odd = () => new BackupError('الملف مش بالشكل المتوقع. اختار ملف نسخة احتياطية نزل من البرنامج.');
// Walks over JSON text as it arrives and gives one value at a time. Only the value being read is in memory.
class Reader {
  constructor(chunks) { this.src = chunks[Symbol.asyncIterator](); this.b = Buffer.alloc(0); this.i = 0; this.slash = -1; }
  async more() {
    for (;;) {
      const r = await this.src.next();
      if (r.done) return false;
      if (r.value.length) { this.b = r.value; this.i = 0; this.slash = this.b.indexOf(92); return true; }
    }
  }
  // the next byte that isn't a space, or -1 at the end
  async peek() {
    for (;;) {
      for (; this.i < this.b.length; this.i++) { const c = this.b[this.i]; if (c !== 32 && c !== 10 && c !== 13 && c !== 9) return c; }
      if (!(await this.more())) return -1;
    }
  }
  async one(...of) { const c = await this.peek(); if (!of.includes(c)) throw broken(); this.i++; return c; }
  async value(max, keep = true) {
    if (await this.peek() === -1) throw broken();
    const parts = []; let size = 0, depth = 0, str = false, esc = false, end = false;
    while (!end) {
      const { b } = this, from = this.i; let { i } = this;
      while (i < b.length && !end) {
        if (esc) { esc = false; i++; continue; }
        if (str) { // straight to the end of the text: a picture is one very long text
          if (this.slash !== -1 && this.slash < i) this.slash = b.indexOf(92, i);
          const q = b.indexOf(34, i), stop = q === -1 ? b.length : q;
          if (this.slash !== -1 && this.slash < stop) { i = this.slash + 1; esc = true; continue; }
          i = stop;
          if (q !== -1) { i++; str = false; end = !depth; }
          continue;
        }
        const c = b[i];
        if (c === 34) str = true;
        else if (c === 123 || c === 91) depth++;
        else if (c === 125 || c === 93) { if (!depth) { end = true; break; } if (!--depth) end = true; }
        else if (!depth && (c === 44 || c === 58 || c === 32 || c === 10 || c === 13 || c === 9)) { end = true; break; }
        i++;
      }
      if (keep) parts.push(b.subarray(from, i));
      size += i - from; this.i = i;
      if (size > max) throw new BackupError('الملف فيه بيان أكبر من المسموح.');
      if (!end && !(await this.more())) { if (depth || str || esc) throw broken(); end = true; }
    }
    if (!keep) return undefined;
    try { return JSON.parse(Buffer.concat(parts, size).toString('utf8')); } catch { throw broken(); }
  }
}
const MAX_DATA = 300 * MB, MAX_ASSET = 100 * MB;
async function* bytes(fh, at) {
  for (;;) { const b = Buffer.allocUnsafe(MB), { bytesRead: n } = await fh.read(b, 0, MB, at); if (!n) return; at += n; yield b.subarray(0, n); }
}
// Calls onAsset for each picture or file (and for each finance report, with its list's name), and returns the rest of the file as an object (data: false skips it).
async function walk(fh, onAsset, data = true) {
  const head = Buffer.alloc(2), gz = (await fh.read(head, 0, 2, 0)).bytesRead > 1 && head[0] === 0x1f && head[1] === 0x8b;
  const raw = bytes(fh, 0);
  const src = gz ? streamPipeline(Readable.from(raw), zlib.createGunzip({ chunkSize: MB / 4 }), () => {}) : raw;
  try {
    const r = new Reader(src), top = Object.create(null), seen = new Set();
    if (await r.peek() === 0xef) for (const x of [0xef, 0xbb, 0xbf]) await r.one(x); // a byte order mark some editors add
    if (await r.peek() === 91) throw odd();
    await r.one(123);
    if (await r.peek() === 125) r.i++;
    else do {
      const k = await r.value(1e5);
      if (typeof k !== 'string') throw broken();
      await r.one(58);
      if (k !== 'assets' && k !== 'financeFiles') { const v = await r.value(MAX_DATA, data); if (data) top[k] = v; continue; }
      if (seen.has(k)) throw odd();
      seen.add(k);
      if (await r.peek() !== 91) { if (await r.value(MAX_DATA)) throw odd(); continue; } // «assets»: null
      r.i++;
      if (await r.peek() === 93) r.i++;
      else do await onAsset(await r.value(MAX_ASSET), k); while (await r.one(44, 93) === 44);
    } while (await r.one(44, 125) === 44);
    if (await r.peek() !== -1) throw broken();
    return top;
  } catch (e) { throw e.code?.startsWith?.('Z_') || e.code === 'ERR_STREAM_PREMATURE_CLOSE' ? broken() : e; } finally { if (gz) src.destroy(); }
}

// ---------- importing ----------
const fileRefs = (c, d) => (c === 'items' ? [d.photo] : c === 'counts' ? d.photos || [] : c === 'inbox' ? (d.files || []).map((f) => f?.id) : c === 'settings' ? [d.logo] : []).filter((x) => x && typeof x === 'string'); // «photo» is empty text for an item without one
// Reads and checks the whole file. The file stays open until close(), so nothing can swap or remove it on the way.
export async function openBackup(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const assets = [], reports = [], raw = await walk(fh, (a, list) => {
      if (list === 'financeFiles') {
        if (!isPlain(a) || !/^[0-9a-f]{64}$/.test(a.id) || typeof a.name !== 'string' || typeof a.data !== 'string') throw odd();
        reports.push({ id: a.id, size: Math.floor(a.data.length * 3 / 4) }); return;
      }
      if (!isPlain(a) || typeof a.id !== 'string' || !ID_RE.test(a.id) || typeof a.data !== 'string') throw odd();
      if (!MIME_RE.test(a.mime || '')) throw new BackupError('فيه ملف جوه النسخة نوعه مش مدعوم.');
      assets.push({ id: a.id, size: Math.floor(a.data.length * 3 / 4) });
    });
    const collections = raw.collections || Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'exportedAt' && k !== 'finance'));
    if (!isPlain(collections)) throw odd();
    for (const [c, list] of Object.entries(collections)) {
      if (!COLLECTIONS.includes(c) || !Array.isArray(list)) throw odd();
      for (const d of list) if (!isPlain(d) || typeof d.id !== 'string' || !ID_RE.test(d.id) || !isPlain(d.data)) throw odd();
    }
    // a file from before the finance reports has none, and says nothing about them
    const finance = raw.finance ?? null;
    if (finance !== null) { if (!isPlain(finance)) throw odd(); for (const [t, list] of Object.entries(finance)) { if (!FIN.includes(t) || t === 'fin_files' || !Array.isArray(list)) throw odd(); for (const d of list) if (!isPlain(d) || typeof d.id !== 'string' || !ID_RE.test(d.id)) throw odd(); } }
    const docs = Object.values(collections).reduce((n, l) => n + l.length, 0);
    if (!docs && !assets.length) throw new BackupError('الملف فاضي، مفيهوش أي بيانات. محصلش أي تغيير.');
    const at = typeof raw.exportedAt === 'string' && !Number.isNaN(Date.parse(raw.exportedAt)) ? new Date(raw.exportedAt) : null;
    return { name: path.basename(file), collections, assets, finance, reports, docs, at, each: (fn) => walk(fh, fn, false), close: () => fh.close() };
  } catch (e) { await fh.close(); throw e; }
}
// A file from before the company details existed says nothing about them, so a full restore leaves them as they are.
const keeps = (b, c) => c === 'settings' && !b.collections.settings;
// What would happen, without changing anything.
export async function checkBackup(b, client = pool) {
  const { rows } = await client.query('SELECT collection, id, data, updated_at FROM docs');
  const now = new Map(rows.map((r) => [r.collection + '/' + r.id, r])), out = { exportedAt: b.at?.toISOString() || null, docs: b.docs, assets: b.assets.length, by: {}, fresh: 0, changed: 0, newer: 0, same: 0, onlyHere: 0, stock: 0 };
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : isPlain(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  const text = (c, d) => { const { v, restored, ...x } = d; return JSON.stringify(canon(c === 'counts' ? x : d)); }, stock = (d) => JSON.stringify(canon(Object.fromEntries(Object.entries(d.stock || {}).filter(([, q]) => Number(q)))));
  const mark = (l) => l.filter((x) => x.state === 'approved').map((x) => x.id).sort().join(), here = (await client.query("SELECT id, state FROM fin_batches")).rows, file = b.finance?.fin_batches || [];
  out.finance = { file: b.finance ? file.filter((x) => x.state === 'approved').length : null, now: here.filter((x) => x.state === 'approved').length, same: !!b.finance && mark(file) === mark(here) };
  const seen = new Set(), total = {};
  for (const r of rows) total[r.collection] = (total[r.collection] || 0) + 1;
  for (const [c, list] of Object.entries(b.collections)) {
    out.by[c] = { file: list.length, now: total[c] || 0 };
    for (const d of list) {
      const k = c + '/' + d.id, r = now.get(k); seen.add(k);
      if (!r) out.fresh++;
      else if (text(c, r.data) === text(c, d.data)) out.same++;
      else { out.changed++; if (b.at && r.updated_at > b.at) out.newer++; if (c === 'items' && stock(r.data) !== stock(d.data)) out.stock++; }
    }
  }
  for (const r of rows) if (!seen.has(r.collection + '/' + r.id) && !keeps(b, r.collection)) { out.onlyHere++; (out.by[r.collection] ||= { file: 0, now: 0 }).now = total[r.collection]; }
  const have = new Set([...b.assets.map((a) => a.id), ...(await client.query('SELECT id FROM assets')).rows.map((r) => r.id)]);
  const refs = new Set(Object.entries(b.collections).flatMap(([c, l]) => l.flatMap((d) => fileRefs(c, d.data))));
  out.missingFiles = [...refs].filter((x) => !have.has(x)).length;
  return out;
}
// mode: missing = add only what isn't here; merge = the file wins for records in both; replace = the data becomes the file.
// A draft stocktake that comes back gets a version no page can have seen, and the time it was put back: an open page then sees a
// newer draft and shows it, and an approval that was asked about the old numbers is refused.
const putBack = (c, d, now) => (c === 'counts' && d.status === 'draft' ? { ...d, v: Math.max(Number(d.v) || 0, Math.floor(now / 1000)), restored: now } : d);
// step(text, n, of) says how far it got.
// The finance tables. A file without them leaves what is here as it is, whatever the mode.
async function bringFinance(c, fin, mode) {
  if (mode === 'replace') { for (const t of ['fin_batches', 'fin_customers', 'fin_items', 'fin_marks']) if (t !== 'fin_marks' || fin.fin_marks) await c.query(`DELETE FROM ${t}`); }
  const list = (t) => fin[t] || []; let n = 0;
  // a file without its PDFs (the copy without pictures): the numbers come back, and the report itself is said to be missing
  for (const b of list('fin_batches')) await c.query("INSERT INTO fin_files (id, name, bytes) VALUES ($1,$2,'') ON CONFLICT (id) DO NOTHING", [b.file_id, String(b.name || '')]);
  for (const t of FIN.filter((t) => t !== 'fin_files')) {
    const rows = list(t); if (!rows.length) continue;
    const cols = (await c.query('SELECT column_name AS n FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1', [t])).rows.map((r) => r.n).filter((k) => k in rows[0]), own = ['fin_batches', 'fin_customers', 'fin_items', 'fin_marks'].includes(t);
    const tail = mode === 'merge' && own ? `DO UPDATE SET ${cols.filter((k) => k !== 'id').map((k) => `${k} = EXCLUDED.${k}`).join(', ')}` : 'DO NOTHING';
    for (let i = 0; i < rows.length; i += 2000) { const r = await c.query(`INSERT INTO ${t} (${cols.join(', ')}) SELECT ${cols.join(', ')} FROM jsonb_populate_recordset(null::${t}, $1::jsonb) ON CONFLICT (id) ${tail}`, [JSON.stringify(rows.slice(i, i + 2000))]); if (t === 'fin_batches') n += r.rowCount; }
  }
  if (mode === 'replace') await c.query('DELETE FROM fin_files f WHERE NOT EXISTS (SELECT 1 FROM fin_batches WHERE file_id = f.id)');
  await relive(c);
  return n;
}
let importing = false;
export async function runImport(b, mode, username, step = () => {}, { finance = true } = {}) {
  if (!['missing', 'merge', 'replace'].includes(mode)) throw new BackupError('اختار طريقة الاستيراد.');
  if (mode === 'replace' && !(b.collections.warehouses?.length && b.collections.items?.length)) throw new BackupError('الملف مفيهوش مخازن أو أصناف، فمينفعش يحل مكان بياناتك. محصلش أي تغيير.');
  if (importing) throw new BackupError('فيه استرجاع شغال دلوقتي. استنى لما يخلص وجرّب تاني.');
  importing = true;
  try {
    step('بيحفظ نسخة أمان من بياناتك الحالية');
    const counts = {}, client = await pool.connect();
    let saved, pics = 0, n = 0, fin = null;
    try {
      const have = new Set((await client.query('SELECT id FROM assets')).rows.map((r) => r.id));
      // twice: the table, and the database's own journal
      fin = finance ? b.finance : null;
      const extra = 2 * (b.assets.reduce((n, a) => n + (have.has(a.id) ? 0 : a.size), 0) + (fin ? b.reports.reduce((n, a) => n + a.size, 0) : 0));
      saved = await snapshot('before', { extra, using: b.name, hold: async () => {
        await client.query('BEGIN');
        // The pictures first: they take long and nobody waits for them. The locks that stop everybody's saves come after,
        // the second one for what is saved without the first (a stocktake sent from a link).
        await b.each(async (a, list) => {
          if (list === 'financeFiles') { if (fin) await client.query('INSERT INTO fin_files (id, name, bytes, created_at, created_by) VALUES ($1,$2,$3,coalesce($4::timestamptz, now()),$5) ON CONFLICT (id) DO UPDATE SET bytes = EXCLUDED.bytes WHERE octet_length(fin_files.bytes) = 0', [a.id, a.name.slice(0, 160), Buffer.from(a.data, 'base64'), a.created_at || null, a.created_by || null]); return; }
          if (!(n++ % 10)) step('بيرجّع الصور', n, b.assets.length);
          if (have.has(a.id)) return;
          pics += (await client.query('INSERT INTO assets (id, mime, bytes, created_by, name) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING',
            [a.id, a.mime, Buffer.from(a.data, 'base64'), username, typeof a.name === 'string' ? a.name.slice(0, 120) : null])).rowCount;
        });
        step('بيرجّع البيانات');
        await client.query(LOCK);
        await client.query('LOCK TABLE docs IN SHARE ROW EXCLUSIVE MODE');
      } });
      // after a full restore the saves made since then are gone, so a repeated press must save again
      if (mode === 'replace') { await client.query('DELETE FROM docs WHERE NOT ($1 AND collection = $2)', [keeps(b, 'settings'), 'settings']); await client.query('DELETE FROM ops'); }
      // «the file wins» can turn an approved stocktake into a draft again, so its approval must be able to run again
      if (mode === 'merge' && b.collections.counts?.length) await client.query("DELETE FROM ops WHERE name LIKE 'count.%' AND name <> 'count.add'");
      const now = Date.now(), tail = mode === 'missing' ? 'DO NOTHING' : 'DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by';
      for (const [c, list] of Object.entries(b.collections)) {
        let m = 0;
        for (const d of list) {
          m += (await client.query(`INSERT INTO docs (collection, id, data, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (collection, id) ${tail}`, [c, d.id, putBack(c, d.data, now), username])).rowCount;
        }
        counts[c] = m;
      }
      if (fin) counts.finance = await bringFinance(client, fin, mode);
      if (b.assets.length) counts.pictures = pics;
      await logRow(client, username, { op: 'import-' + mode, label: 'استيراد بيانات من ملف (' + { missing: 'ضيف الناقص بس', merge: 'الملف يغلب', replace: 'البيانات بقت زي الملف' }[mode] + ')' + (b.at ? ' · نسخة ' + b.at.toISOString().slice(0, 10) : '') });
      await client.query('COMMIT');
      await primeClock();
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    return { counts, saved };
  } finally { importing = false; }
}
