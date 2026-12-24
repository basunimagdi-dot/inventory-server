// إدارة المخازن: standalone server.
// Serves the same app page (public/index.html) with a small client (public/shim.js)
// that talks to this server instead of Claude.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, migrate } from './lib/db.js';
import { COLLECTIONS, ROLES, ROLE_NAMES, PREVIEW_REFUSAL, HIDDEN_FIELDS, canRead, canReadCollection, writeRefusal, redact, protectHidden, orgsOf, mayUpload, mayReadPhotos } from './lib/rules.js';
import {
  COOKIE, cookieOptions, createSession, endSession, userFromRequest, ensureFirstAdmin,
  hashPassword, checkPassword, passwordProblem, loginBlocked, loginFailed, loginOk,
} from './lib/auth.js';
import { readImages, sampleEnabled, IMAGE_LIMITS } from './lib/sample.js';
import { stocktakeTemplate, templateColumns } from './lib/xlsx.js';
import { fillCodes } from './lib/codes.js';
import { LOCK, inTx, logRow, newId, primeClock } from './lib/tx.js';
import { OpError, runOp, settleOp } from './lib/ops.js';
import { GW } from './lib/gw.js';
import { BackupError, writeBackup, listSnapshots, snapshotPath, readSnapshot, parseBackup, checkBackup, runImport, startNightly, beforeUpgrade } from './lib/backup.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = (f) => path.join(here, 'public', f);
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('X-Frame-Options', 'DENY');
  next();
});

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;

class HttpError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- auth middleware ----------
async function attachUser(req) { if (req.user === undefined) req.user = await userFromRequest(req); return req.user; }
const needUser = wrap(async (req, res, next) => {
  if (!(await attachUser(req))) throw new HttpError(401, 'unauthenticated', 'سجّل دخول الأول.');
  next();
});
const needAdmin = wrap(async (req, res, next) => {
  if (!(await attachUser(req))) throw new HttpError(401, 'unauthenticated', 'سجّل دخول الأول.');
  if (req.user.realRole !== 'admin') throw new HttpError(403, 'forbidden', 'الصفحة دي للمدير بس.');
  next();
});
// Every state-changing API call must carry this header (blocks cross-site form posts).
function needAppHeader(req, res, next) {
  if (req.method !== 'GET' && req.get('X-App') !== '1') return next(new HttpError(403, 'forbidden', 'طلب مش مسموح.'));
  next();
}
app.use('/api', needAppHeader);

// ---------- pages ----------
function pageFor(user) {
  const html = fs.readFileSync(pub('index.html'), 'utf8');
  const me = JSON.stringify({ username: user.username, name: user.name, role: user.role, roleName: ROLE_NAMES[user.role], realRole: user.realRole, previewing: user.previewing || null, orgs: orgsOf(user), scope: user.scope || {} })
    .replace(/</g, '\\u003c');
  const inject = `<link rel="manifest" href="/manifest.webmanifest">\n<link rel="icon" href="/icon-192.png">\n<link rel="apple-touch-icon" href="/icon-180.png">\n<meta name="apple-mobile-web-app-title" content="المخازن">\n<script>window.__ME=${me};</script>\n<script src="/shim.js"></script>\n`;
  return html.replace('<title>', inject + '<title>');
}

app.get('/', wrap(async (req, res) => {
  if (!(await attachUser(req))) return res.redirect('/login');
  res.set('Cache-Control', 'no-store').type('html').send(pageFor(req.user));
}));
app.get('/login', wrap(async (req, res) => {
  if (await attachUser(req)) return res.redirect('/');
  res.set('Cache-Control', 'no-store').sendFile(pub('login.html'));
}));
app.get('/admin', wrap(async (req, res) => {
  if (!(await attachUser(req))) return res.redirect('/login');
  if (req.user.realRole !== 'admin') return res.redirect('/');
  res.set('Cache-Control', 'no-store').sendFile(pub('admin.html'));
}));
app.get('/shim.js', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(pub('shim.js')));
// Installing the site as an app (these must load without signing in).
app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').set('Cache-Control', 'no-cache').sendFile(pub('manifest.webmanifest')));
app.get('/sw.js', (req, res) => res.type('application/javascript').set('Cache-Control', 'no-cache').sendFile(pub('sw.js')));
app.get('/offline.html', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(pub('offline.html')));
for (const f of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
  app.get('/' + f, (req, res) => res.set('Cache-Control', 'public, max-age=86400').sendFile(pub(f)));
}
app.get('/favicon.ico', (req, res) => res.set('Cache-Control', 'public, max-age=86400').type('png').sendFile(pub('icon-192.png')));
app.get('/healthz', wrap(async (req, res) => { await pool.query('SELECT 1'); res.type('text').send('ok'); }));

