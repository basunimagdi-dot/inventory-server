// إدارة المخازن: standalone server.
// Serves the same app page (public/index.html) with a small client (public/shim.js)
// that talks to this server instead of Claude.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, migrate } from './lib/db.js';
import { migrateFin, upload as finUpload, uploadPhotos as finPhotos, review as finReview, finOp } from './lib/fin/store.js';
import { photosOf } from './lib/fin/photo.js';
import { state as finState, view as finView, lines as finLines, wording as finWording, isDay } from './lib/fin/calc.js';
import { grow as finGrow, profit as finProfit } from './lib/fin/more.js';
import { dash as finDash } from './lib/fin/dash.js';
import { costs as finCosts, costHistory, costsBook } from './lib/fin/costs.js';
import { COLLECTIONS, ROLES, ROLE_NAMES, PREVIEW_REFUSAL, HIDDEN_FIELDS, canRead, canReadCollection, writeRefusal, redact, protectHidden, ORGS, orgsOf, orgOf, keeperWarehouses, isOwner, notYours, roleName, mayFinance, mayUpload, mayReadPhotos } from './lib/rules.js';
import {
  COOKIE, cookieOptions, createSession, endSession, userFromRequest, ensureFirstAdmin,
  hashPassword, checkPassword, checkLogin, passwordProblem, loginTry, loginOk, rememberDevice, passwordTry, passwordOk, cleanLogins,
} from './lib/auth.js';
import { readImages, sampleEnabled, IMAGE_LIMITS } from './lib/sample.js';
import { stocktakeTemplate, templateColumns } from './lib/xlsx.js';
import { fillCodes } from './lib/codes.js';
import { LOCK, inTx, logRow, newId, primeClock } from './lib/tx.js';
import { OpError, runOp, settleOp } from './lib/ops.js';
import { FILE_ROW, mayOpen, mayUse } from './lib/files.js';
import { GW } from './lib/gw.js';
import {
  BackupError, PIECE, writeBackup, listSnapshots, snapshotPath, dataSize, freeSpace, openBackup, checkBackup, runImport,
  startUpload, addPiece, dropUpload, uploadPath, saveStream, startNightly, beforeUpgrade,
} from './lib/backup.js';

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
// The browser has one signed-in account for all its tabs. A page says in X-Account whose it is: when another tab has signed in
// as someone else, or started or left the preview, nothing is read or saved from this one under the wrong account.
const keyOf = (u) => crypto.createHash('sha256').update(JSON.stringify([u.username, u.role, orgsOf(u), [...(keeperWarehouses(u) || [])].sort(), u.previewing ? u.previewing.name : 0])).digest('base64url').slice(0, 16);
// (Following a restore or a download that has started goes on: those look at whose job it is by themselves.)
function sameAccount(req) {
  const get = req.method === 'GET';
  if (get && /^\/api\/(import\/job|export\/state)\//.test(req.path)) return;
  const k = req.get('X-Account') || (req.path === '/api/events' && req.query.a); // EventSource can't send a header
  if (k && k !== keyOf(req.user)) throw new HttpError(409, 'account_changed', 'الحساب المفتوح على المتصفح ده اتغيّر، أو صلاحياته اتغيّرت' + (get || req.path === '/api/db/query' || req.path === '/api/db/get' || req.path === '/api/gw' ? '' : '، فمحصلش حفظ') + '. حدّث الصفحة.');
}
async function attachUser(req) { if (req.user === undefined) req.user = await userFromRequest(req); return req.user; }
const needUser = wrap(async (req, res, next) => {
  if (!(await attachUser(req))) throw new HttpError(401, 'unauthenticated', 'سجّل دخول الأول.');
  sameAccount(req);
  next();
});
// Users, upload links, backups and the log hold both companies: only for the general manager of both.
const needAdmin = wrap(async (req, res, next) => {
  if (!(await attachUser(req))) throw new HttpError(401, 'unauthenticated', 'سجّل دخول الأول.');
  sameAccount(req);
  if (!req.user.owner) throw new HttpError(403, 'forbidden', req.user.realRole === 'admin' ? 'الصفحة دي فيها بيانات الشركتين، فهي للمدير العام اللي ليه الشركتين بس.' : 'الصفحة دي للمدير بس.');
  // In preview nothing is saved from this page either; moving from one preview to another is the only thing left.
  if (req.method !== 'GET' && req.path !== '/api/preview') noPreview(req);
  next();
});
function noPreview(req) { if (req.user.previewing) throw new HttpError(403, 'permission_denied', PREVIEW_REFUSAL); }
// Every state-changing API call must carry this header (blocks cross-site form posts).
function needAppHeader(req, res, next) {
  if (req.method !== 'GET' && req.get('X-App') !== '1') return next(new HttpError(403, 'forbidden', 'طلب مش مسموح.'));
  next();
}
app.use('/api', needAppHeader);

// ---------- pages ----------
// What a page may load and run: our own files only. The scripts written inside a page are allowed by their
// fingerprint, so nothing that reaches the page as data can run. Styles may stay inside the page.
function sendPage(res, html) {
  const own = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  res.set('Content-Security-Policy', ["default-src 'self'", `script-src 'self' ${own.join(' ')}`.trim(), "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; '));
  res.type('html').send(html);
}
const page = (f) => fs.readFileSync(pub(f), 'utf8');
// What the page knows about the user. It only hides what the server refuses anyway.
const meOf = (user) => ({ key: keyOf(user), username: user.username, name: user.name, role: user.role, roleName: roleName(user), realRole: user.realRole, owner: user.owner, previewing: user.previewing || null, orgs: orgsOf(user), finance: mayFinance(user), scope: user.scope || {} });
function pageFor(user) {
  const me = JSON.stringify(meOf(user)).replace(/</g, '\\u003c');
  const inject = `<link rel="manifest" href="/manifest.webmanifest">\n<link rel="icon" href="/icon-192.png">\n<link rel="apple-touch-icon" href="/icon-180.png">\n<meta name="apple-mobile-web-app-title" content="المخازن">\n<script>window.__ME=${me};</script>\n<script src="/shim.js"></script>\n`;
  return page('index.html').replace('<title>', () => inject + '<title>');
}

app.get('/', wrap(async (req, res) => {
  if (!(await attachUser(req))) return res.redirect('/login');
  await rememberDevice(req, res, req.user.username);
  sendPage(res.set('Cache-Control', 'no-store'), pageFor(req.user));
}));
app.get('/login', wrap(async (req, res) => {
  if (await attachUser(req)) return res.redirect('/');
  sendPage(res.set('Cache-Control', 'no-store'), page('login.html'));
}));
app.get('/admin', wrap(async (req, res) => {
  if (!(await attachUser(req))) return res.redirect('/login');
  if (!req.user.owner) return res.redirect('/');
  sendPage(res.set('Cache-Control', 'no-store'), page('admin.html'));
}));
// The barcode library is ours too, so labels don't depend on another site (licence next to it).
app.get('/vendor/JsBarcode.all.min.js', (req, res) => res.set('Cache-Control', 'public, max-age=31536000, immutable').sendFile(pub('vendor/JsBarcode.all.min.js')));
app.get('/shim.js', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(pub('shim.js')));
// Installing the site as an app (these must load without signing in).
app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').set('Cache-Control', 'no-cache').sendFile(pub('manifest.webmanifest')));
app.get('/sw.js', (req, res) => res.type('application/javascript').set('Cache-Control', 'no-cache').sendFile(pub('sw.js')));
app.get('/fin.js', (req, res) => res.type('application/javascript').set('Cache-Control', 'no-cache').sendFile(pub('fin.js')));
app.get('/invoice.js', (req, res) => res.type('application/javascript').set('Cache-Control', 'no-cache').sendFile(pub('invoice.js')));
app.get('/offline.html', (req, res) => sendPage(res.set('Cache-Control', 'no-cache'), page('offline.html')));
for (const f of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
  app.get('/' + f, (req, res) => res.set('Cache-Control', 'public, max-age=86400').sendFile(pub(f)));
}
app.get('/favicon.ico', (req, res) => res.set('Cache-Control', 'public, max-age=86400').type('png').sendFile(pub('icon-192.png')));
app.get('/healthz', wrap(async (req, res) => { await pool.query('SELECT 1'); res.type('text').send('ok'); }));

// ---------- login ----------
app.post('/api/login', express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const t = await loginTry(req, username);
  if (t.wait) throw new HttpError(429, 'too_many', t.wait);
  const { rows } = await pool.query('SELECT id, pass_hash, active FROM users WHERE username = $1', [username]);
  const u = rows[0];
  if (!(await checkLogin(password, u))) throw new HttpError(401, 'bad_login', 'اسم المستخدم أو كلمة السر غلط.');
  res.cookie(COOKIE, await createSession(u.id), cookieOptions(req));
  await loginOk(req, res, t);
  await logRow(pool, username, { op: 'login', label: 'دخول' });
  res.json({ ok: true });
}));
app.post('/api/logout', wrap(async (req, res) => {
  const u = await attachUser(req);
  if (u) await endSession(u.token);
  res.clearCookie(COOKIE, { path: '/' }).json({ ok: true });
}));
app.get('/api/me', needUser, (req, res) => res.json(meOf(req.user)));
app.post('/api/me/password', needUser, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  noPreview(req);
  const { current, next: nw } = req.body || {};
  if (!(await passwordTry(req.user.id))) throw new HttpError(429, 'too_many', 'محاولات كتير غلط. استنى ربع ساعة وجرّب تاني.');
  const { rows } = await pool.query('SELECT pass_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await checkPassword(String(current || ''), rows[0].pass_hash))) throw new HttpError(400, 'bad_password', 'كلمة السر الحالية غلط.');
  await passwordOk(req.user.id);
  const p = passwordProblem(nw, req.user.username) || (nw === current ? 'كلمة السر الجديدة هي نفس القديمة.' : null);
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
const listeners = new Map(); // open connection -> its user
// orgs: the companies it changed in. The people of the other one aren't told.
function broadcast(collection, orgs = ORGS) {
  if (collection === 'warehouses') whOrgs = null;
  const msg = `data: ${JSON.stringify({ c: collection })}\n\n`, of = [...orgs];
  for (const [res, user] of listeners) if (canReadCollection(user, collection) && orgsOf(user).some((o) => of.includes(o))) res.write(msg);
}
app.get('/api/events', needUser, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  listeners.set(res, req.user);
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
  // Another company's records are left out here, before the limit: otherwise a missing row would tell that one is there.
  const both = isOwner(req.user), whOrg = both ? {} : await warehouseOrgs();
  let notMine = () => 'true';
  if (!both) {
    const mine = orgsOf(req.user);
    if (collection === 'items' || collection === 'warehouses') {
      params.push(mine);
      conds.push(`coalesce(nullif(data->>'org', ''), 'orki') = ANY($${params.length})`);
    } else if (['moves', 'counts', 'inbox'].includes(collection)) {
      params.push(Object.keys(whOrg).filter((id) => !mine.includes(whOrg[id])));
      const n = params.length;
      notMine = (d) => `coalesce(${d}->>'wh', '') <> ALL($${n})`;
      conds.push(notMine('data'));
    }
  }
  // org: movements of one company only, so a stocktake in the factory doesn't push Golden Wave's out of the latest ones
  if (org && collection === 'moves') {
    const wo = both ? await warehouseOrgs() : whOrg, known = Object.keys(wo);
    params.push(known.filter((id) => wo[id] === org), known, org);
    const n = params.length; // a warehouse that is gone for good is placed by its item
    conds.push(`(data->>'wh' = ANY($${n - 2}) OR (NOT data->>'wh' = ANY($${n - 1}) AND data->>'itemId' IN (SELECT i.id FROM docs i WHERE i.collection = 'items' AND coalesce(i.data->>'org','orki') = $${n})))`);
  }
  // recent: every draft, the last approved stocktake of each warehouse, and the latest ones
  if (collection === 'counts' && Number(recent) > 0) {
    params.push(Math.min(Math.floor(Number(recent)), 5000));
    conds.push(`(data->>'status' = 'draft' OR id IN (SELECT DISTINCT ON (c.data->>'wh') c.id FROM docs c WHERE c.collection = 'counts' AND ${notMine('c.data')} AND c.data->>'status' = 'applied' ORDER BY c.data->>'wh', c.data->>'date' DESC, c.data->'at' DESC)
      OR id IN (SELECT c.id FROM docs c WHERE c.collection = 'counts' AND ${notMine('c.data')} ORDER BY c.data->>'date' DESC, c.data->'at' DESC LIMIT $${params.length}))`);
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
  res.json({ docs: rows.filter((r) => canRead(req.user, collection, r.data, whOrg, r.id)).map((r) => ({ id: r.id, data: redact(req.user, collection, r.data) })) });
}));

app.post('/api/db/get', needUser, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const { collection, id } = req.body || {};
  checkCollection(collection); checkId(id);
  const { rows } = await pool.query('SELECT data FROM docs WHERE collection = $1 AND id = $2', [collection, id]);
  const d = rows[0]?.data;
  const ok = d && canRead(req.user, collection, d, isOwner(req.user) ? {} : await warehouseOrgs(), id);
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
  let orgs;
  await inTx(async (tx) => {
    const wo = await warehouseOrgs(tx.client), found = await tx.get(collection, id);
    // a record he may not read gets the same answer as one that isn't there, before anything in it is compared with what he sent
    const before = found && canRead(req.user, collection, found, wo, id) ? structuredClone(found) : null;
    let after = null;
    if (op === 'update') {
      if (!before) throw new HttpError(404, 'not_found', 'البيان ده مش موجود.');
      after = deepMerge(structuredClone(before), data);
    } else if (op !== 'delete') after = stripDeletes(data);
    after = protectHidden(req.user, collection, before, after);
    const refusal = writeRefusal(req.user, collection, before, after, wo, id);
    if (refusal) throw new HttpError(403, 'permission_denied', refusal);
    if (collection === 'items' && after.photo && after.photo !== before.photo && !(await mayUse(tx.client, req.user, String(after.photo)))) throw new HttpError(404, 'not_found', 'الصورة مش موجودة.');
    orgs = [before, after].filter(Boolean).map((d) => orgOf(collection, d, wo));
    tx.put(collection, id, after);
    const changes = tx.changes();
    await tx.flush(req.user.username);
    if (changes.length) await logRow(tx.client, req.user.username, { c: collection, id, op, label: collection === 'items' ? 'تعديل صنف: ' + (after.name || '') : after.status === 'dismissed' ? 'شال جرد وصل من اللينك' : '', changes });
  });
  broadcast(collection, orgs);
  res.json({ id });
}));

