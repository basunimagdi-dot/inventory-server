// Golden Wave's figures, read from ALL the invoices and payments. The page itself only holds the latest
// ones, so balances, what is left of an invoice, the cash and the profit are worked out here.
import { pool } from './db.js';
import { num, r2, r3 } from './cost.js';

const COL = { sale: 'invoices', buy: 'purchases' }, KIND = { sale: 'cust', buy: 'supp' }, DIR = { sale: 'in', buy: 'out' };
const enD = (s) => String(s ?? '').replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0);
const norm = (s) => enD(s).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase().replace(/\s+/g, ' ').trim();
const cairoDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d));
const rows = async (sql, params = []) => (await pool.query(sql, params)).rows;
const full = (r) => ({ id: r.id, data: r.data });
const counts = (p) => p.status !== 'void' && p.chqStatus !== 'bounced';
const oldest = (a, b) => String(a.date).localeCompare(String(b.date)) || num(a.at) - num(b.at);

// What each invoice of one customer or supplier still owes. Money recorded with an invoice pays that
// invoice. Money collected on the account pays the opening balance first, then the oldest invoices.
//   docs: [{id, date, at, total}] not cancelled · pays: [{docId, amount}] that count
export function settle(opening, docs, pays) {
  const paid = new Map(docs.map((v) => [v.id, 0]));
  let pool = 0;
  for (const p of pays) {
    if (p.docId && paid.has(p.docId)) paid.set(p.docId, r2(paid.get(p.docId) + num(p.amount)));
    else pool = r2(pool + num(p.amount));
  }
  const bal = r2(num(opening) + docs.reduce((a, v) => a + num(v.total), 0) - pays.reduce((a, p) => a + num(p.amount), 0));
  pool = r2(pool - num(opening)); // a credit from before (a minus opening) pays invoices too
  for (const v of [...docs].sort(oldest)) {
    const over = r2(paid.get(v.id) - num(v.total));
    if (over > 0) { paid.set(v.id, num(v.total)); pool = r2(pool + over); }
  }
  for (const v of [...docs].sort(oldest)) {
    const rest = r2(num(v.total) - paid.get(v.id));
    if (pool <= 0) break;
    if (rest <= 0) continue;
    const x = Math.min(rest, pool);
    paid.set(v.id, r2(paid.get(v.id) + x)); pool = r2(pool - x);
  }
  return { bal, paid };
}

const LIGHT = `id, data->>'party' AS party, coalesce(data->>'partyName', data->>'cust') AS name, data->>'date' AS date, data->>'at' AS at, data->>'total' AS total, data->>'status' AS status, data->>'no' AS no, data->>'profit' AS profit, data->>'disc' AS disc`;
const PAY = `id, data->>'party' AS party, data->>'dir' AS dir, data->>'docId' AS "docId", data->>'amount' AS amount, data->>'status' AS status, data->>'chqStatus' AS "chqStatus"`;
const light = (t) => rows(`SELECT ${LIGHT} FROM docs WHERE collection = $1`, [COL[t]]);

function byParty(parties, docs, pays, t) {
  const ids = new Map(parties.map((p) => [p.id, p])), names = new Map(parties.map((p) => [p.name, p.id])), g = new Map(parties.map((p) => [p.id, { docs: [], pays: [] }]));
  for (const v of docs) {
    if (v.status === 'void') continue;
    const id = v.party ? (ids.has(v.party) ? v.party : null) : names.get(v.name); // older invoices carry the name only
    if (id) g.get(id).docs.push(v);
  }
  for (const p of pays) if (p.dir === DIR[t] && counts(p) && g.has(p.party)) g.get(p.party).pays.push(p);
  return g;
}
const partyRows = (t) => rows(`SELECT id, data->>'name' AS name, data->>'opening' AS opening FROM docs WHERE collection = 'parties' AND data->>'kind' = $1`, [KIND[t]]);

// Every balance, every invoice that isn't fully paid, the next invoice numbers and the month's sales.
async function sum({ month }) {
  const out = { bal: {}, open: { sale: {}, buy: {} }, next: {}, month: { sales: 0, profit: 0, n: 0 } };
  const pays = await rows(`SELECT ${PAY} FROM docs WHERE collection = 'payments'`);
  for (const t of ['sale', 'buy']) {
    const [ps, docs] = await Promise.all([partyRows(t), light(t)]);
    const open = new Map(ps.map((p) => [p.id, p.opening])), left = new Set(docs.filter((v) => v.status !== 'void'));
    for (const [id, x] of byParty(ps, docs, pays, t)) {
      const r = settle(open.get(id), x.docs, x.pays);
      out.bal[id] = r.bal;
      for (const v of x.docs) left.delete(v);
      for (const v of x.docs) if (r.paid.get(v.id) < num(v.total) - 0.004) out.open[t][v.id] = r.paid.get(v.id);
    }
    // an invoice whose customer isn't in the list any more: only its own payments count
    for (const v of left) {
      const own = r2(pays.filter((p) => p.docId === v.id && counts(p)).reduce((a, p) => a + num(p.amount), 0));
      if (own < num(v.total) - 0.004) out.open[t][v.id] = own;
    }
    out.next[t] = String(docs.reduce((a, v) => Math.max(a, parseInt(enD(v.no), 10) || 0), 0) + 1);
    if (t === 'sale' && /^\d{4}-\d{2}$/.test(String(month))) {
      for (const v of docs) if (v.status !== 'void' && String(v.date).startsWith(month)) { out.month.sales += num(v.total); out.month.profit += num(v.profit); out.month.n++; }
      out.month.sales = r2(out.month.sales); out.month.profit = r2(out.month.profit);
    }
  }
  return out;
}

