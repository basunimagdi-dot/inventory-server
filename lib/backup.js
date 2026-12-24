// Backups: the file format, automatic copies kept on the server, and checking/restoring a file.
//   nightly-YYYY-MM-DD.json.gz   one a day (the last 14 are kept)
//   before-<time>.json.gz        taken by itself before any import or restore (the last 10 are kept)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { LOCK, logRow, primeClock } from './tx.js';
import { COLLECTIONS } from './rules.js';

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
export async function writeBackup(out) {
  // wait for a slow reader, and stop if it went away
  const put = async (s) => {
    if (out.destroyed) throw new Error('backup reader closed');
    if (out.write(s)) return;
    await new Promise((ok, no) => {
      const end = (f, v) => () => { out.off('drain', yes); out.off('close', gone); f(v); }, yes = end(ok), gone = end(no, new Error('backup reader closed'));
      out.on('drain', yes); out.on('close', gone);
    });
  };
  const c = await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows } = await c.query('SELECT collection, id, data FROM docs ORDER BY collection, created_at, id');
    const by = {};
    for (const r of rows) (by[r.collection] ||= []).push({ id: r.id, data: r.data });
    await put(`{"exportedAt":${JSON.stringify(new Date().toISOString())},"collections":{`);
    let n = 0;
    for (const [k, list] of Object.entries(by)) await put(`${n++ ? ',' : ''}${JSON.stringify(k)}:${JSON.stringify(list)}`);
    await put('},"assets":[');
    const ids = (await c.query('SELECT id FROM assets ORDER BY created_at, id')).rows;
    for (let i = 0; i < ids.length; i++) {
      const a = (await c.query('SELECT id, mime, name, bytes FROM assets WHERE id = $1', [ids[i].id])).rows[0];
      await put((i ? ',' : '') + JSON.stringify({ id: a.id, mime: a.mime, ...(a.name ? { name: a.name } : {}), data: a.bytes.toString('base64') }));
    }
    await put(']}');
    await c.query('COMMIT');
    return { docs: rows.length, assets: ids.length };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

function prune(kind) {
  const d = backupDir();
  const old = fs.readdirSync(d).filter((f) => NAME_RE.test(f) && f.startsWith(kind + '-')).sort().reverse().slice(KEEP[kind]);
  for (const f of old) fs.rmSync(path.join(d, f), { force: true });
}
export async function snapshot(kind) {
  const d = backupDir();
  const stamp = kind === 'nightly' ? cairo().day : new Date().toISOString().slice(0, 23).replace(/[:.]/g, '-');
  const name = `${kind}-${stamp}.json.gz`, tmp = path.join(d, `.${name}.part`);
  const gz = zlib.createGzip(), file = fs.createWriteStream(tmp, { mode: 0o600 });
  const done = new Promise((ok, no) => { file.on('finish', ok); file.on('error', no); gz.on('error', no); });
  done.catch(() => {});
  gz.pipe(file);
  try { await Promise.race([writeBackup(gz), done.then(() => {})]); gz.end(); await done; } catch (e) { gz.destroy(); file.destroy(); fs.rmSync(tmp, { force: true }); throw e; }
  fs.renameSync(tmp, path.join(d, name)); // a half-written copy never gets the final name
  prune(kind);
  return name;
}
// The first start of a version that changes the tables keeps a copy of the data as it was.
export async function beforeUpgrade() {
  const { rows } = await pool.query("SELECT to_regclass('docs') IS NOT NULL AND to_regclass('assets') IS NOT NULL AND to_regclass('ops') IS NULL AS old");
  if (!rows[0].old || !(await pool.query('SELECT 1 FROM docs LIMIT 1')).rowCount) return;
  try { console.log('copy before the update:', await snapshot('before')); } catch (e) { console.error('copy before the update:', e.message); }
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
export const readSnapshot = (name) => JSON.parse(zlib.gunzipSync(fs.readFileSync(snapshotPath(name))).toString('utf8'));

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
  setTimeout(nightly, 20e3).unref();
  setInterval(nightly, 20 * 60e3).unref();
}