// ---------- login ----------
app.post('/api/login', express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const key = req.ip + '|' + username;
  if (loginBlocked(key)) throw new HttpError(429, 'too_many', 'محاولات كتير غلط. استنى ربع ساعة وجرّب تاني.');
  const { rows } = await pool.query('SELECT id, pass_hash, active FROM users WHERE username = $1', [username]);
  const u = rows[0];
  if (!u || !u.active || !(await checkPassword(password, u.pass_hash))) {
    loginFailed(key);
    throw new HttpError(401, 'bad_login', 'اسم المستخدم أو كلمة السر غلط.');
  }
  loginOk(key);
  await logRow(pool, username, { op: 'login', label: 'دخول' });
  res.cookie(COOKIE, await createSession(u.id), cookieOptions(req)).json({ ok: true });
}));
app.post('/api/logout', wrap(async (req, res) => {
  const u = await attachUser(req);
  if (u) await endSession(u.token);
  res.clearCookie(COOKIE, { path: '/' }).json({ ok: true });
}));
app.get('/api/me', needUser, (req, res) => {
  const { username, name, role, scope, realRole, previewing } = req.user;
  res.json({ username, name, role, roleName: ROLE_NAMES[role], realRole, previewing: previewing || null, orgs: orgsOf(req.user), scope: scope || {} });
});
app.post('/api/me/password', needUser, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const { current, next: nw } = req.body || {};
  const { rows } = await pool.query('SELECT pass_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await checkPassword(String(current || ''), rows[0].pass_hash))) throw new HttpError(400, 'bad_password', 'كلمة السر الحالية غلط.');
  const p = passwordProblem(nw);
  if (p) throw new HttpError(400, 'weak_password', p);
  await pool.query('UPDATE users SET pass_hash = $1 WHERE id = $2', [await hashPassword(nw), req.user.id]);
  await pool.query('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [req.user.id, req.user.token]);
  await logRow(pool, req.user.username, { op: 'password', label: 'غيّر كلمة السر بتاعته' });
  res.json({ ok: true });
}));

// ---------- documents ----------
async function warehouseOrgs(client = pool) {
  const { rows } = await client.query("SELECT id, data->>'org' AS org FROM docs WHERE collection = 'warehouses'");
  return Object.fromEntries(rows.map((r) => [r.id, r.org || 'orki']));
}
function checkCollection(c) {
  if (!COLLECTIONS.includes(c)) throw new HttpError(400, 'invalid_argument', 'مجموعة بيانات مش معروفة.');
}
function checkId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new HttpError(400, 'invalid_argument', 'معرّف غير صالح.');
}
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const isDelete = (v) => isPlain(v) && v.__delete__ === true && Object.keys(v).length === 1;
function deepMerge(target, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (isDelete(v)) delete target[k];
    else if (isPlain(v) && isPlain(target[k])) deepMerge(target[k], v);
    else target[k] = isPlain(v) ? stripDeletes(v) : v;
  }
  return target;
}
function stripDeletes(o) {
  const r = {};
  for (const [k, v] of Object.entries(o)) if (!isDelete(v)) r[k] = isPlain(v) ? stripDeletes(v) : v;
  return r;
}

// Live updates: every open page listens here and re-reads a collection when it changes.
const listeners = new Set();
function broadcast(collection) {
  const msg = `data: ${JSON.stringify({ c: collection })}\n\n`;
  for (const res of listeners) res.write(msg);
}
app.get('/api/events', needUser, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  listeners.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25e3);
  req.on('close', () => { clearInterval(ping); listeners.delete(res); });
});

app.post('/api/db/query', needUser, express.json({ limit: '50kb' }), wrap(async (req, res) => {
  const { collection, where = [], orderBy = null, limit = 0, org = null, recent = 0 } = req.body || {};
  checkCollection(collection);
  if (!canReadCollection(req.user, collection)) return res.json({ docs: [] });
  // Filtering or sorting by a hidden number would give it away, even though it isn't in the answer.
  if (req.user.role !== 'admin' && [...(Array.isArray(where) ? where : []).map((w) => w?.[0]), orderBy?.[0]].some((f) => HIDDEN_FIELDS.has(String(f)))) {
    throw new HttpError(403, 'permission_denied', 'الأسعار والتكاليف للمدير العام بس.');
  }
  const params = [collection];
  const conds = ['collection = $1'];
  if (!Array.isArray(where) || where.length > 6) throw new HttpError(400, 'invalid_argument', 'شرط غير صالح.');
  for (const w of where) {
    const [f, op, v] = Array.isArray(w) ? w : [];
    if (!FIELD_RE.test(String(f)) || !['==', '>=', '<=', '>', '<'].includes(op)) throw new HttpError(400, 'invalid_argument', 'شرط غير صالح.');
    params.push(f, JSON.stringify(v ?? null));
    conds.push(`data -> $${params.length - 1} ${op === '==' ? '=' : op} $${params.length}::jsonb`);
  }
  // org: movements of one company only, so a stocktake in the factory doesn't push Golden Wave's out of the latest ones
  if (org && collection === 'moves') {
    const wo = await warehouseOrgs(), known = Object.keys(wo);
    params.push(known.filter((id) => wo[id] === org), known, org);
    const n = params.length; // a warehouse that is gone for good is placed by its item
    conds.push(`(data->>'wh' = ANY($${n - 2}) OR (NOT data->>'wh' = ANY($${n - 1}) AND data->>'itemId' IN (SELECT i.id FROM docs i WHERE i.collection = 'items' AND coalesce(i.data->>'org','orki') = $${n})))`);
  }
  // recent: every draft, the last approved stocktake of each warehouse, and the latest ones
  if (collection === 'counts' && Number(recent) > 0) {
    params.push(Math.min(Math.floor(Number(recent)), 5000));
    conds.push(`(data->>'status' = 'draft' OR id IN (SELECT DISTINCT ON (c.data->>'wh') c.id FROM docs c WHERE c.collection = 'counts' AND c.data->>'status' = 'applied' ORDER BY c.data->>'wh', c.data->>'date' DESC, c.data->'at' DESC)
      OR id IN (SELECT c.id FROM docs c WHERE c.collection = 'counts' ORDER BY c.data->>'date' DESC, c.data->'at' DESC LIMIT $${params.length}))`);
  }
  let sql = `SELECT id, data FROM docs WHERE ${conds.join(' AND ')}`;
  if (orderBy) {
    const [f, dir] = orderBy;
    if (!FIELD_RE.test(String(f))) throw new HttpError(400, 'invalid_argument', 'ترتيب غير صالح.');
    params.push(f);
    sql += ` ORDER BY data -> $${params.length} ${dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, id`;
  } else sql += ' ORDER BY created_at, id'; // order added, like the original storage
  const n = Number(limit);
  if (n > 0) sql += ` LIMIT ${Math.min(Math.floor(n), 25000)}`;
  const { rows } = await pool.query(sql, params);
  const whOrg = req.user.role === 'admin' ? {} : await warehouseOrgs();
  res.json({ docs: rows.filter((r) => canRead(req.user, collection, r.data, whOrg, r.id)).map((r) => ({ id: r.id, data: redact(req.user, collection, r.data) })) });
}));