// The invoices list: the latest ones, or those that match a number, a name, a note or an item.
async function docs({ t, q = '', limit = 100 }) {
  if (!COL[t]) return { docs: [], total: 0 };
  const n = Math.min(Math.max(1, Math.floor(num(limit)) || 100), 2000), k = norm(q);
  const all = await rows(`SELECT ${LIGHT}${k ? ", data->>'note' AS note, coalesce((SELECT string_agg(l->>'name', ' · ') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(data->'lines') = 'array' THEN data->'lines' ELSE '[]' END) l), '') AS items" : ''} FROM docs WHERE collection = $1`, [COL[t]]);
  const flat = k.replace(/ /g, ''), hit = !k ? all : all.filter((v) => norm(v.no) === k || norm(v.no).includes(k) || [v.name, v.note, v.items].some((x) => { const y = norm(x); return y.includes(k) || y.replace(/ /g, '').includes(flat); }));
  hit.sort((a, b) => (k ? Number(norm(b.no) === k) - Number(norm(a.no) === k) : 0) || -oldest(a, b));
  const ids = hit.slice(0, n).map((v) => v.id), got = new Map((await rows('SELECT id, data FROM docs WHERE collection = $1 AND id = ANY($2)', [COL[t], ids])).map((r) => [r.id, full(r)]));
  return { docs: ids.map((id) => got.get(id)).filter(Boolean), total: hit.length };
}

async function partyFull(t, p) {
  const ds = await rows(`SELECT id, data FROM docs WHERE collection = $1 AND (data->>'party' = $2 OR (coalesce(data->>'party', '') = '' AND coalesce(data->>'partyName', data->>'cust') = $3))`, [COL[t], p.id, p.data.name]);
  const ps = await rows(`SELECT id, data FROM docs WHERE collection = 'payments' AND data->>'party' = $1`, [p.id]);
  const live = ds.filter((r) => r.data.status !== 'void').map((r) => ({ id: r.id, date: r.data.date, at: r.data.at, total: r.data.total }));
  return { ds, ps, ...settle(p.data.opening, live, ps.map((r) => r.data).filter((x) => counts(x) && x.dir === DIR[t])) };
}
const oneParty = async (id) => (await rows(`SELECT id, data FROM docs WHERE collection = 'parties' AND id = $1`, [String(id || '')]))[0];

// A statement: every invoice and payment of one customer or supplier, however old.
async function party({ id }) {
  const p = await oneParty(id);
  if (!p) return { missing: true };
  const t = p.data.kind === 'supp' ? 'buy' : 'sale', r = await partyFull(t, p);
  return {
    party: full(p), bal: r.bal,
    docs: r.ds.filter((x) => x.data.status !== 'void').map(({ id, data: v }) => ({ id, no: v.no, date: v.date, at: v.at, total: v.total, paid: r.paid.get(id) ?? 0 })),
    pays: r.ps.filter((x) => x.data.dir === DIR[t]).map(full),
  };
}

// One invoice with its payments, and the balance of its customer or supplier now.
async function doc({ t, id }) {
  const v = COL[t] && (await rows('SELECT id, data FROM docs WHERE collection = $1 AND id = $2', [COL[t], String(id || '')]))[0];
  if (!v) return { missing: true };
  const mine = (await rows(`SELECT id, data FROM docs WHERE collection = 'payments' AND (data->>'docId' = $1 OR data->>'wasDoc' = $1)`, [v.id])).map(full);
  const p = v.data.party ? await oneParty(v.data.party) : (await rows(`SELECT id, data FROM docs WHERE collection = 'parties' AND data->>'kind' = $1 AND data->>'name' = $2`, [KIND[t], v.data.partyName || v.data.cust || '']))[0];
  const r = p ? await partyFull(t, p) : null, own = r2(mine.filter((x) => counts(x.data) && x.data.docId === v.id).reduce((a, x) => a + num(x.data.amount), 0));
  // what was given on the account itself, not on one invoice: a discount is called a discount on the printed invoice
  const onAcc = r ? r.ps.map((y) => y.data).filter((y) => counts(y) && y.dir === DIR[t] && !y.docId) : [], accDisc = r2(onAcc.filter((y) => y.method === 'disc').reduce((a, y) => a + num(y.amount), 0));
  const accOther = !!r && (num(p.data.opening) < 0 || onAcc.some((y) => y.method !== 'disc'));
  return { doc: full(v), pays: mine, own, accDisc, accOther, paid: v.data.status === 'void' ? 0 : r ? r.paid.get(v.id) ?? own : own, bal: r ? r.bal : null };
}