// Golden Wave's balances, statements and reports, over all its invoices and payments (lib/gw.js).
app.post('/api/gw', needUser, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const what = req.body?.what;
  if (!Object.hasOwn(GW, what)) throw new HttpError(400, 'invalid_argument', 'طلب غير صالح.');
  if (req.user.role !== 'admin') throw new HttpError(403, 'permission_denied', 'حسابات جولدن ويف للمدير العام بس.');
  if (!orgsOf(req.user).includes('gw')) throw new HttpError(403, 'permission_denied', notYours(req.user));
  res.json(await GW[what](req.body));
}));

// «التحليل المالي»: every address of it passes here first.
app.use('/api/finance', needUser, (req, res, next) => {
  if (mayFinance(req.user)) return next();
  next(new HttpError(403, 'permission_denied', req.user.previewing ? 'التحليل المالي مقفول في وضع المعاينة. ارجع لحسابك.' : 'التحليل المالي لصاحب البرنامج بس دلوقتي.'));
});
const noStore = (res) => res.set('Cache-Control', 'no-store'), days2 = (q) => { if ((q.from || q.to) && !(isDay(q.from) && isDay(q.to))) throw new HttpError(400, 'invalid_argument', 'فترة مش صالحة.'); return q; };
app.get('/api/finance/state', wrap(async (req, res) => noStore(res).json(await finState())));
app.get('/api/finance/view', wrap(async (req, res) => noStore(res).json(await finView(days2(req.query)))));
app.get('/api/finance/grow', wrap(async (req, res) => noStore(res).json(await finGrow())));
app.get('/api/finance/profit', wrap(async (req, res) => noStore(res).json(await finProfit(days2(req.query)))));
app.get('/api/finance/dash', wrap(async (req, res) => { const q = req.query; days2(q); if (!q.from) throw new HttpError(400, 'invalid_argument', 'اختار فترة.'); if ((q.cf || q.ct) && !(isDay(q.cf) && isDay(q.ct) && q.cf <= q.ct)) throw new HttpError(400, 'invalid_argument', 'فترة المقارنة مش صالحة.'); if (q.from > q.to || q.from < '2000-01-01' || Date.parse(q.to) - Date.parse(q.from) > 4000 * 864e5) throw new HttpError(400, 'invalid_argument', 'الفترة لازم تبدأ قبل ما تخلص، وتكون 10 سنين بالكتير.'); noStore(res).json(await finDash(q)); }));
app.get('/api/finance/costs', wrap(async (req, res) => noStore(res).json(await finCosts())));
app.get('/api/finance/costs/history', wrap(async (req, res) => noStore(res).json(await costHistory(req.query.id))));
app.get('/api/finance/costs.xlsx', wrap(async (req, res) => noStore(res).set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('تكاليف المنتجات.xlsx')}` }).send(await costsBook())));
app.get('/api/finance/lines', wrap(async (req, res) => noStore(res).json(await finLines(days2(req.query)))));
app.post('/api/finance/upload', express.raw({ type: () => true, limit: '20mb' }), wrap(async (req, res) => res.json(await finUpload(req.user, req.body, req.query.name))));
// photos, one after the other in the body; sizes: how many bytes each one is
app.post('/api/finance/photos', express.raw({ type: () => true, limit: '20mb' }), wrap(async (req, res) => { const sizes = String(req.query.sizes || '').split(',').map(Number); if (sizes.length > 20 || sizes.some((n) => !Number.isSafeInteger(n) || n < 1)) throw new HttpError(400, 'invalid_argument', 'الصور ماوصلتش كاملة. جرّب تاني.'); res.json(await finPhotos(req.user, req.body, sizes, req.query.name)); }));
app.get('/api/finance/photo/:id/:n', wrap(async (req, res) => {
  const f = (await pool.query('SELECT f.bytes FROM fin_batches b JOIN fin_files f ON f.id = b.file_id WHERE b.id = $1', [req.params.id])).rows[0], p = f && photosOf(f.bytes)[Number(req.params.n)]; if (!p) throw new HttpError(404, 'not_found', 'الصورة مش موجودة.');
  noStore(res).set({ 'Content-Type': 'image/jpeg', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" }).send(p);
}));
app.get('/api/finance/review', wrap(async (req, res) => { const ids = String(req.query.ids || '').split(',').filter((x) => /^[a-z0-9]{10,40}$/.test(x)).slice(0, 40); noStore(res).json(ids.length ? await finReview(pool, ids) : []); }));
app.get('/api/finance/file/:id', wrap(async (req, res) => {
  const f = (await pool.query('SELECT f.name, f.bytes FROM fin_batches b JOIN fin_files f ON f.id = b.file_id WHERE b.id = $1', [req.params.id])).rows[0];
  if (!f) throw new HttpError(404, 'not_found', 'الملف مش موجود.');
  noStore(res).set({ 'Content-Type': f.bytes.subarray(0, 2).toString() === 'PK' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}` }).send(f.bytes);
}));
app.post('/api/finance/words', express.json({ limit: '1kb' }), wrap(async (req, res) => noStore(res).json(await finWording(req.user, days2(req.body || {})))));
app.post('/api/finance/op', express.json({ limit: '200kb' }), wrap(async (req, res) => res.json(await finOp(req.user, req.body || {}, (touched) => { for (const k of touched) broadcast(k, ['orki']); }))));

