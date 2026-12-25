// Passwords (scrypt), login sessions and limits on wrong passwords in the database, and the first admin.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { pool } from './db.js';
import { isOwner } from './rules.js';

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
export const COOKIE = 'sid';

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pw), salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function checkPassword(pw, stored) {
  const [kind, salt, key] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(String(pw), Buffer.from(salt, 'base64'), want.length);
  return crypto.timingSafeEqual(want, got);
}

// A name that doesn't exist takes as long to refuse as one that does.
const nobody = hashPassword(crypto.randomBytes(16).toString('hex'));
export const checkLogin = async (pw, user) => (await checkPassword(pw, user ? user.pass_hash : await nobody)) && !!user?.active;

// The first passwords anybody tries: easy runs on the keyboard (one, or a few joined), a repeated piece, the user's own name, and famous words with a few digits after them.
const COMMON = new Set(['password', 'passwd', 'pass', 'mypassword', 'changeme', 'letmein', 'welcome', 'admin', 'administrator', 'manager', 'owner', 'user', 'guest', 'test', 'login', 'secret', 'master', 'iloveyou', 'qwerty', 'qazwsx', 'abc', 'abcd',
  'abcde', 'google', 'facebook', 'whatsapp', 'samsung', 'iphone', 'egypt', 'cairo', 'mohamed', 'muhammad', 'mohammed', 'ahmed', 'mahmoud', 'mostafa', 'inventory', 'stock', 'warehouse', 'orkim', 'orchem', 'orki', 'golden', 'goldenwave',
  'sunshine', 'princess', 'football', 'superman', 'computer', 'internet', 'liverpool', 'barcelona', 'realmadrid', 'zamalek', 'alahly', 'habibi', 'bismillah',
  'كلمةالسر', 'كلمةسر', 'كلمهالسر', 'كلمهسر', 'باسورد', 'باسوورد', 'مخازن', 'المخازن', 'مخزن', 'اوركيم', 'أوركيم', 'جولدنويف', 'محمد', 'احمد', 'أحمد', 'مصر', 'الزمالك', 'الاهلي', 'بسمالله']);
const RUNS = ['012345678901234567890', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1qaz2wsx3edc4rfv5tgb', '1q2w3e4r5t6y7u8i9o0p', 'q1w2e3r4t5y6u7i8o9p0', 'a1b2c3d4e5f6g7h8i9', '1a2b3c4d5e6f7g8h9i', '147258369', '789456123', '159357', '147896325', 'ضصثقفغعهخحجد', 'شسيبلاتنمكط', 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'].flatMap((x) => [x, [...x].reverse().join('')]);
const longestRun = (p) => { for (let n = p.length; n > 2; n--) for (let i = 0; i + n <= p.length; i++) if (RUNS.some((x) => x.includes(p.slice(i, i + n)))) return n; return 0; };
// How many characters are left when every run of three or more is taken out.
const outOfRuns = (p) => {
  let left = 0;
  for (let i = 0; i < p.length;) {
    let n = p.length - i;
    while (n > 2 && !RUNS.some((x) => x.includes(p.slice(i, i + n)))) n--;
    if (n > 2) i += n; else { i++; left++; }
  }
  return left;
};
export function passwordProblem(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 8) return 'كلمة السر لازم تبقى 8 حروف أو أرقام على الأقل.';
  if (pw.length > 200) return 'كلمة السر طويلة قوي.';
  const all = pw.normalize('NFKC').toLowerCase().replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 0x6f0).replace(/[\s\p{Cf}]/gu, '');
  const p = all.replace(/^(.+?)\1+$/u, '$1'), thin = p.replace(/(.)\1+/gu, '$1'); // «abcabc» is as easy as «abc», and «aabbcc» too
  if ((p !== all && p.length < 8) || new Set(p).size < 4 || thin.length < 5) return 'كلمة السر دي سهلة: نفس الحروف أو الأرقام متكررة. اكتب واحدة أصعب.';
  const short = p.length < 26, run = short ? longestRun(p) : 0;
  if (short && ((run > 4 && p.length - run <= 3) || outOfRuns(p) < 3 || outOfRuns(thin) < 2)) return 'كلمة السر دي سهلة: أرقام أو حروف ورا بعض. اكتب واحدة أصعب.';
  const me = String(username).trim().toLowerCase();
  if (me.length > 2 && p.includes(me) && p.split(me).join('').length <= 5) return 'كلمة السر شبه اسم المستخدم. اكتب واحدة تانية.';
  const plain = (t) => t.replace(/[@4]/g, 'a').replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/[$5]/g, 's'), tail = p.replace(/[^\p{L}]+$/u, ''), base = tail.replace(/^[^\p{L}]+/u, '');
  if ([base, plain(p), plain(tail), plain(base)].some((w) => COMMON.has(w) && (p.length - w.length <= 5 || longestRun(p.slice(w.length)) >= p.length - w.length - 1))) return 'كلمة السر دي مشهورة وسهلة تتخمّن. اكتب واحدة أصعب.';
  return null;
}

