// One transaction for one action. Records are read and changed in memory and written together at the end,
// so an action is saved whole or not at all. All actions wait for one lock, so two people can't
// calculate from the same old balance.
import crypto from 'node:crypto';
import { pool } from './db.js';

export const LOCK = 'SELECT pg_advisory_xact_lock(7301)';
export const newId = () => crypto.randomBytes(15).toString('base64url').replace(/[-_]/g, '').slice(0, 20).toLowerCase();
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// A time for a new record. Every call is later than all the records before it, also those saved by a
// phone whose clock is ahead, so an item's history always stays in the order it happened.
let clock = 0;
export function tick() { clock = Math.max(clock + 1, Date.now()); return clock; }
export async function primeClock() {
  const { rows } = await pool.query("SELECT max((data->>'at')::numeric) AS t FROM docs WHERE collection IN ('moves','invoices','purchases','payments') AND jsonb_typeof(data->'at') = 'number'");
  const t = Number(rows[0].t) || 0;
  if (t > clock && t < Date.now() + 400 * 864e5) clock = t;
}

export async function inTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '20s'");
    await client.query(LOCK);
    const out = await fn(new Tx(client));
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

export class Tx {
  constructor(client) { this.client = client; this.docs = new Map(); }
  tick() { return tick(); }
  #keep(c, id, data) {
    const k = c + '/' + id;
    if (!this.docs.has(k)) this.docs.set(k, { c, id, before: data, data: data && structuredClone(data) });
    return this.docs.get(k).data;
  }
  async get(c, id) {
    if (typeof id !== 'string' || !id) return null;
    const k = c + '/' + id;
    if (!this.docs.has(k)) {
      const { rows } = await this.client.query('SELECT data FROM docs WHERE collection = $1 AND id = $2', [c, id]);
      this.#keep(c, id, rows[0]?.data ?? null);
    }
    return this.docs.get(k).data;
  }
  // cond is SQL written here in the code (never by the user), with $2... for params. Returns [{id, data}] as they are now in this action.
  async find(c, cond = 'true', params = []) {
    const { rows } = await this.client.query(`SELECT id, data FROM docs WHERE collection = $1 AND (${cond}) ORDER BY created_at, id`, [c, ...params]);
    return rows.map((r) => ({ id: r.id, data: this.#keep(c, r.id, r.data) })).filter((r) => r.data);
  }
  put(c, id, data) {
    const k = c + '/' + id, r = this.docs.get(k);
    if (r) r.data = data; else this.docs.set(k, { c, id, before: null, data });
    return id;
  }
  add(c, data) { return this.put(c, newId(), data); }
  del(c, id) { const r = this.docs.get(c + '/' + id); if (r) r.data = null; }
  #dirty() { return [...this.docs.values()].filter((r) => !same(r.before, r.data)); }

  // Writes everything that changed. Returns the collections touched.
  async flush(username) {
    const d = this.#dirty(), up = d.filter((r) => r.data), gone = d.filter((r) => !r.data);
    if (up.length) {
      await this.client.query(
        `INSERT INTO docs (collection, id, data, updated_at, updated_by)
         SELECT c, i, j::jsonb, now(), $4 FROM unnest($1::text[], $2::text[], $3::text[]) AS t(c, i, j)
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [up.map((r) => r.c), up.map((r) => r.id), up.map((r) => JSON.stringify(r.data)), username]);
    }
    if (gone.length) {
      await this.client.query('DELETE FROM docs d USING unnest($1::text[], $2::text[]) AS t(c, i) WHERE d.collection = t.c AND d.id = t.i',
        [gone.map((r) => r.c), gone.map((r) => r.id)]);
    }
    return new Set(d.map((r) => r.c));
  }
  dirty() { return this.#dirty(); }
  changes() {
    return this.#dirty().map((r) => {
      const x = { c: r.c, id: r.id, n: nameOf(r.data || r.before) };
      if (!r.before) x.new = 1;
      else if (!r.data) x.was = r.before;
      else x.d = diff(r.before, r.data);
      return x;
    }).filter((x) => x.new || x.was || Object.keys(x.d).length);
  }
}

// ---------- the log: who changed what, from which value to which ----------
const QUIET = new Set(['updatedAt', 'at', 'lineAt', 'startAt', 'moveIds']);
function diff(a, b) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (QUIET.has(k) || same(a[k], b[k])) continue;
    if (isPlain(a[k] ?? {}) && isPlain(b[k] ?? {}) && (isPlain(a[k]) || isPlain(b[k]))) {
      const sub = {}, x = a[k] || {}, y = b[k] || {};
      for (const j of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[j], y[j])) sub[j] = [x[j] ?? null, y[j] ?? null];
      if (Object.keys(sub).length) out[k] = { sub };
    } else out[k] = [a[k] ?? null, b[k] ?? null];
  }
  return out;
}
export const nameOf = (d) => String(d?.name || (d?.no != null ? 'رقم ' + d.no : '') || d?.partyName || '').slice(0, 120) + (d?.size && d?.name ? ' ' + String(d.size).slice(0, 30) : '');
export function logRow(db, username, { c = '*', id = '*', op, label = '', changes = null, opId = null }) {
  return db.query('INSERT INTO audit (username, collection, doc_id, op, label, changes, op_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [username, c, id, op, String(label).slice(0, 400), changes?.length ? JSON.stringify(changes) : null, opId]);
}