app.post('/api/db/get', needUser, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const { collection, id } = req.body || {};
  checkCollection(collection); checkId(id);
  const { rows } = await pool.query('SELECT data FROM docs WHERE collection = $1 AND id = $2', [collection, id]);
  const d = rows[0]?.data;
  const ok = d && canRead(req.user, collection, d, req.user.role === 'admin' ? {} : await warehouseOrgs(), id);
  res.json(ok ? { exists: true, data: redact(req.user, collection, d) } : { exists: false });
}));

app.post('/api/db/write', needUser, express.json({ limit: '2mb' }), wrap(async (req, res) => {
  const { op, collection, data } = req.body || {};
  let { id } = req.body || {};
  checkCollection(collection);
  if (!['set', 'update', 'delete', 'add'].includes(op)) throw new HttpError(400, 'invalid_argument', 'عملية غير صالحة.');
  if (op === 'add') id = newId();
  checkId(id);
  if (op !== 'delete' && !isPlain(data)) throw new HttpError(400, 'invalid_argument', 'بيانات غير صالحة.');
  await inTx(async (tx) => {
    const before = structuredClone(await tx.get(collection, id));
    let after = null;
    if (op === 'update') {
      if (!before) throw new HttpError(404, 'not_found', 'البيان ده مش موجود.');
      after = deepMerge(structuredClone(before), data);
    } else if (op !== 'delete') after = stripDeletes(data);
    after = protectHidden(req.user, collection, before, after);
    const refusal = writeRefusal(req.user, collection, before, after, await warehouseOrgs(tx.client), id);
    if (refusal) throw new HttpError(403, 'permission_denied', refusal);
    tx.put(collection, id, after);
    const changes = tx.changes();
    await tx.flush(req.user.username);
    if (changes.length) await logRow(tx.client, req.user.username, { c: collection, id, op, label: collection === 'items' ? 'تعديل صنف: ' + (after.name || '') : after.status === 'dismissed' ? 'شال جرد وصل من اللينك' : '', changes });
  });
  broadcast(collection);
  res.json({ id });
}));

// Golden Wave's balances, statements and reports, over all its invoices and payments (lib/gw.js).
app.post('/api/gw', needUser, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const what = req.body?.what;
  if (!Object.hasOwn(GW, what)) throw new HttpError(400, 'invalid_argument', 'طلب غير صالح.');
  if (req.user.role !== 'admin') throw new HttpError(403, 'permission_denied', 'حسابات جولدن ويف للمدير العام بس.');
  res.json(await GW[what](req.body));
}));

// The app's actions: checked, calculated and saved here in one step (lib/ops.js).
app.post('/api/op', needUser, express.json({ limit: '5mb' }), wrap(async (req, res) => {
  const { result, touched } = await runOp(req.user, req.body || {});
  for (const c of touched) broadcast(c);
  res.json(result);
}));
app.post('/api/op/settle', needUser, express.json({ limit: '10kb' }), wrap(async (req, res) => res.json(await settleOp(req.user, req.body?.opId))));

