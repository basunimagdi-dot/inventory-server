// The cost of a product over time. One product has one cost on a given day, and the finance screens and the warehouse use the same.
// It is not kept anywhere as a number: it follows from what was decided, in the order it was decided: the approved cost reports
// and price lists (what the owner accepted of them), and what he wrote by hand. So cancelling a file, or removing what he wrote,
// puts back what was there before by itself.
// An entry: { since, asOf, unit (piasters), src: report | list | hand, from, to, at, was }. It holds from «since» until the next one.
// «was» is the cost that was in force when it was decided.
const P = (n) => Math.round(Number(n) * 100);
const group = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };
export const cairo = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const least = (a, b) => (a < b ? a : b), daysIn = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1, before = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
export const ck = (id) => 'cost:' + id;

// What a new cost is beside what we have: the first one, the same, one of an older period (it only fills the history), or a change.
export function judge(E, x) {
  const cur = E.at(-1); if (!cur) return 'add';
  if (x.src === 'report' && cur.src === 'report' && cur.asOf > x.asOf) return 'old';
  // a list is written by hand, so any change in it is meant; an average moves a little from report to report
  return (x.src === 'list' ? Math.round(x.unit) === Math.round(cur.unit) : Math.abs(x.unit / cur.unit - 1) < 0.01) ? 'same' : 'ask';
}
// a period that nothing we have speaks of, before what we have
const past = (E, x) => (E.some((e) => e.since <= x.asOf && e.asOf >= x.since) || !E.some((e) => e.since > x.asOf) ? E : [...E, x].sort((a, b) => (a.since < b.since ? -1 : 1)));
export function apply(E, x, choice) {
  const cur = E.at(-1), j = x.src === 'hand' ? 'hand' : judge(E, x); if (j === 'add') return [x]; if (j === 'old' || (choice === 'old' && x.src === 'report')) return past(E, x); if (choice === 'old') return E;
  return [...E.filter((e) => e.since < x.since), { ...x, was: cur ? { unit: cur.unit, since: cur.since, src: cur.src, from: cur.from, to: cur.to } : null }];
}
// The average cost of the days from a to b. back: a cost is also good for the days before it, when nothing older is known;
// without it only inside its own year, so that a year is never counted with the cost of a later one.
export function over(E, a, b, back = true) {
  if (!E?.length) return null; let n = 0, s = 0, one = E[0], many = false;
  const add = (e, d) => { if (d <= 0) return; if (n && e !== one) many = true; if (!n) one = e; n += d; s += e.unit * d; };
  if (back && a < E[0].since) add(E[0], daysIn(a, least(b, before(E[0].since))));
  E.forEach((e, i) => { const x = e.since > a ? e.since : a, y = E[i + 1] ? least(b, before(E[i + 1].since)) : b; if (x <= y) add(e, daysIn(x, y)); });
  if (!n) return E[0].since.slice(0, 4) === b.slice(0, 4) ? E[0].unit : null; return many ? s / n : one.unit;
}
export const inForce = (E, day) => E?.findLast((e) => e.since <= day) || E?.[0] || null;

