// Passwords (scrypt), login sessions in the database, and the first admin.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { pool } from './db.js';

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

export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'كلمة السر لازم تبقى 8 حروف أو أرقام على الأقل.';
  return null;
}

export async function ensureFirstAdmin() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return;
  const u = (process.env.ADMIN_USERNAME || '').trim().toLowerCase();
  const p = process.env.ADMIN_PASSWORD || '';
  if (!u || passwordProblem(p)) {
    console.warn('No users yet. Set ADMIN_USERNAME and ADMIN_PASSWORD (8+ characters) to create the first admin.');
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
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export async function userFromRequest(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.role, u.scope, s.preview FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > now() AND u.active`, [token]);
  const r = rows[0];
  if (!r) return null;
  const { preview, ...user } = r;
  // Preview mode: the general manager sees the app as another role, read only.
  if (preview && user.role === 'admin' && preview.role && preview.role !== 'admin') {
    return { ...user, token, realRole: 'admin', role: preview.role, scope: preview.scope || {}, previewing: { name: preview.name || '', role: preview.role } };
  }
  return { ...user, token, realRole: user.role };
}

export async function endSession(token) {
  if (token) await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
}

// Simple in-memory limit on failed logins: 10 per 15 minutes per address+username.
const fails = new Map();
export function loginBlocked(key) {
  const f = fails.get(key);
  return !!f && f.n >= 10 && Date.now() - f.t < 15 * 60e3;
}
export function loginFailed(key) {
  const f = fails.get(key);
  if (!f || Date.now() - f.t > 15 * 60e3) fails.set(key, { n: 1, t: Date.now() });
  else f.n++;
}
export function loginOk(key) { fails.delete(key); }