// ---------- pictures (item photos, stocktake photos) ----------
app.post('/api/assets', needUser, express.raw({ type: () => true, limit: '12mb' }), wrap(async (req, res) => {
  if (!mayUpload(req.user)) throw new HttpError(403, 'permission_denied', req.user.previewing ? PREVIEW_REFUSAL : 'حساب المتابعة للقراية بس.');
  const mime = String(req.get('Content-Type') || '').split(';')[0];
  if (!/^image\/(jpeg|png|webp|heic|heif|gif)$/.test(mime) || !req.body?.length) throw new HttpError(400, 'invalid_argument', 'الملف لازم يبقى صورة.');
  const id = newId();
  await pool.query('INSERT INTO assets (id, mime, bytes, created_by) VALUES ($1,$2,$3,$4)', [id, mime, req.body, req.user.username]);
  res.json({ id });
}));
app.get('/_blob/:id', needUser, wrap(async (req, res) => {
  checkId(req.params.id);
  const { rows } = await pool.query('SELECT mime, bytes FROM assets WHERE id = $1', [req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'الصورة مش موجودة.');
  res.set('Cache-Control', 'private, max-age=31536000, immutable').type(rows[0].mime).send(rows[0].bytes);
}));

// ---------- reading handwritten stocktake photos ----------
app.get('/api/sample/limits', needUser, (req, res) => {
  res.json({ images: sampleEnabled() && mayReadPhotos(req.user) ? IMAGE_LIMITS : null });
});
app.post('/api/sample', needUser, express.json({ limit: '40mb' }), wrap(async (req, res) => {
  if (!sampleEnabled()) throw new HttpError(503, 'unavailable', 'قراية الصور مش متفعّلة على السيرفر.');
  if (!mayReadPhotos(req.user)) throw new HttpError(403, 'permission_denied', 'قراية صور الجرد لأمناء المخازن والمديرين.');
  const { prompt, images } = req.body || {};
  if (typeof prompt !== 'string' || !prompt || prompt.length > 200e3) throw new HttpError(400, 'invalid_argument', 'طلب غير صالح.');
  if (!Array.isArray(images) || !images.length || images.length > IMAGE_LIMITS.maxCount) throw new HttpError(400, 'invalid_argument', 'عدد الصور غير صالح.');
  for (const im of images) {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(im?.media_type) || typeof im.data !== 'string') throw new HttpError(400, 'invalid_argument', 'صورة غير صالحة.');
  }
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  try {
    res.json({ result: await readImages(prompt, images, ac.signal) });
  } catch (e) {
    if (ac.signal.aborted) return;
    if (e.code === 'refused') throw new HttpError(422, 'refused', 'Claude رفض يقرا الصور دي.');
    if (e.code === 'no_json') throw new HttpError(502, 'no_json', 'مقدرتش أطلع أرقام من الصور.');
    console.error('sample failed:', e.status || '', e.message);
    throw new HttpError(502, 'sample_failed', 'قراية الصور فشلت، جرّب تاني.');
  }
}));

// ---------- upload links: warehouse staff send a stocktake without signing in ----------
// The owner makes a secret link for one or more warehouses. Whoever opens it sees only a small
// upload page (no balances, no items). What they send waits in the stocktake screen as «جرد وصل
// من اللينك» until the owner or the warehouse manager turns it into a draft.
const LINK_MIMES = /^(application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|text\/csv)$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
const LINK_CLOSED = 'اللينك ده مقفول أو اتغيّر. اطلب لينك جديد من المدير.';
const newToken = () => crypto.randomBytes(18).toString('base64url');
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const hits = new Map();
function tooMany(key, max, ms, amount = 1) {
  const now = Date.now(), h = hits.get(key);
  if (!h || now - h[1] > ms) { hits.set(key, [amount, now]); return amount > max; }
  return (h[0] += amount) > max;
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h[1] > 86400e3) hits.delete(k); }, 600e3).unref();
// Files uploaded through a link but never sent are removed after a day.
const CLEAN_LINK_FILES = `DELETE FROM assets a WHERE a.created_by LIKE 'link:%' AND a.created_at < now() - interval '1 day'
  AND NOT EXISTS (SELECT 1 FROM docs d WHERE d.collection = 'inbox' AND d.data->'files' @> jsonb_build_array(jsonb_build_object('id', a.id)))
  AND NOT EXISTS (SELECT 1 FROM docs c WHERE c.collection = 'counts' AND c.data->'photos' ? a.id)`;
setInterval(() => pool.query(CLEAN_LINK_FILES).catch((e) => console.error('link files cleanup:', e.message)), 3600e3).unref();

async function linkFor(req) {
  if (tooMany('ip:' + req.ip, 400, 600e3)) throw new HttpError(429, 'rate_limited', 'طلبات كتير. استنى شوية وجرّب تاني.');
  const t = String(req.params.token || '');
  if (!TOKEN_RE.test(t)) throw new HttpError(404, 'closed', LINK_CLOSED);
  const { rows } = await pool.query('SELECT id, label, whs FROM upload_links WHERE token = $1 AND active', [t]);
  if (!rows[0]) throw new HttpError(404, 'closed', LINK_CLOSED);
  return rows[0];
}
async function orkimWarehouses() {
  const { rows } = await pool.query("SELECT id, data->>'name' AS name, data->>'org' AS org, data->'order' AS ord FROM docs WHERE collection = 'warehouses' AND data->>'archived' IS DISTINCT FROM 'true'");
  return rows.filter((r) => (r.org || 'orki') === 'orki').sort((a, b) => (Number(a.ord) || 0) - (Number(b.ord) || 0));
}