// The app's actions: checked, calculated and saved here in one step (lib/ops.js).
app.post('/api/op', needUser, express.json({ limit: '5mb' }), wrap(async (req, res) => {
  const { result, touched, orgs } = await runOp(req.user, req.body || {});
  for (const c of touched) broadcast(c, orgs);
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
// A picture or file opens only for who may see a record it belongs to, or for who has just uploaded it.
// Anything else gets the same answer as a file that isn't there.
let whOrgs = null; // kept until a warehouse changes: a page of items asks for hundreds of pictures at once
const cachedOrgs = () => (whOrgs ||= warehouseOrgs().catch((e) => { whOrgs = null; throw e; }));
app.get('/_blob/:id', needUser, wrap(async (req, res) => {
  checkId(req.params.id);
  const a = (await pool.query(FILE_ROW, [req.params.id])).rows[0];
  if (!a || !(await mayOpen(pool, req.user, req.params.id, a, cachedOrgs))) throw new HttpError(404, 'not_found', 'الصورة مش موجودة.');
  const { rows } = await pool.query('SELECT bytes FROM assets WHERE id = $1', [req.params.id]);
  res.set({ 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" }).type(a.mime).send(rows[0].bytes);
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
setInterval(() => cleanLogins().catch((e) => console.error('sign-in counts cleanup:', e.message)), 3600e3).unref();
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

app.get('/u/:token', (req, res) => sendPage(res.set({ 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer' }), page('upload.html')));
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
  broadcast('inbox', ['orki']);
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
  const label = clean(req.body?.label, 60);
  if (!label) throw new HttpError(400, 'invalid_argument', 'اكتب اسم للينك، زي اسم أمين المخزن.');
  const whs = await linkWarehouses(req.body?.whs);
  if (!whs.length) throw new HttpError(400, 'invalid_argument', 'اختار مخزن واحد على الأقل.');
  const id = newId();
  // One statement, one after the other: two presses at the same moment can't both find that there is no such link.
  await inTx(async ({ client }) => {
    if (!req.body?.again) {
      const { rows } = await client.query('SELECT label, created_at FROM upload_links WHERE active AND lower(label) = lower($1) AND whs @> $2::jsonb AND whs <@ $2::jsonb LIMIT 1', [label, JSON.stringify(whs)]);
      if (rows[0]) throw new HttpError(409, 'exists', 'فيه لينك شغال فعلاً باسم «' + rows[0].label + '» لنفس المخازن.');
    }
    await client.query('INSERT INTO upload_links (id, token, label, whs, created_by) VALUES ($1,$2,$3,$4,$5)', [id, newToken(), label, JSON.stringify(whs), req.user.username]);
    await logRow(client, req.user.username, { c: 'links', id, op: 'link', label: 'لينك رفع جديد: ' + label });
  });
  res.json({ id });
}));
app.post('/api/links/:id', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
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
  if (!orgsOf(req.user).includes('orki')) throw new HttpError(403, 'permission_denied', notYours(req.user));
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
  if (given.length) broadcast('items', ['orki']);
  const byWh = {};
  for (const g of given) byWh[g.wh] = (byWh[g.wh] || 0) + 1;
  res.json({ done: given.length, byWh: whsList.filter((w) => byWh[w.id]).map((w) => ({ name: w.name, n: byWh[w.id], first: given.find((g) => g.wh === w.id).code })) });
}));

// ---------- preview: the general manager sees the app as someone else ----------
app.post('/api/preview', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const { userId, role, orgs } = req.body || {};
  let preview;
  if (userId) {
    const { rows } = await pool.query('SELECT name, username, role, scope FROM users WHERE id = $1 AND active', [Number(userId)]);
    const u = rows[0];
    if (!u || isOwner(u)) throw new HttpError(400, 'invalid_argument', 'اختار مستخدم مش مدير عام للشركتين.');
    preview = { role: u.role, scope: u.scope || {}, name: u.name || u.username };
  } else {
    if (!ROLES.includes(role)) throw new HttpError(400, 'invalid_argument', 'اختار دور.');
    preview = { role, scope: role === 'admin' ? adminScope({ companies: orgs }) : {}, name: '' };
    if (isOwner(preview)) throw new HttpError(400, 'invalid_argument', 'اختار دور.');
    preview.name = roleName(preview);
  }
  await pool.query('UPDATE sessions SET preview = $1 WHERE token = $2', [preview, req.user.token]);
  res.json({ ok: true });
}));
app.post('/api/preview/stop', needUser, wrap(async (req, res) => {
  await pool.query('UPDATE sessions SET preview = NULL WHERE token = $1', [req.user.token]);
  res.json({ ok: true });
}));

// ---------- admin: users, export, import ----------
// One company or both, for a general manager. Both is written as nothing, as it was before companies could be chosen.
function adminScope(s) {
  if (s.companies === undefined) return {};
  const companies = Array.isArray(s.companies) ? ORGS.filter((o) => s.companies.includes(o)) : [];
  if (!companies.length) throw new HttpError(400, 'invalid_argument', 'اختار شركة واحدة على الأقل.');
  return companies.length === ORGS.length ? {} : { companies };
}
// Keeps only what applies to the role: companies for a general manager, warehouses for a storekeeper.
async function cleanScope(role, scope) {
  const s = scope && typeof scope === 'object' ? scope : {};
  if (role === 'admin') return adminScope(s);
  if (Array.isArray(s.companies) && s.companies.includes('gw')) throw new HttpError(400, 'invalid_argument', 'جولدن ويف للمدير العام بس دلوقتي. صلاحيات موظف جولدن ويف لسه متحددتش.');
  if (role === 'keeper') {
    const ids = Array.isArray(s.warehouses) ? s.warehouses.map(String) : [];
    const { rows } = await pool.query("SELECT id FROM docs WHERE collection = 'warehouses' AND COALESCE(data->>'org','orki') = 'orki' AND id = ANY($1)", [ids]);
    if (!rows.length) throw new HttpError(400, 'invalid_argument', 'اختار مخزن واحد على الأقل لأمين المخزن.');
    return { warehouses: rows.map((r) => r.id) };
  }
  return {};
}
// Changes what a user may do (now = null stops the account) and signs him out. One at a time, and the one who
// asks is checked again inside: two general managers who take each other's rights at the same moment
// can't leave the app without anybody who has both companies.
async function changeRights(req, id, now) {
  await inTx(async ({ client }) => {
    const { rows } = await client.query('SELECT role, scope FROM users WHERE id = $1 AND active', [req.user.id]);
    if (!rows[0] || !isOwner(rows[0])) throw new HttpError(403, 'forbidden', 'صلاحيات حسابك اتغيّرت. حدّث الصفحة.');
    if (now) await client.query('UPDATE users SET role = $1, scope = $2 WHERE id = $3', [now.role, now.scope, id]);
    else await client.query('UPDATE users SET active = false WHERE id = $1', [id]);
    await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
  });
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
  const p = passwordProblem(req.body?.password, username);
  if (p) throw new HttpError(400, 'weak_password', p);
  try {
    await pool.query('INSERT INTO users (username, name, role, scope, pass_hash) VALUES ($1,$2,$3,$4,$5)', [username, name, role, scope, await hashPassword(req.body.password)]);
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'exists', 'اسم المستخدم ده موجود.');
    throw e;
  }
  await logRow(pool, req.user.username, { c: 'users', id: username, op: 'user', label: 'مستخدم جديد: ' + (name || username) + ' (' + roleName({ role, scope }) + ')' });
  res.json({ ok: true });
}));
app.post('/api/users/:id', needAdmin, express.json({ limit: '10kb' }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { name, role, active, password, scope } = req.body || {};
  if (id === req.user.id && (active === false || (role && role !== 'admin') || scope?.companies !== undefined)) throw new HttpError(400, 'invalid_argument', 'مينفعش توقف حسابك، ولا تشيل منه صلاحية المدير أو شركة من الشركتين.');
  if (role !== undefined && !ROLES.includes(role)) throw new HttpError(400, 'invalid_argument', 'دور غير صالح.');
  const old = (await pool.query('SELECT username, name, role, scope, active FROM users WHERE id = $1', [id])).rows[0];
  if (!old) throw new HttpError(404, 'not_found', 'المستخدم مش موجود.');
  const did = [];
  let same = false;
  if (password !== undefined) {
    const p = passwordProblem(password, old.username);
    if (p) throw new HttpError(400, 'weak_password', p);
    await pool.query('UPDATE users SET pass_hash = $1 WHERE id = $2', [await hashPassword(password), id]);
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    did.push('اتغيّرت كلمة السر');
  }
  if (name !== undefined) { await pool.query('UPDATE users SET name = $1 WHERE id = $2', [String(name).slice(0, 80), id]); if (String(name) !== old.name) did.push('الاسم بقى ' + String(name).slice(0, 80)); }
  if (role !== undefined || scope !== undefined) {
    const r = role ?? old.role;
    // a users page opened before companies could be chosen says nothing about them: that must not open the other one to him
    const s = r === 'admin' && old.role === 'admin' && scope?.companies === undefined ? { companies: old.scope?.companies } : scope;
    const now = { role: r, scope: await cleanScope(r, s) }, may = (u) => JSON.stringify([u.role, orgsOf(u), u.role === 'keeper' ? [...(u.scope?.warehouses || [])].sort() : 0]);
    if (may(now) !== may(old)) { // saved without a change: he isn't signed out for nothing
      await changeRights(req, id, now);
      did.push(roleName(now) !== roleName(old) ? 'الدور كان ' + (roleName(old) || old.role) + ' وبقى ' + roleName(now) : 'اتغيّرت مخازنه');
    } else same = true;
  }
  if (active !== undefined) {
    if (active) await pool.query('UPDATE users SET active = true WHERE id = $1', [id]);
    else await changeRights(req, id, null);
    if (!!active !== old.active) did.push(active ? 'الحساب اتفتح' : 'الحساب اتوقف');
  }
  const said = did.filter(Boolean);
  if (said.length) await logRow(pool, req.user.username, { c: 'users', id: old.username, op: 'user', label: 'المستخدم ' + (old.name || old.username) + ': ' + said.join('، ') });
  res.json({ ok: true, same });
}));
// ---------- backups ----------
const asHttp = (fn) => wrap(async (req, res) => {
  try { await fn(req, res); } catch (e) { if (e instanceof BackupError) throw new HttpError(400, 'invalid_argument', e.message); throw e; }
});
// A download runs outside the page, so the page can't see it fail. It first asks for a number, and then asks
// how the download with that number is going.
const sizeFor = async (user) => ({ ...(await dataSize()), ...(mayFinance(user) ? {} : { reports: 0, finance: 0 }) });
const downloads = new Map();
app.post('/api/export/start', needAdmin, express.json({ limit: '10kb' }), asHttp(async (req, res) => {
  const { only, name } = req.body || {};
  if (name) snapshotPath(name);
  const z = await sizeFor(req.user), t = newId();
  for (const [k, d] of downloads) if (Date.now() - d.at > 86400e3) downloads.delete(k);
  downloads.set(t, { user: req.user.id, at: Date.now(), state: 'waiting' });
  res.json({ t, size: name ? listSnapshots().find((x) => x.name === name)?.size : z.data + z.finance + (only === 'data' ? 0 : (z.pictures + z.reports) * 4 / 3) });
}));
app.get('/api/export/state/:t', needAdmin, wrap(async (req, res) => {
  const d = downloads.get(req.params.t);
  if (!d || d.user !== req.user.id) throw new HttpError(404, 'gone', 'السيرفر اتعمله إعادة تشغيل والنسخة بتنزل. نزّلها تاني.');
  res.set('Cache-Control', 'no-store').json({ state: d.state, sent: d.sock ? d.sock.bytesWritten - d.from : d.sent || 0 });
}));
// Follows one download to its end, and logs it only when all of it was sent.
function follow(req, res, op, label) {
  const d = downloads.get(String(req.query.t || '')) || {};
  Object.assign(d, { state: 'running', sock: res.socket, from: res.socket.bytesWritten });
  res.on('close', () => {
    const ok = res.writableFinished && res.statusCode < 400;
    Object.assign(d, { state: ok ? 'done' : 'failed', sent: d.sock.bytesWritten - d.from, sock: null });
    if (ok) logRow(pool, req.user.username, { op, label }).catch((e) => console.error('log:', e.message));
  });
}
app.get('/api/export', needAdmin, asHttp(async (req, res) => {
  noPreview(req);
  const data = req.query.only === 'data';
  follow(req, res, data ? 'export-data' : 'export', data ? 'تنزيل البيانات من غير الصور' : 'تنزيل نسخة احتياطية');
  await pool.query('SELECT 1'); // a database that is down is said now, not in the middle of the file
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="inventory-${data ? 'data' : 'backup'}-${new Date().toISOString().slice(0, 10)}.json"` });
  try { await writeBackup(res, { pictures: !data, finance: mayFinance(req.user) }); res.end(); } catch (e) { if (!res.headersSent) throw e; console.error('export:', e.message); res.destroy(); }
}));
// The automatic copies kept on the server, how big everything is, and when the owner last downloaded one.
app.get('/api/backups', needAdmin, asHttp(async (req, res) => {
  const { rows } = await pool.query("SELECT max(at) FILTER (WHERE op = 'export') AS at, max(at) FILTER (WHERE op = 'export-data') AS data FROM audit WHERE op IN ('export', 'export-data')");
  res.set('Cache-Control', 'no-store').json({ list: listSnapshots(), lastDownload: rows[0].at, lastData: rows[0].data, ...(req.query.sizes ? { size: await sizeFor(req.user), free: freeSpace() } : {}) });
}));
app.get('/api/backups/:name', needAdmin, asHttp(async (req, res) => {
  noPreview(req);
  if (!mayFinance(req.user) && (await pool.query('SELECT 1 FROM fin_batches LIMIT 1')).rowCount) throw new HttpError(403, 'forbidden', 'النسخ دي فيها بيانات التحليل المالي، فتنزيلها لصاحب البرنامج بس. تقدر تنزّل نسخة جديدة من الزرار اللي فوق.');
  follow(req, res, 'export', 'تنزيل نسخة احتياطية');
  const p = snapshotPath(req.params.name);
  res.set('Cache-Control', 'no-store').download(p, req.params.name);
}));

// Reading and importing a big file can take longer than a phone or nginx keeps a request open: the page starts
// the work and asks how far it got. A phone that sleeps in the middle finds the answer when it wakes up.
// The page names the work (?job=), so the same request sent again after a lost reply joins it and doesn't start it twice.
const jobs = new Map();
function startJob(req, fn) {
  const id = String(req.query.job); checkId(id);
  for (const [k, j] of jobs) if (j.end && Date.now() - j.end > 3600e3) jobs.delete(k);
  if (jobs.has(id)) return { ok: true };
  const j = { user: req.user.id };
  jobs.set(id, j);
  Promise.resolve((step, n, of) => Object.assign(j, { step, n, of })).then(fn).then((r) => { j.result = r; }, (e) => { j.error = e; }).finally(() => { j.end = Date.now(); });
  return { ok: true };
}
app.get('/api/import/job/:id', needAdmin, asHttp(async (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j || j.user !== req.user.id) throw new HttpError(410, 'gone', 'السيرفر اتعمله إعادة تشغيل في النص. بص في سجل التعديلات: لو مفيش سطر «استيراد بيانات» يبقى محصلش أي تغيير، وجرّب تاني.');
  if (j.error) throw j.error;
  res.set('Cache-Control', 'no-store').json(j.end ? { done: true, result: j.result } : { step: j.step, n: j.n, of: j.of });
}));
// check = say what would happen; without it the import runs, after saving a copy of the current data.
async function bring(req, file, mode, step) {
  step?.('بيراجع الملف');
  const b = await openBackup(file);
  try {
    const c = await checkBackup(b), finance = mayFinance(req.user);
    if (!finance) delete c.finance; // not his to see, and his import doesn't touch it
    if (req.query.check) return c;
    const { counts, saved } = await runImport(b, mode, req.user.username, step, { finance });
    for (const k of COLLECTIONS) broadcast(k);
    return { ok: true, counts, saved, missingFiles: c.missingFiles };
  } finally { await b.close(); }
}
// A file from the owner's device: start, then the pieces, then check, then import. It is removed after the import and after any error.
app.post('/api/import/file', needAdmin, express.json({ limit: '10kb' }), asHttp(async (req, res) => res.json({ id: startUpload(req.user.id, req.body?.size) })));
app.post('/api/import/file/:id', needAdmin, express.raw({ type: () => true, limit: PIECE }), asHttp(async (req, res) => {
  res.json({ size: await addPiece(req.user.id, req.params.id, Number(req.query.at), req.body) });
}));
app.post('/api/import/file/:id/drop', needAdmin, (req, res) => { dropUpload(req.user.id, req.params.id); res.json({ ok: true }); });
app.post('/api/import/file/:id/run', needAdmin, asHttp(async (req, res) => {
  const drop = () => dropUpload(req.user.id, req.params.id);
  res.json(startJob(req, async (step) => {
    try { const r = await bring(req, uploadPath(req.user.id, req.params.id), String(req.query.mode || 'missing'), step); if (!req.query.check) drop(); return r; } catch (e) { drop(); throw e; }
  }));
}));
// The whole file in one request, as pages opened before pieces existed still send it.
app.post('/api/import', needAdmin, asHttp(async (req, res) => {
  const id = await saveStream(req.user.id, req);
  try { res.json(await bring(req, uploadPath(req.user.id, id), String(req.query.mode || 'missing'))); } finally { dropUpload(req.user.id, id); }
}));
app.post('/api/backups/:name/restore', needAdmin, asHttp(async (req, res) => {
  const p = snapshotPath(req.params.name);
  res.json(req.query.job ? startJob(req, (step) => bring(req, p, 'replace', step)) : await bring(req, p, 'replace'));
}));

// ---------- the log: who changed what, and when (general manager only) ----------
app.get('/api/log', needAdmin, wrap(async (req, res) => {
  noPreview(req);
  const p = [], cond = [], before = Number(req.query.before), q = clean(req.query.q, 60), who = clean(req.query.user, 80);
  if (Number.isSafeInteger(before) && before > 0) { p.push(before); cond.push(`id < $${p.length}`); }
  if (!mayFinance(req.user)) cond.push("collection IS DISTINCT FROM 'finance'");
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
await migrateFin();
await ensureFirstAdmin();
await primeClock();
startNightly();
app.listen(port, host, () => console.log(`Listening on ${host}:${port}`));