async function cheques() {
  const r = await rows(`SELECT id, data FROM docs WHERE collection = 'payments' AND data->>'method' = 'cheque' AND data->>'status' IS DISTINCT FROM 'void' ORDER BY data->>'due' DESC LIMIT 2000`);
  return { pays: r.map(full) };
}

// The day a payment's money moved. A cheque moves money on the day it was cashed, not when it was received.
export const cashDay = (x) => (x.method === 'cheque' ? x.chqDate || (x.chqAt ? cairoDay(num(x.chqAt)) : x.date) : x.date);
async function cash({ from, to }) {
  if (!isDay(from) || !isDay(to)) return { pays: [], pending: [] };
  const r = (await rows(`SELECT id, data FROM docs WHERE collection = 'payments' AND data->>'status' IS DISTINCT FROM 'void' AND data->>'method' <> 'disc'`)).map(full);
  const pays = r.filter(({ data: x }) => (x.method !== 'cheque' || x.chqStatus === 'collected')).map((x) => ({ ...x, on: cashDay(x.data) })).filter((x) => x.on >= from && x.on <= to);
  return { pays: pays.sort((a, b) => a.on.localeCompare(b.on) || num(a.data.at) - num(b.data.at)), pending: r.filter(({ data: x }) => x.method === 'cheque' && x.chqStatus === 'pending') };
}

// Sales of a period, with what else made or lost money in it besides the sales.
async function pnl({ from, to }) {
  if (!isDay(from) || !isDay(to)) return { docs: [] };
  const inv = await rows(`SELECT id, data FROM docs WHERE collection = 'invoices' AND data->>'status' IS DISTINCT FROM 'void' AND data->>'date' BETWEEN $1 AND $2`, [from, to]);
  const ds = await rows(`SELECT data FROM docs WHERE collection = 'payments' AND data->>'method' = 'disc' AND data->>'status' IS DISTINCT FROM 'void' AND data->>'date' BETWEEN $1 AND $2`, [from, to]);
  const items = new Map((await rows(`SELECT id, data->>'cost' AS cost, data->>'name' AS name, data->>'size' AS size FROM docs WHERE collection = 'items' AND data->>'org' = 'gw'`)).map((r) => [r.id, { cost: num(r.cost), name: [r.name, r.size].filter(Boolean).join(' ') }]));
  const mv = await rows(`SELECT data FROM docs WHERE collection = 'moves' AND data->>'kind' IN ('adj', 'out', 'in') AND data->>'date' BETWEEN $1 AND $2 AND coalesce(data->>'conv', '') <> 'true' AND data->>'itemId' = ANY($3)`, [from, to, [...items.keys()]]);
  const m = { count: { n: 0, v: 0 }, fix: { n: 0, v: 0, list: [] }, out: { n: 0, v: 0 }, free: { n: 0, v: 0 }, guess: 0 };
  for (const { data: x } of mv) {
    if (x.kind === 'in' && (x.docId || num(x.cost) > 0 || String(x.ref || '').startsWith('شراء '))) continue;
    const k = x.kind === 'in' ? 'free' : x.kind === 'out' ? 'out' : x.manual || x.ref === 'تعديل يدوي' ? 'fix' : 'count';
    if (x.costBefore == null && k !== 'free') m.guess++; // recorded before movements kept their cost: today's cost is used
    const v = (x.kind === 'out' ? -1 : 1) * num(x.qty) * (x.costBefore ?? items.get(x.itemId).cost);
    m[k].n++; m[k].v += v;
    if (k === 'fix') m.fix.list.push({ date: x.date, name: items.get(x.itemId).name || x.name, qty: num(x.qty), v: r2(v), note: x.note || '' }); // shown one by one: most are typing mistakes, not a loss
  }
  for (const k of ['count', 'fix', 'out', 'free']) m[k].v = r2(m[k].v);
  const disc = { got: 0, given: 0 };
  for (const { data: x } of ds) disc[x.dir === 'out' ? 'got' : 'given'] = r2(disc[x.dir === 'out' ? 'got' : 'given'] + num(x.amount));
  return { docs: inv.map(full), moves: m, disc };
}

export const GW = { sum, docs, party, doc, cheques, cash, pnl };