app.get('/u/:token', (req, res) => res.set({ 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer' }).sendFile(pub('upload.html')));
app.get('/api/u/:token', wrap(async (req, res) => {
  const l = await linkFor(req);
  const names = Object.fromEntries((await orkimWarehouses()).map((w) => [w.id, w.name]));
  res.set('Cache-Control', 'no-store').json({ label: l.label,
    whs: l.whs.filter((w) => names[w]).map((w) => ({ id: w, name: names[w], cols: templateColumns({ id: w, name: names[w] }) })) });
}));
// The Excel template for one of the link's warehouses: item names, sizes and codes only (no balances).
app.get('/api/u/:token/template/:wh', wrap(async (req, res) => {
  const l = await linkFor(req);
  const w = (await orkimWarehouses()).find((x) => x.id === req.params.wh && l.whs.includes(x.id));
  if (!w) throw new HttpError(404, 'not_found', 'المخزن ده مش في اللينك.');
  const { rows } = await pool.query(
    "SELECT id, data FROM docs WHERE collection = 'items' AND data->>'type' = $1 AND coalesce(data->>'org', 'orki') = 'orki' AND data->>'archived' IS DISTINCT FROM 'true'", [w.id]);
  const file = stocktakeTemplate(rows.map((r) => ({ id: r.id, name: r.data.name, size: r.data.size, pkgSize: r.data.pkgSize, pkgUnit: r.data.pkgUnit, unit: r.data.unit, code: r.data.code })), templateColumns(w));
  res.set('Cache-Control', 'no-store').attachment('stocktake-template.xlsx').send(file);
}));
app.post('/api/u/:token/file', express.raw({ type: () => true, limit: '15mb' }), wrap(async (req, res) => {
  const l = await linkFor(req);
  if (tooMany('lf:' + l.id, 150, 3600e3)) throw new HttpError(429, 'rate_limited', 'اترفع ملفات كتير الساعة دي. جرّب كمان شوية.');
  if (tooMany('lb:' + l.id, 400 * 1048576, 86400e3, req.body?.length || 0)) throw new HttpError(429, 'rate_limited', 'اترفع ملفات كتير النهارده من اللينك ده. كلّم المدير.');
  const mime = String(req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (!LINK_MIMES.test(mime) || !req.body?.length) throw new HttpError(400, 'invalid_argument', 'الجرد بيترفع بملف Excel بس (xlsx أو csv).');
  let name = ''; try { name = decodeURIComponent(req.get('X-Name') || ''); } catch { name = ''; }
  const id = newId();
  await pool.query('INSERT INTO assets (id, mime, bytes, created_by, name) VALUES ($1,$2,$3,$4,$5)', [id, mime, req.body, 'link:' + l.id, clean(name, 120) || 'ملف']);
  res.json({ id });
}));
app.post('/api/u/:token/send', express.json({ limit: '20kb' }), wrap(async (req, res) => {
  const l = await linkFor(req);
  if (tooMany('ls:' + l.id, 40, 3600e3)) throw new HttpError(429, 'rate_limited', 'اتبعت جرد كتير الساعة دي. جرّب كمان شوية.');
  const { wh, date, by, note, files } = req.body || {};
  if (typeof wh !== 'string' || !l.whs.includes(wh)) throw new HttpError(400, 'invalid_argument', 'اختار المخزن.');
  // A day of slack: the phone's clock may be a time zone ahead of the server.
  const D = String(date ?? ''), dt = /^\d{4}-\d{2}-\d{2}$/.test(D) ? new Date(D + 'T00:00:00Z') : new Date(NaN);
  if (Number.isNaN(+dt) || dt.toISOString().slice(0, 10) !== D || D < '2020-01-01') throw new HttpError(400, 'invalid_argument', 'راجع تاريخ الجرد.');
  if (D > new Date(Date.now() + 86400e3).toISOString().slice(0, 10)) throw new HttpError(400, 'invalid_argument', 'تاريخ الجرد لسه مجاش. راجعه.');
  const ids = Array.isArray(files) ? [...new Set(files)] : [];
  if (!ids.length || ids.length > 1 || !ids.every((f) => typeof f === 'string' && ID_RE.test(f))) throw new HttpError(400, 'invalid_argument', 'ارفع ملف Excel بتاع الجرد الأول.');
  const { rows } = await pool.query(
    "SELECT id, mime, name, length(bytes) AS size FROM assets WHERE id = ANY($1) AND created_by = $2 AND created_at > now() - interval '1 day'",
    [ids, 'link:' + l.id]);
  if (rows.length !== ids.length) throw new HttpError(400, 'invalid_argument', 'فيه ملف مترفعش كويس. ابعت تاني.');
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  const doc = {
    wh, date: D,
    by: clean(by, 60) || l.label, note: clean(note, 300),
    files: ids.map((id) => ({ id, name: byId[id].name || '', mime: byId[id].mime, size: Number(byId[id].size) })),
    status: 'new', link: l.id, linkLabel: l.label, at: Date.now(),
  };
  const id = newId(), who = 'link:' + l.label, names = Object.fromEntries((await orkimWarehouses()).map((w) => [w.id, w.name]));
  await pool.query('INSERT INTO docs (collection, id, data, updated_at, updated_by) VALUES ($1,$2,$3, now(), $4)', ['inbox', id, doc, who]);
  await logRow(pool, who, { c: 'inbox', id, op: 'add', label: 'بعت جرد من اللينك: ' + (names[wh] || '') + ' · ' + D + ' · ' + doc.by });
  await pool.query('UPDATE upload_links SET last_used = now() WHERE id = $1', [l.id]);
  broadcast('inbox');
  res.json({ ok: true });
}));

// The owner manages the links from the users page.
async function linkWarehouses(v) {
  const ok = new Set((await orkimWarehouses()).map((w) => w.id));
  return Array.isArray(v) ? [...new Set(v.filter((w) => typeof w === 'string' && ok.has(w)))] : [];
}
app.get('/api/links', needAdmin, wrap(async (req, res) => {
  const { rows } = await pool.query(`SELECT l.id, l.token, l.label, l.whs, l.active, l.created_at, l.last_used,
      (SELECT count(*) FROM docs d WHERE d.collection = 'inbox' AND d.data->>'link' = l.id)::int AS sent
    FROM upload_links l ORDER BY l.created_at`);
  res.json({ links: rows, warehouses: (await orkimWarehouses()).map((w) => ({ id: w.id, name: w.name })) });
}));
app.post('/api/links', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  if (req.user.previewing) throw new HttpError(403, 'permission_denied', PREVIEW_REFUSAL);
  const label = clean(req.body?.label, 60);
  if (!label) throw new HttpError(400, 'invalid_argument', 'اكتب اسم للينك، زي اسم أمين المخزن.');
  const whs = await linkWarehouses(req.body?.whs);
  if (!whs.length) throw new HttpError(400, 'invalid_argument', 'اختار مخزن واحد على الأقل.');
  const id = newId();
  await pool.query('INSERT INTO upload_links (id, token, label, whs, created_by) VALUES ($1,$2,$3,$4,$5)', [id, newToken(), label, JSON.stringify(whs), req.user.username]);
  await logRow(pool, req.user.username, { c: 'links', id, op: 'link', label: 'لينك رفع جديد: ' + label });
  res.json({ id });
}));
app.post('/api/links/:id', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  if (req.user.previewing) throw new HttpError(403, 'permission_denied', PREVIEW_REFUSAL);
  checkId(req.params.id);
  const b = req.body || {}, sets = [], vals = [];
  if ('label' in b) { const v = clean(b.label, 60); if (!v) throw new HttpError(400, 'invalid_argument', 'اكتب اسم للينك.'); vals.push(v); sets.push(`label = $${vals.length}`); }
  if ('whs' in b) { const v = await linkWarehouses(b.whs); if (!v.length) throw new HttpError(400, 'invalid_argument', 'اختار مخزن واحد على الأقل.'); vals.push(JSON.stringify(v)); sets.push(`whs = $${vals.length}`); }
  if ('active' in b) { vals.push(!!b.active); sets.push(`active = $${vals.length}`); }
  if (b.rotate) { vals.push(newToken()); sets.push(`token = $${vals.length}`); }
  if (!sets.length) throw new HttpError(400, 'invalid_argument', 'مفيش تعديل.');
  vals.push(req.params.id);
  const { rows } = await pool.query(`UPDATE upload_links SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING label`, vals);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'اللينك ده مش موجود.');
  await logRow(pool, req.user.username, { c: 'links', id: req.params.id, op: 'link',
    label: 'لينك رفع «' + rows[0].label + '»: ' + ['active' in b ? (b.active ? 'اتفتح' : 'اتقفل') : '', b.rotate ? 'اتعمل له لينك جديد والقديم اتقفل' : '', 'whs' in b ? 'اتغيّرت مخازنه' : '', 'label' in b ? 'اتغيّر اسمه' : ''].filter(Boolean).join('، ') });
  res.json({ ok: true });
}));