// ---------- importing ----------
const fileRefs = (c, d) => (c === 'items' ? [d.photo] : c === 'counts' ? d.photos || [] : c === 'inbox' ? (d.files || []).map((f) => f?.id) : []).filter((x) => typeof x === 'string');
export function parseBackup(raw) {
  const bad = () => { throw new BackupError('الملف مش بالشكل المتوقع. اختار ملف نسخة احتياطية نزل من البرنامج.'); };
  if (!isPlain(raw)) bad();
  const collections = raw.collections || Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'assets' && k !== 'exportedAt')), assets = raw.assets || [];
  if (!isPlain(collections) || !Array.isArray(assets)) bad();
  for (const [c, list] of Object.entries(collections)) {
    if (!COLLECTIONS.includes(c) || !Array.isArray(list)) bad();
    for (const d of list) if (!isPlain(d) || typeof d.id !== 'string' || !ID_RE.test(d.id) || !isPlain(d.data)) bad();
  }
  for (const a of assets) {
    if (!isPlain(a) || typeof a.id !== 'string' || !ID_RE.test(a.id) || typeof a.data !== 'string') bad();
    if (!MIME_RE.test(a.mime || '')) throw new BackupError('فيه ملف جوه النسخة نوعه مش مدعوم.');
  }
  const docs = Object.values(collections).reduce((n, l) => n + l.length, 0);
  if (!docs && !assets.length) throw new BackupError('الملف فاضي، مفيهوش أي بيانات. محصلش أي تغيير.');
  const at = typeof raw.exportedAt === 'string' && !Number.isNaN(Date.parse(raw.exportedAt)) ? new Date(raw.exportedAt) : null;
  return { collections, assets, docs, at };
}
// What would happen, without changing anything.
export async function checkBackup(b, client = pool) {
  const { rows } = await client.query('SELECT collection, id, data, updated_at FROM docs');
  const now = new Map(rows.map((r) => [r.collection + '/' + r.id, r])), out = { exportedAt: b.at?.toISOString() || null, docs: b.docs, assets: b.assets.length, by: {}, fresh: 0, changed: 0, newer: 0, same: 0, onlyHere: 0 };
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : isPlain(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  const seen = new Set();
  for (const [c, list] of Object.entries(b.collections)) {
    out.by[c] = { file: list.length, now: rows.filter((r) => r.collection === c).length };
    for (const d of list) {
      const k = c + '/' + d.id, r = now.get(k); seen.add(k);
      if (!r) out.fresh++;
      else if (JSON.stringify(canon(r.data)) === JSON.stringify(canon(d.data))) out.same++;
      else { out.changed++; if (b.at && r.updated_at > b.at) out.newer++; }
    }
  }
  for (const r of rows) if (!seen.has(r.collection + '/' + r.id)) { out.onlyHere++; (out.by[r.collection] ||= { file: 0, now: 0 }).now = rows.filter((x) => x.collection === r.collection).length; }
  const have = new Set([...b.assets.map((a) => a.id), ...(await client.query('SELECT id FROM assets')).rows.map((r) => r.id)]);
  const refs = new Set(Object.entries(b.collections).flatMap(([c, l]) => l.flatMap((d) => fileRefs(c, d.data))));
  out.missingFiles = [...refs].filter((x) => !have.has(x)).length;
  return out;
}
// mode: missing = add only what isn't here; merge = the file wins for records in both; replace = the data becomes the file.
export async function runImport(b, mode, username) {
  if (!['missing', 'merge', 'replace'].includes(mode)) throw new BackupError('اختار طريقة الاستيراد.');
  if (mode === 'replace' && !(b.collections.warehouses?.length && b.collections.items?.length)) throw new BackupError('الملف مفيهوش مخازن أو أصناف، فمينفعش يحل مكان بياناتك. محصلش أي تغيير.');
  const saved = await snapshot('before');
  const counts = {}, client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(LOCK);
    // after a full restore the saves made since then are gone, so a repeated press must save again
    if (mode === 'replace') { await client.query('DELETE FROM docs'); await client.query('DELETE FROM ops'); }
    const tail = mode === 'missing' ? 'DO NOTHING' : 'DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by';
    for (const [c, list] of Object.entries(b.collections)) {
      let n = 0;
      for (const d of list) {
        n += (await client.query(`INSERT INTO docs (collection, id, data, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (collection, id) ${tail}`, [c, d.id, d.data, username])).rowCount;
      }
      counts[c] = n;
    }
    let pics = 0;
    for (const a of b.assets) {
      pics += (await client.query('INSERT INTO assets (id, mime, bytes, created_by, name) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING',
        [a.id, a.mime, Buffer.from(a.data, 'base64'), username, typeof a.name === 'string' ? a.name.slice(0, 120) : null])).rowCount;
    }
    if (b.assets.length) counts.pictures = pics;
    await logRow(client, username, { op: 'import-' + mode, label: 'استيراد بيانات من ملف (' + { missing: 'ضيف الناقص بس', merge: 'الملف يغلب', replace: 'البيانات بقت زي الملف' }[mode] + ')' + (b.at ? ' · نسخة ' + b.at.toISOString().slice(0, 10) : '') });
    await client.query('COMMIT');
    await primeClock();
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  return { counts, saved };
}