export async function ensureFirstAdmin() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return;
  const u = (process.env.ADMIN_USERNAME || '').trim().toLowerCase();
  const p = process.env.ADMIN_PASSWORD || '';
  if (!u || passwordProblem(p, u)) {
    console.warn('No users yet. Set ADMIN_USERNAME and ADMIN_PASSWORD (8+ characters, not an easy one) to create the first admin.');
    return;
  }
  await pool.query('INSERT INTO users (username, name, role, pass_hash) VALUES ($1,$2,$3,$4)', [u, 'المدير', 'admin', await hashPassword(p)]);
  console.log(`First admin "${u}" created.`);
}

export async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query("INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2, now() + interval '30 days')", [token, userId]);
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  return token;
}

export function cookieOptions(req) {
  return { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_DAYS * 864e5, path: '/' };
}

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; } }
  }
  return null;
}

export async function userFromRequest(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.role, u.scope, u.id = (SELECT min(id) FROM users) AS first, s.preview FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > now() AND u.active`, [token]);
  const r = rows[0];
  if (!r) return null;
  const { preview, ...user } = r, owner = isOwner(user);
  // Preview mode: the general manager sees the app as another role, or as the manager of one company, read only.
  if (preview?.role && owner && !isOwner(preview)) {
    return { ...user, token, realRole: 'admin', owner, role: preview.role, scope: preview.scope || {}, previewing: { name: preview.name || '', role: preview.role } };
  }
  return { ...user, token, realRole: user.role, owner };
}

export async function endSession(token) {
  if (token) await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
}

// ---------- limits on wrong passwords ----------
// Every try is counted before the password is checked, so many tries at the same moment can't pass together.
//   the same device or address with the same name: 10 in a quarter of an hour
//   the same name from devices and addresses that never signed in with it: 30 an hour, all of them together
// A phone that signed in before has its own count, so nobody can lock the owner out of it by guessing.
const DEV = 'dev', NEAR = { max: 10, min: 15 }, FAR = { max: 30, min: 60 };
async function count(key, min) {
  const { rows } = await pool.query(`INSERT INTO login_tries AS t (key) VALUES ($1) ON CONFLICT (key) DO UPDATE
    SET n = CASE WHEN t.since < now() - $2 * interval '1 minute' THEN 1 ELSE t.n + 1 END, since = CASE WHEN t.since < now() - $2 * interval '1 minute' THEN now() ELSE t.since END RETURNING n`, [key, min]);
  return rows[0].n;
}
const deviceOf = (req) => { const t = readCookie(req, DEV); return /^[\w-]{43}$/.test(t || '') ? 'dev:' + crypto.createHash('sha256').update(t).digest('hex') : null; };
// Returns what ok() needs, or {wait: message} when there were too many wrong tries.
export async function loginTry(req, name) {
  const user = name.slice(0, 64), dev = deviceOf(req), ip = 'ip:' + req.ip;
  const known = (await pool.query("SELECT who FROM login_known WHERE username = $1 AND who = ANY($2) AND at > now() - interval '180 days'", [user, [dev, ip].filter(Boolean)])).rows.map((r) => r.who);
  const key = (known.includes(dev) ? dev : ip) + '|' + user, all = known.length ? null : 'all|' + user;
  const n = await count(key, NEAR.min);
  if (n > NEAR.max) return { wait: 'محاولات كتير غلط. استنى ربع ساعة وجرّب تاني.' };
  if (all && await count(all, FAR.min) > FAR.max) return { wait: 'فيه محاولات كتير غلط على الاسم ده من أجهزة جديدة. ادخل من جهازك المعتاد، أو استنى ساعة وجرّب تاني.' };
  return { user, key, all, n };
}
export async function loginOk(req, res, t) {
  await pool.query('DELETE FROM login_tries WHERE key = $1', [t.key]);
  if (t.all) await pool.query('UPDATE login_tries SET n = greatest(0, n - $2) WHERE key = $1', [t.all, t.n]);
  await rememberDevice(req, res, t.user, ['ip:' + req.ip]);
}
// Marks this phone or computer as one the user signs in from.
export async function rememberDevice(req, res, username, also = []) {
  let dev = deviceOf(req);
  if (!dev) {
    const t = crypto.randomBytes(32).toString('base64url');
    dev = 'dev:' + crypto.createHash('sha256').update(t).digest('hex');
    res.cookie(DEV, t, { ...cookieOptions(req), maxAge: 365 * 864e5 });
  }
  await pool.query(`INSERT INTO login_known AS k (username, who) SELECT $1, unnest($2::text[]) ON CONFLICT (username, who) DO UPDATE SET at = now() WHERE k.at < now() - interval '1 day'`, [username, [dev, ...also]]);
}
// Guessing the current password from an open session is limited the same way.
export async function passwordTry(userId) { return (await count('pw|' + userId, NEAR.min)) <= NEAR.max; }
export const passwordOk = (userId) => pool.query('DELETE FROM login_tries WHERE key = $1', ['pw|' + userId]);
export const cleanLogins = () => pool.query("DELETE FROM login_tries WHERE since < now() - interval '1 day'; DELETE FROM login_known WHERE at < now() - interval '180 days'");