// ---------- codes for Orkim items that have none (one press, one transaction) ----------
app.post('/api/items/fill-codes', needUser, wrap(async (req, res) => {
  if (req.user.previewing) throw new HttpError(403, 'permission_denied', PREVIEW_REFUSAL);
  if (!['admin', 'wh_manager'].includes(req.user.role)) throw new HttpError(403, 'permission_denied', 'مش مسموح.');
  const whsList = await orkimWarehouses();
  const client = await pool.connect();
  let given = [];
  try {
    await client.query('BEGIN');
    await client.query(LOCK);
    const { rows } = await client.query("SELECT id, data FROM docs WHERE collection = 'items' FOR UPDATE");
    const ids = new Set(whsList.map((w) => w.id));
    const all = rows.map((r) => ({ id: r.id, code: r.data.code, name: r.data.name, size: r.data.size,
      type: (r.data.org || 'orki') === 'orki' && !r.data.archived && ids.has(r.data.type) ? r.data.type : null }));
    given = fillCodes(whsList, all);
    for (const g of given) {
      await client.query(
        "UPDATE docs SET data = jsonb_set(data, '{code}', to_jsonb($3::text)), updated_at = now(), updated_by = $4 WHERE collection = $1 AND id = $2",
        ['items', g.id, g.code, req.user.username]);
    }
    if (given.length) await logRow(client, req.user.username, { c: 'items', op: 'codes', label: 'أكواد جديدة لـ' + given.length + ' صنف', changes: given.slice(0, 600).map((g) => ({ c: 'items', id: g.id, n: rows.find((r) => r.id === g.id).data.name, d: { code: [null, g.code] } })) });
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
  if (given.length) broadcast('items');
  const byWh = {};
  for (const g of given) byWh[g.wh] = (byWh[g.wh] || 0) + 1;
  res.json({ done: given.length, byWh: whsList.filter((w) => byWh[w.id]).map((w) => ({ name: w.name, n: byWh[w.id], first: given.find((g) => g.wh === w.id).code })) });
}));

// ---------- preview: the general manager sees the app as someone else ----------
app.post('/api/preview', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const { userId, role } = req.body || {};
  let preview;
  if (userId) {
    const { rows } = await pool.query('SELECT name, username, role, scope FROM users WHERE id = $1 AND active', [Number(userId)]);
    const u = rows[0];
    if (!u || u.role === 'admin') throw new HttpError(400, 'invalid_argument', 'اختار مستخدم مش مدير عام.');
    preview = { role: u.role, scope: u.scope || {}, name: u.name || u.username };
  } else {
    if (!ROLES.includes(role) || role === 'admin') throw new HttpError(400, 'invalid_argument', 'اختار دور.');
    preview = { role, scope: {}, name: ROLE_NAMES[role] };
  }
  await pool.query('UPDATE sessions SET preview = $1 WHERE token = $2', [preview, req.user.token]);
  res.json({ ok: true });
}));
app.post('/api/preview/stop', needUser, wrap(async (req, res) => {
  await pool.query('UPDATE sessions SET preview = NULL WHERE token = $1', [req.user.token]);
  res.json({ ok: true });
}));