// The cost lines of the approved files (and of the drafts in ids), one sheet for a report: { src, since, asOf, from, to, items: id -> { unit, qty } }
export async function sheets(c, item, ids = []) {
  const Q = "SELECT b.id AS b, b.name, b.state, b.seq, b.approved_at AS at, b.choices, s.d_from::text AS from, s.d_to::text AS to, s.item_id AS item", W = "JOIN fin_batches b ON b.id = s.batch_id WHERE (b.state = 'approved' OR b.id = ANY($1))", O = 'ORDER BY b.seq NULLS LAST, b.created_at, b.id, s.part, s.line';
  const a = (await c.query(`${Q}, s.qty::float8 AS qty, s.cogs::text AS cogs FROM fin_costs s ${W} ${O}`, [ids])).rows, l = (await c.query(`${Q}, s.data FROM fin_rows s ${W} AND s.kind = 'clist' ${O}`, [ids])).rows, out = [];
  const head = (r, src) => ({ batch: r.b, name: r.name, state: r.state, seq: r.seq == null ? Infinity : Number(r.seq), at: r.at ? +new Date(r.at) : Infinity, choices: r.choices, src, from: r.from, to: r.to, since: src === 'list' ? r.to : r.from, asOf: least(r.to, cairo(r.at ? new Date(r.at) : undefined)), items: new Map() });
  for (const rs of group(a, (r) => [r.b, r.from, r.to].join('|')).values()) {
    const h = head(rs[0], 'report'), m = new Map(); for (const r of rs) { const id = item(r.item).id, o = m.get(id) || { qty: 0, c: 0, cost: false }; o.qty += r.qty || 0; if (r.cogs !== null) { o.c += P(r.cogs); o.cost ||= P(r.cogs) !== 0; } m.set(id, o); }
    for (const [id, o] of m) if (o.cost && o.qty > 0 && o.c > 0) h.items.set(id, { unit: o.c / o.qty, qty: o.qty }); if (h.asOf < h.since) h.asOf = h.since; out.push(h);
  }
  for (const rs of group(l, (r) => r.b).values()) { const h = head(rs[0], 'list'); for (const r of rs) if (r.item) h.items.set(item(r.item).id, { unit: P(r.data.v), qty: 0 }); if (h.items.size) out.push(h); }
  return out.sort((x, y) => x.seq - y.seq || x.at - y.at);
}
const entry = (h, o) => ({ since: h.since, asOf: h.asOf, unit: o.unit, src: h.src, from: h.from, to: h.to, at: h.at, batch: h.batch, name: h.name });
const hands = async (c, item) => (await c.query("SELECT data, at, by FROM fin_marks WHERE kind = 'cost' ORDER BY at, id")).rows.map((m) => ({ id: item(m.data.id).id, key: m.data.k, x: { since: m.data.since, asOf: m.data.since, unit: P(m.data.unit), src: 'hand', at: +new Date(m.at), note: m.data.note || '', key: m.data.k, by: m.by } }));
// id -> its entries, from what was approved and what he wrote
export async function costLines(c, item, ids = []) {
  const T = new Map(), S = await sheets(c, item, ids), H = await hands(c, item), put = (id, x, ch) => T.set(id, apply(T.get(id) || [], x, ch));
  const ev = [...S.filter((h) => h.state === 'approved' && !ids.includes(h.batch)).map((h) => ({ at: h.at, h })), ...H.map((m) => ({ at: m.x.at, m }))].sort((a, b) => a.at - b.at || (a.h?.seq ?? 1e12) - (b.h?.seq ?? 1e12));
  for (const { h, m } of ev) if (m) put(m.id, m.x); else for (const [id, o] of h.items) put(id, entry(h, o), h.choices[ck(id)]);
  return { T, drafts: S.filter((h) => ids.includes(h.batch)) };
}
// What the drafts would change: for every one { from, to, src, changed: [...], add, same, old }
export async function compare(c, item, ids) {
  const { T, drafts } = await costLines(c, item, ids), out = new Map(); if (!drafts.length) return out;
  const sold = new Map(); for (const h of await sheets(c, item)) if (h.src === 'report') for (const [id, o] of h.items) sold.set(id, o.qty);
  for (const h of drafts) {
    const o = out.get(h.batch) || { src: h.src, from: h.from, to: h.to, changed: [], add: 0, same: [], old: 0 }; out.set(h.batch, o);
    for (const [id, v] of h.items) {
      const E = T.get(id) || [], x = entry(h, v), j = judge(E, x), cur = E.at(-1), choice = h.choices[ck(id)] || null;
      if (j === 'add') o.add++; else if (j === 'old') o.old++; else if (j === 'same') o.same.push(id);
      else o.changed.push({ id, name: item(id).name, was: cur.unit / 100, now: v.unit / 100, rate: v.unit / cur.unit - 1, qty: v.qty || sold.get(id) || 0, src: cur.src, since: cur.since, from: cur.from, to: cur.to, choice });
      T.set(id, apply(E, x, choice || (j === 'same' ? 'old' : undefined)));
    }
    o.changed.sort((a, b) => Math.abs((b.now - b.was) * b.qty) - Math.abs((a.now - a.was) * a.qty) || Math.abs(b.rate) - Math.abs(a.rate));
  }
  return out;
}