// ---------- admin: users, export, import ----------
// Keeps only what applies to the role: warehouses for a storekeeper, companies for a viewer.
async function cleanScope(role, scope) {
  const s = scope && typeof scope === 'object' ? scope : {};
  if (role === 'keeper') {
    const ids = Array.isArray(s.warehouses) ? s.warehouses.map(String) : [];
    const { rows } = await pool.query("SELECT id FROM docs WHERE collection = 'warehouses' AND COALESCE(data->>'org','orki') = 'orki' AND id = ANY($1)", [ids]);
    if (!rows.length) throw new HttpError(400, 'invalid_argument', 'اختار مخزن واحد على الأقل لأمين المخزن.');
    return { warehouses: rows.map((r) => r.id) };
  }
  return {};
}
app.get('/api/users', needAdmin, wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT id, username, name, role, scope, active, created_at FROM users ORDER BY id');
  const wh = await pool.query("SELECT id, data->>'name' AS name, COALESCE(data->>'org','orki') AS org FROM docs WHERE collection = 'warehouses' ORDER BY (data->>'order')::numeric NULLS LAST, id");
  res.json({ users: rows, me: req.user.id, roles: ROLE_NAMES, warehouses: wh.rows });
}));
app.post('/api/users', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const role = req.body?.role;
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new HttpError(400, 'invalid_argument', 'اسم المستخدم: من 3 لـ 32 حرف إنجليزي أو رقم.');
  if (!ROLES.includes(role)) throw new HttpError(400, 'invalid_argument', 'اختار الدور.');
  const scope = await cleanScope(role, req.body?.scope);
  const p = passwordProblem(req.body?.password);
  if (p) throw new HttpError(400, 'weak_password', p);
  try {
    await pool.query('INSERT INTO users (username, name, role, scope, pass_hash) VALUES ($1,$2,$3,$4,$5)', [username, name, role, scope, await hashPassword(req.body.password)]);
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'exists', 'اسم المستخدم ده موجود.');
    throw e;
  }
  await logRow(pool, req.user.username, { c: 'users', id: username, op: 'user', label: 'مستخدم جديد: ' + (name || username) + ' (' + ROLE_NAMES[role] + ')' });
  res.json({ ok: true });
}));
app.post('/api/users/:id', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { name, role, active, password, scope } = req.body || {};
  if (id === req.user.id && (active === false || (role && role !== 'admin'))) throw new HttpError(400, 'invalid_argument', 'مينفعش توقف حسابك أو تشيل منه صلاحية المدير.');
  if (role !== undefined && !ROLES.includes(role)) throw new HttpError(400, 'invalid_argument', 'دور غير صالح.');
  const old = (await pool.query('SELECT username, name, role, active FROM users WHERE id = $1', [id])).rows[0];
  if (!old) throw new HttpError(404, 'not_found', 'المستخدم مش موجود.');
  const did = [];
  if (password !== undefined) {
    const p = passwordProblem(password);
    if (p) throw new HttpError(400, 'weak_password', p);
    await pool.query('UPDATE users SET pass_hash = $1 WHERE id = $2', [await hashPassword(password), id]);
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    did.push('اتغيّرت كلمة السر');
  }
  if (name !== undefined) { await pool.query('UPDATE users SET name = $1 WHERE id = $2', [String(name).slice(0, 80), id]); if (String(name) !== old.name) did.push('الاسم بقى ' + String(name).slice(0, 80)); }
  if (role !== undefined || scope !== undefined) {
    const r = role ?? old.role;
    await pool.query('UPDATE users SET role = $1, scope = $2 WHERE id = $3', [r, await cleanScope(r, scope), id]);
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    did.push(r !== old.role ? 'الدور كان ' + (ROLE_NAMES[old.role] || old.role) + ' وبقى ' + ROLE_NAMES[r] : 'اتغيّرت مخازنه');
  }
  if (active !== undefined) {
    await pool.query('UPDATE users SET active = $1 WHERE id = $2', [!!active, id]);
    if (!active) await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    if (!!active !== old.active) did.push(active ? 'الحساب اتفتح' : 'الحساب اتوقف');
  }
  if (did.length) await logRow(pool, req.user.username, { c: 'users', id: old.username, op: 'user', label: 'المستخدم ' + (old.name || old.username) + ': ' + did.join('، ') });
  res.json({ ok: true });
}));
// ---------- backups ----------
const importBody = express.json({ limit: '200mb' });
const asHttp = (fn) => wrap(async (req, res) => {
  try { await fn(req, res); } catch (e) { if (e instanceof BackupError) throw new HttpError(400, 'invalid_argument', e.message); throw e; }
});
const noPreview = (req) => { if (req.user.previewing) throw new HttpError(403, 'permission_denied', PREVIEW_REFUSAL); };
const logOp = (req, op) => logRow(pool, req.user.username, { op, label: 'تنزيل نسخة احتياطية' });
app.get('/api/export', needAdmin, asHttp(async (req, res) => {
  noPreview(req);
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="inventory-backup-${new Date().toISOString().slice(0, 10)}.json"` });
  try { await writeBackup(res); res.end(); await logOp(req, 'export'); } catch (e) { if (!res.headersSent) throw e; console.error('export:', e.message); res.destroy(); }
}));
// The automatic copies kept on the server, and when the owner last downloaded one.
app.get('/api/backups', needAdmin, asHttp(async (req, res) => {
  const { rows } = await pool.query("SELECT max(at) AS at FROM audit WHERE op = 'export'");
  res.set('Cache-Control', 'no-store').json({ list: listSnapshots(), lastDownload: rows[0].at });
}));
app.get('/api/backups/:name', needAdmin, asHttp(async (req, res) => {
  noPreview(req);
  const p = snapshotPath(req.params.name);
  await logOp(req, 'export');
  res.set('Cache-Control', 'no-store').download(p, req.params.name);
}));
// check = say what would happen; without it the import runs, after saving a copy of the current data.
async function importRoute(req, res, raw, mode) {
  noPreview(req);
  const b = parseBackup(raw);
  if (req.query.check) return res.json(await checkBackup(b));
  const { missingFiles } = await checkBackup(b);
  const { counts, saved } = await runImport(b, mode, req.user.username);
  for (const c of COLLECTIONS) broadcast(c);
  res.json({ ok: true, counts, saved, missingFiles });
}
app.post('/api/import', needAdmin, importBody, asHttp((req, res) => importRoute(req, res, req.body, String(req.query.mode || 'missing'))));
app.post('/api/backups/:name/restore', needAdmin, asHttp((req, res) => importRoute(req, res, readSnapshot(req.params.name), 'replace')));

// ---------- the log: who changed what, and when (general manager only) ----------
app.get('/api/log', needAdmin, wrap(async (req, res) => {
  noPreview(req);
  const p = [], cond = [], before = Number(req.query.before), q = clean(req.query.q, 60), who = clean(req.query.user, 80);
  if (Number.isSafeInteger(before) && before > 0) { p.push(before); cond.push(`id < $${p.length}`); }
  if (who) { p.push(who); cond.push(`username = $${p.length}`); }
  if (q) { p.push('%' + q.replace(/[\\%_]/g, '\\$&') + '%'); cond.push(`(label ILIKE $${p.length} OR changes::text ILIKE $${p.length})`); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || ''))) { p.push(req.query.day); cond.push(`(at AT TIME ZONE 'Africa/Cairo')::date = $${p.length}::date`); }
  const { rows } = await pool.query(`SELECT id, at, username, collection AS c, op, label, changes FROM audit ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY id DESC LIMIT 41`, p);
  const names = (await pool.query("SELECT id, data->>'name' AS name FROM docs WHERE collection = 'warehouses'")).rows;
  const users = (await pool.query('SELECT username, name FROM users ORDER BY id')).rows;
  res.set('Cache-Control', 'no-store').json({ rows: rows.slice(0, 40), more: rows.length > 40, warehouses: Object.fromEntries(names.map((w) => [w.id, w.name])), users });
}));

// ---------- errors ----------
app.use((req, res) => res.status(404).json({ code: 'not_found', message: 'مش موجود.' }));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) return res.status(err.status).json({ code: err.code, message: err.message });
  if (err instanceof OpError) return res.status(err.status).json({ ...err.extra, code: err.code, message: err.message });
  if (err.code === '55P03') return res.status(503).json({ code: 'busy', message: 'السيرفر مشغول بعملية تانية. جرّب كمان لحظة.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ code: 'too_large', message: 'الملف كبير قوي.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ code: 'invalid_argument', message: 'طلب غير صالح.' });
  console.error(err);
  res.status(500).json({ code: 'server_error', message: 'حصلت مشكلة في السيرفر.' });
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.HOST || '0.0.0.0';
await beforeUpgrade();
await migrate();
await ensureFirstAdmin();
await primeClock();
startNightly();
app.listen(port, host, () => console.log(`Listening on ${host}:${port}`));
