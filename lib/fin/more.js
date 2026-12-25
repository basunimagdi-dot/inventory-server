// Growth, profit, barter, and the company's own statements. The numbers come from reports of different periods, so every block
// says which period it is of, and two periods are never put into one division: they are compared by the average of a day.
// Money is added up in piasters. The cost is materials and packing only.
import { pool } from '../db.js';
import { names, marks, mark, idOf, OPS } from './store.js';
import { key } from './read.js';
import { OpError } from '../ops.js';

const P = (n) => Math.round(Number(n) * 100), L = (p) => Math.round(p) / 100, sum = (rs, f) => rs.reduce((n, r) => n + f(r), 0);
const group = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };
export const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
const top = (i) => (i?.grp || '').replace(/^(inventory|assembly)( › |$)/i, '').split(' › ')[0];
// what kind of goods it is: bought to be sold again (barter mostly), raw materials, made for others, or our own
const OUT = /^خارجي/, RAW = /^(خام|خامات)$/, FOR = /^تصنيع\s*للغير/, REST = /^(بضاع|توريدات|كراتين|مبيعات متنوع|متنوع|تحصيل|vat|$)/i;
export const sort = (i) => { const t = top(i).trim(); return OUT.test(t) ? 'out' : RAW.test(t) ? 'raw' : FOR.test(t) ? 'for' : REST.test(t) ? 'rest' : 'own'; };
export const barterSub = (w) => /مقايض/.test(key(w?.sub || ''));
export const LIMITS = { collect: 50, silent: 28, spread: 25, cost: 10, weak: 18, drop: 3, grow: 2, stop: 4, prepaid: 14, commission: 2 };
export const limits = async (c = pool) => ({ ...LIMITS, ...((await marks(c, 'limits'))[0]?.data.set || {}) });

export async function book(c = pool) {
  const N = await names(c), kept = new Map(), rows = (kind) => { if (!kept.has(kind)) kept.set(kind, read(kind)); return kept.get(kind); }, read = async (kind) => (await c.query("SELECT s.batch_id, s.sub, s.d_from::text AS from, s.d_to::text AS to, s.customer_id, s.item_id, s.data FROM fin_rows s WHERE s.live AND s.kind = $1 ORDER BY s.batch_id, s.part, s.line", [kind])).rows;
  const costs = (await c.query("SELECT d_from::text AS from, d_to::text AS to, item_id, qty::float8, amount::text, cogs::text FROM fin_costs WHERE live ORDER BY d_to, d_from")).rows;
  const heads = (await c.query("SELECT id, seq, reports FROM fin_batches WHERE state = 'approved' ORDER BY seq")).rows.flatMap((b) => b.reports.map((r, part) => ({ ...r, batch: b.id, seq: Number(b.seq), part })));
  return { c, N, rows, heads, costs, latest: (l) => { const t = l.map((r) => r.to).sort().at(-1); const x = l.filter((r) => r.to === t), f = x.map((r) => r.from).sort()[0]; return x.filter((r) => r.from === f); }, main: (id) => N.customer(id)?.main || id, item: (id) => N.item(id) || { id, name: '', grp: '' }, who: (id) => N.mains.get(id) || { id, name: '', rep: '', kind: 'normal' } };
}
// The average cost of a unit of every item, from the newest cost report (or the one before it).
export function costBook(K, back = 0) {
  const spans = [...group(K.costs, (r) => r.from + '|' + r.to).keys()].sort((a, b) => (a.split('|')[1] < b.split('|')[1] ? 1 : a.split('|')[1] > b.split('|')[1] ? -1 : a < b ? -1 : 1)), at = spans[back]; if (!at) return null;
  const [from, to] = at.split('|'), items = new Map();
  for (const r of K.costs) if (r.from === from && r.to === to) { const i = K.item(r.item_id), o = items.get(i.id) || { id: i.id, name: i.name, grp: i.grp, sort: sort(i), qty: 0, p: 0, c: 0, cost: false }; o.qty += r.qty || 0; o.p += P(r.amount); if (r.cogs !== null) { o.c += P(r.cogs); o.cost ||= P(r.cogs) !== 0; } items.set(i.id, o); }
  for (const o of items.values()) { o.unit = o.cost && o.qty > 0 && o.c > 0 ? o.c / o.qty : null; o.price = o.qty > 0 ? o.p / o.qty : null; }
  return { from, to, items, unit: (id) => items.get(K.item(id).id)?.unit ?? null };
}
const ADJ_IN = new Set(['disc', 'pct', 'sample', 'bonus']); // shipping is apart
// Lines { item_id, qty, p (piasters), adj, who } -> what they earned. A discount is spread over the items by their value; an item
// with no cost is left out of the gain and said to be missing.
export function earn(lines, C) {
  const goods = lines.filter((l) => !l.adj), G = sum(goods, (l) => l.p), cut = sum(lines.filter((l) => ADJ_IN.has(l.adj)), (l) => l.p), ship = sum(lines.filter((l) => l.adj && !ADJ_IN.has(l.adj)), (l) => l.p);
  let sold = 0, cost = 0, none = 0; for (const l of goods) { const u = l.qty ? C?.unit(l.item_id) : null; if (u == null) none += l.p; else { sold += l.p; cost += u * l.qty; } }
  const k = G > 0 ? 1 + cut / G : 1, net = sold * k, gain = net - cost;
  return { sales: L(G + cut + ship), goods: L(G), cut: L(cut), ship: L(ship), net: L(net), cost: L(cost), gain: cost ? L(gain) : null, rate: cost > 0 ? gain / cost : null, off: net > 0 && cost ? gain / net : null, none: L(none), cover: G > 0 ? Math.min(1, Math.max(0, sold / G)) : null };
}
const thin = (cover) => cover != null && cover < 0.5; // most of the sales have no cost: a gain made of the rest would mislead
const yearLines = (rs) => rs.map((r) => ({ item_id: r.item_id, qty: r.data.qty, p: r.data.v, adj: r.data.adj, customer_id: r.customer_id }));

// ---------- growth ----------
export async function grow(K) {
  K ||= await book(); const C = costBook(K), cmp = K.latest(await K.rows('cmp')), head = K.heads.filter((r) => r.kind === 'cmp' && r.to === cmp[0]?.to).at(-1), month = K.latest(await K.rows('month')), out = { cost: C && { from: C.from, to: C.to } };
  if (cmp.length) {
    const a = head.before, b = { from: head.from, to: head.to }, da = days(a.from, a.to), db = days(b.from, b.to), all = [...group(cmp, (r) => K.item(r.item_id).id)].map(([id, rs]) => ({ id, i: K.item(id), a: sum(rs, (r) => r.data.a), b: sum(rs, (r) => r.data.b), qa: sum(rs, (r) => r.data.qa), qb: sum(rs, (r) => r.data.qb) }));
    const rate = (x, y) => (x > 0 ? (y / db) / (x / da) - 1 : null), A = sum(all, (r) => r.a), B = sum(all, (r) => r.b), line = (r) => ({ id: r.id, name: r.i.name, grp: r.i.grp, a: L(r.a), b: L(r.b), rate: rate(r.a, r.b) });
    // what a pound of sales of the item leaves, from the cost report: the same for both years, so only the mix of the sales moves it
    const part = (id) => { const x = C?.items.get(id); return x?.unit != null && x.p > 0 ? 1 - x.c / x.p : null; };
    const gone = all.filter((r) => { const m = part(r.id), x = C?.items.get(r.id); return r.i && sort(r.i) === 'own' && m != null && (x.p - x.c) / x.c >= 0.33 && r.a > 1e7 && r.b / db < 0.6 * (r.a / da); }).map((r) => ({ ...line(r), qa: r.qa, qb: r.qb, lost: L((r.a / da * db - r.b) * part(r.id)) })).sort((x, y) => y.lost - x.lost);
    const bareGone = all.filter((r) => sort(r.i) === 'own' && part(r.id) == null && r.a > 1e7 && r.b / db < 0.6 * (r.a / da)).sort((x, y) => y.a - x.a).map(line);
    const mix = (test, k) => sum(all.filter((r) => test(r) && part(r.id) != null), (r) => r[k] * part(r.id)), bare = sum(all.filter((r) => part(r.id) == null), (r) => r.a + r.b);
    const ext = (r) => sort(r.i) === 'out', own = (r) => !ext(r);
    out.cmp = { a, b, days: [da, db], total: { a: L(A), b: L(B), rate: rate(A, B) }, items: all.length,
      cats: [...group(all, (r) => top(r.i) || 'متنوع')].map(([name, rs]) => ({ name, a: L(sum(rs, (r) => r.a)), b: L(sum(rs, (r) => r.b)), rate: rate(sum(rs, (r) => r.a), sum(rs, (r) => r.b)) })).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a)),
      up: all.filter((r) => r.b > r.a).sort((x, y) => (y.b - y.a) - (x.b - x.a)).slice(0, 40).map(line), down: all.filter((r) => r.b < r.a).sort((x, y) => (x.b - x.a) - (y.b - y.a)).slice(0, 40).map(line), gone, bareGone,
      mix: C ? { out: L(mix(ext, 'b') - mix(ext, 'a')), rest: L(mix(own, 'b') - mix(own, 'a')), gain: { a: L(mix(() => true, 'a')), b: L(mix(() => true, 'b')) }, cover: 1 - bare / (A + B) } : null };
    if (thin(out.cmp.mix?.cover)) { out.cmp.thin = out.cmp.mix.cover; out.cmp.mix = null; }
  }
  if (month.length) out.months = { from: month[0].from, to: month[0].to, list: [false, true].map((tele) => { const rs = month.map((r) => r.data).filter((r) => r.tele === tele); return { tele, reps: [...new Set(rs.map((r) => r.rep))], months: [...group(rs, (r) => r.y * 100 + r.m)].sort((x, y) => x[0] - y[0]).map(([k, l]) => ({ y: Math.floor(k / 100), m: k % 100, sales: L(sum(l.filter((r) => r.k === 'sales'), (r) => r.v)), pay: L(sum(l.filter((r) => r.k === 'pay'), (r) => r.v)) })) }; }).filter((x) => x.reps.length) };
  out.weeks = await weeks(K); return out;
}
// The weeks we have, by the average of a day; and who began to buy or stopped, once there are enough weeks to say so.
async function weeks(K) {
  const sp = [...group(K.heads.filter((r) => r.kind === 'sales'), (r) => r.from + '|' + r.to).keys()].sort((a, b) => (a.split('|')[1] < b.split('|')[1] ? -1 : 1)), parts = new Map(K.heads.map((r) => [r.batch + '|' + r.part, r.from + '|' + r.to]));
  const S = (await K.c.query("SELECT batch_id, part, type, no, date::text, customer_id, amount::text FROM fin_sales WHERE live")).rows, C = (await K.c.query("SELECT batch_id, part, amount::text FROM fin_payments WHERE live")).rows, inv = new Map((await marks(K.c, 'inv')).map((m) => [m.data.k, m.data.as]));
  const swap = (r) => inv.get(r.type + '|' + r.no) === 'barter' || (barterSub(K.N.customer(r.customer_id)) && inv.get(r.type + '|' + r.no) !== 'sale');
  const list = sp.map((k) => { const [from, to] = k.split('|'), n = days(from, to), s = S.filter((r) => parts.get(r.batch_id + '|' + r.part) === k), p = C.filter((r) => parts.get(r.batch_id + '|' + r.part) === k), b = sum(s.filter(swap), (r) => P(r.amount)); return { from, to, days: n, sales: L(sum(s, (r) => P(r.amount)) - b), barter: L(b), pay: p.length ? L(sum(p, (r) => P(r.amount))) : null, buyers: new Set(s.map((r) => K.main(r.customer_id))).size }; });
  const out = { list, need: 5, avg: null, fresh: null, stopped: null };
  if (list.length >= 5) { const l = list.slice(-5, -1), now = list.at(-1); out.avg = { value: L(sum(l, (w) => P(w.sales)) / sum(l, (w) => w.days)), now: L(P(now.sales) / now.days) }; }
  const who = [...group(S.filter((r) => r.type === 'Invoice'), (r) => K.main(r.customer_id))].map(([id, rs]) => ({ id, name: K.who(id).name, rep: K.who(id).rep, weeks: new Set(rs.map((r) => parts.get(r.batch_id + '|' + r.part))), first: rs.map((r) => r.date).sort()[0], last: rs.map((r) => r.date).sort().at(-1), total: L(sum(rs, (r) => P(r.amount))) })), brief = ({ weeks: w, ...x }) => ({ ...x, weeks: w.size });
  if (list.length >= 5) { const cust = K.latest(await K.rows('cust')), known = new Set(cust.map((r) => K.main(r.customer_id))), l4 = new Set(sp.slice(-4)); out.fresh = who.filter((w) => [...w.weeks].every((x) => l4.has(x)) && !(known.has(w.id) && cust[0].to < w.first)).sort((a, b) => b.total - a.total).slice(0, 40).map(brief); }
  if (list.length >= 8) { const l8 = sp.slice(-8), l4 = l8.slice(-4); out.stopped = who.filter((w) => l8.filter((x) => w.weeks.has(x)).length >= 3 && !l4.some((x) => w.weeks.has(x))).sort((a, b) => b.total - a.total).slice(0, 40).map(brief); }
  return out;
}

// ---------- suppliers, and who is a customer and a supplier ----------
export async function suppliers(K) {
  const rows = K.latest(await K.rows('vendor')); if (!rows.length) return null;
  const ask = new Map((await marks(K.c, 'vendor')).map((m) => [m.data.k, m.data.to])), bag = (s) => [...key(s)].sort().join(''), day = rows[0].to;
  const mains = [...K.N.mains.values()], list = [...group(rows, (r) => key(r.data.name))].map(([k, rs]) => ({ k, name: rs[0].data.name, v: sum(rs, (r) => r.data.v), to: ask.get(k) }));
  // a customer whose name is inside the supplier's name, or the other way: only offered, the owner says
  let people = null; const words = (s) => String(s).split(/[\s\-–_()]+/).map(key).filter((x) => x && !/^(شركه|الشركه|مورد|موردين|توريدات)$/.test(x)), rare = (w) => w.some((x) => x.length > 2 && !/^(محمد|احمد|محمود|ابو|عبد|علي|حسن)$/.test(x));
  const near = (A, B) => { return A.length && B.length && (A.join('') === B.join('') ? 2 : rare(A) && rare(B) && (A.every((x) => B.includes(x)) || B.every((x) => A.includes(x))) ? 1 : 0); };
  for (const x of list) { if (x.to && !K.N.mains.has(x.to)) x.to = undefined; if (x.to === undefined) { people ||= mains.filter((m) => key(m.name) !== key(m.rep)).map((m) => ({ m, w: words(m.name), b: bag(m.name) })); const xw = words(x.name), xb = bag(x.name), l = people.map(({ m, w, b }) => ({ id: m.id, name: m.name, rep: m.rep, n: near(xw, w) || (xb === b ? 2 : 0) })).filter((m) => m.n), best = l.filter((m) => m.n === 2); x.like = (best.length ? best : l).slice(0, 4).map(({ n, ...m }) => m); } }
  return { day, total: L(sum(list, (x) => x.v)), list: list.map((x) => ({ ...x, v: L(x.v) })) };
}
export async function balancesNow(K, day = '9999-12-31') { // of every customer, the newest balance we have of his rep
  const rows = (await K.c.query("SELECT customer_id, as_of::text AS day, amount::text FROM fin_balances WHERE live AND as_of <= $1", [day])).rows.map((r) => ({ ...r, w: K.N.customer(r.customer_id) })), last = new Map(); for (const r of rows) { const k = key(r.w?.rep || ''); if (!last.has(k) || last.get(k) < r.day) last.set(k, r.day); }
  const out = new Map(); for (const r of rows) if (last.get(key(r.w?.rep || '')) === r.day) { const m = K.main(r.customer_id), o = out.get(m) || { p: 0, day: r.day }; o.p += P(r.amount); out.set(m, o); } return out;
}
// For someone who is both: what he owes us, what we owe him, and the difference. Shown only; nothing is settled.
export async function both(K, day) {
  const V = await suppliers(K); if (!V) return { vendors: null, list: [], covered: 0 };
  const B = await balancesNow(K, day), ids = [...group(V.list.filter((x) => x.to), (x) => x.to)].map(([id, vs]) => { const owes = B.get(id)?.p || 0, his = sum(vs, (x) => P(x.v)); return { id, name: K.who(id).name, rep: K.who(id).rep, kind: K.who(id).kind, vendors: vs.map((x) => x.name), owes: L(owes), his: L(his), net: L(his - owes), covered: L(Math.max(0, Math.min(owes, his))), day: B.get(id)?.day || null }; });
  return { vendors: V, list: ids.sort((a, b) => b.net - a.net), covered: L(sum(ids, (x) => P(x.covered))) };
}

// ---------- profit ----------
export async function profit(q = {}, K) {
  K ||= await book(); const C = costBook(K), Co = costBook(K, 1), T = await limits(K.c), out = { cost: C && { from: C.from, to: C.to }, limits: T };
  // items: the cost report itself, before the invoice discounts
  if (C) {
    const list = [...C.items.values()].filter((o) => (o.p > 0 || o.c > 0) && o.sort !== 'rest'), old = (id) => Co?.items.get(id)?.unit ?? null;
    out.items = list.map((o) => ({ id: o.id, name: o.name, grp: o.grp.replace(/^(Inventory|Assembly) › /i, ''), sort: o.sort, qty: o.qty, sales: L(o.p), price: o.price == null ? null : L(o.price), unit: o.unit == null ? null : L(o.unit), gain: o.unit == null ? null : L(o.p - o.c), rate: o.unit == null ? null : (o.p - o.c) / o.c, off: o.unit == null || o.p <= 0 ? null : (o.p - o.c) / o.p, was: o.unit != null && old(o.id) ? L(old(o.id)) : null })).sort((a, b) => (b.gain ?? -1e15) - (a.gain ?? -1e15));
    const m = sum([...C.items.values()], (o) => o.p), cost = sum([...C.items.values()], (o) => o.c), ow = list.filter((o) => o.sort === 'own' && o.unit != null); out.all = { sales: L(m), cost: L(cost), gain: L(m - cost), rate: cost ? (m - cost) / cost : null, own: { sales: L(sum(ow, (o) => o.p)), cost: L(sum(ow, (o) => o.c)) }, none: L(sum(list.filter((o) => o.unit == null), (o) => o.p)) };
  }
  // customers: the whole year from its file, or one week from its invoices
  const year = K.latest(await K.rows('cust')), week = q.from && q.to ? await weekLines(K, q) : [], src = q.src === 'week' || !year.length ? 'week' : 'year', lines = src === 'year' ? yearLines(year) : week;
  out.src = src; out.year = year.length ? { from: year[0].from, to: year[0].to } : null;
  if (C && lines.length) {
    const kind = (id) => K.who(id).kind;
    out.customers = [...group(lines, (l) => K.main(l.customer_id))].map(([id, ls]) => ({ id, name: K.who(id).name, rep: K.who(id).rep, kind: kind(id), ...earn(ls, C) })).sort((a, b) => (b.gain ?? -1e15) - (a.gain ?? -1e15) || b.sales - a.sales);
    // the total is the customers under it added up: the discount of each is spread over his own goods, not over everybody's
    const all = earn(lines, C), known = out.customers.filter((k) => k.gain != null), gain = sum(known, (k) => P(k.gain)), cost = sum(known, (k) => P(k.cost)), net = sum(known, (k) => P(k.net));
    out.total = { ...all, net: L(net), cost: L(cost), gain: known.length ? L(gain) : null, rate: cost > 0 ? gain / cost : null, off: net > 0 ? gain / net : null, thin: thin(all.cover) };
  }
  // reps
  const prof = await K.rows('prof'), pt = prof.map((r) => r.to).sort().at(-1), month = await K.rows('month');
  if (prof.length) {
    const rs = prof.filter((r) => r.to === pt).map((r) => { const d = r.data, pay = month.filter((m) => m.from === r.from && m.to === r.to && m.data.k === 'pay' && near2(m.data.rep, d.rep)); return { name: d.rep, from: r.from, to: r.to, sales: L(d.sales), gain: L(d.gross), rate: d.cogs ? d.gross / d.cogs : null, exp: L(d.exp), net: L(d.net), comm: L(d.comm), pay: pay.length ? L(sum(pay, (m) => m.data.v)) : null }; });
    for (const r of rs) r.share = r.pay > 0 && r.comm ? r.comm / r.pay : null;
    for (const r of rs) { const o = rs.filter((x) => x !== r && x.share != null), avg = sum(o, (x) => x.pay) ? sum(o, (x) => x.comm) / sum(o, (x) => x.pay) : null; r.odd = r.share != null && avg != null && r.share > avg * T.commission; }
    const w = rs.filter((x) => x.share != null); out.reps = { from: rs[0].from, to: rs[0].to, list: rs.sort((a, b) => b.net - a.net), share: sum(w, (x) => x.pay) ? sum(w, (x) => x.comm) / sum(w, (x) => x.pay) : null };
  }
  out.barter = await barter(K, C, year); out.company = await company(K); return out;
}
const near2 = (a, b) => { const A = key(a), B = key(b), w = (s) => String(s).split(/\s+/).map(key).filter(Boolean); if (A === B) return true; const [x, y] = [w(a), w(b)]; return x.length > 0 && y.length > 0 && (x.length === 1 || y.length === 1) && x[0] === y[0]; };
async function weekLines(K, { from, to }) {
  const parts = new Set(K.heads.filter((r) => r.kind === 'sales' && r.from === from && r.to === to).map((r) => r.batch + '|' + r.part));
  return (await K.c.query("SELECT batch_id, part, type, no, customer_id, item_id, qty::float8, amount::text, adj FROM fin_sales WHERE live")).rows.filter((r) => parts.has(r.batch_id + '|' + r.part)).map((r) => ({ ...r, p: P(r.amount) }));
}
// Goods for goods. Which invoice was barter is not written in the reports, so for the whole company it is an estimate, and says so.
async function barter(K, C, year) {
  const ids = new Set([...K.N.mains.values()].filter((x) => x.kind === 'mixed' || x.swap).map((x) => x.id)), out = { customers: [...ids].map((id) => ({ id, name: K.who(id).name, rep: K.who(id).rep })) };
  if (!C || !year.length || !ids.size) return out;
  const L_ = yearLines(year), mine = L_.filter((l) => ids.has(K.main(l.customer_id))), so = (l) => sort(K.item(l.item_id)), gave = mine.filter((l) => !l.adj && so(l) !== 'out'), cut = mine.filter((l) => l.adj && ADJ_IN.has(l.adj)), all = sum(mine.filter((l) => !l.adj), (l) => l.p);
  const cost = (ls) => { let p = 0, c = 0, none = 0; for (const l of ls) { const u = l.qty ? C.unit(l.item_id) : null; if (u == null) none += l.p; else { p += l.p; c += u * l.qty; } } return { p, c, none }; }, k = all > 0 ? 1 + sum(cut, (l) => l.p) / all : 1;
  const g = cost(gave), e = cost(L_.filter((l) => !l.adj && so(l) === 'out')), give = g.p * k, gain = give - g.c, loss = e.p - e.c, B = await both(K), sold = g.p + g.none + e.p + e.none, known = sold > 0 ? (g.p + e.p) / sold : null, net = sum(B.list.filter((x) => ids.has(x.id) && x.net > 0), (x) => P(x.net)), sales = sum(mine, (l) => l.p);
  const ext = [...C.items.values()].filter((o) => o.sort === 'out' && o.unit != null), back = sum(ext, (o) => o.c) ? sum(ext, (o) => o.p) / sum(ext, (o) => o.c) : null;
  for (const c of out.customers) { const ls = mine.filter((l) => K.main(l.customer_id) === c.id), t = B.list.find((x) => x.id === c.id); Object.assign(c, { sales: L(sum(ls, (l) => l.p)), owes: t?.owes ?? null, his: t?.his ?? null, net: t?.net ?? null }); }
  out.customers.sort((a, b) => b.sales - a.sales);
  if (thin(known)) return { ...out, thin: true, cover: known };
  return { ...out, from: year[0].from, to: year[0].to, sales: L(sales), gave: { sales: L(give), cost: L(g.c), gain: L(gain), rate: g.c ? gain / g.c : null, none: L(g.none) }, ext: { sales: L(e.p), cost: L(e.c), loss: L(-loss), none: L(e.none) }, now: L(gain + loss), owed: B.vendors ? L(net) : null, later: B.vendors && give > 0 ? L(gain + loss + net * gain / give) : null, back, least: back ? 1 / back - 1 : null, unknown: B.vendors ? L(e.c - sales - net) : null, vendorsDay: B.vendors?.day || null };
}

// ---------- the company ----------
const VAR = /(شحن|نقل|جاز|عمول)/;
async function company(K) {
  const rows = await K.rows('statement'); if (!rows.length) return null;
  const by = (st, to, from) => rows.filter((r) => r.sub === st && r.to === to && (!from || r.from === from)), pn = [...group(rows.filter((r) => r.sub === 'pnl'), (r) => r.from + '|' + r.to).keys()].sort((a, b) => (a.split('|')[1] < b.split('|')[1] ? -1 : 1)), said = (st, to, from) => K.heads.filter((r) => r.kind === 'statement' && r.st === st && (r.to || r.asOf) === to && (!from || r.from === from)).at(-1)?.said || null;
  const told = (await marks(K.c, 'acct'))[0]?.data.map || null, nameK = (r) => key([...r.data.path.slice(0), r.data.name].join(':')), types = new Map(), find = (l, re) => l.filter((r) => re.test([...r.data.path, r.data.name].join(' › '))), S = (l) => sum(l, (r) => r.data.v);
  const list = pn.map((k) => {
    const [from, to] = k.split('|'), n = days(from, to), p = by('pnl', to, from), s = said('pnl', to, from), b = by('bs', to), bs = said('bs', to), cf = by('cf', to, from), cs = said('cf', to, from), exp = p.filter((r) => r.data.s === 'exp'); let vr = 0;
    for (const r of exp) { const kk = nameK(r), def = VAR.test(key([...r.data.path.slice(-1), r.data.name].join(' '))) ? 'var' : 'fix', t = told?.[kk] || def; if (!types.has(kk)) types.set(kk, { k: kk, name: r.data.name, path: r.data.path.slice(1).filter((x) => !/^(Expense|Ordinary)/.test(x)).join(' › '), type: t, sure: !!told?.[kk], v: 0 }); types.get(kk).v += r.data.v; if (t === 'var') vr += r.data.v; }
    const months = from.endsWith('-01') && new Date(Date.parse(to) + 864e5).getUTCDate() === 1 ? (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7)) + 1 : n / 30.4375, sales = s.income, m = sales ? s.gross / sales - vr / sales : 0, fix = s.exp - vr, stock = S(find(b, /مخزون|مخزن|مخازن|Inventory/i).filter((r) => r.data.path.includes('Current Assets'))), bank = bs?.['Checking/Savings'] ?? null;
    const move = b.filter((r) => r.data.path.includes('Checking/Savings') && /تحويلات/.test(r.data.name)), part = move.map((r) => ({ name: r.data.name, v: L(r.data.v) })), acc = (re) => S(b.filter((r) => r.data.path.includes('Liabilities') && re.test(r.data.path.join(' ') + ' ' + r.data.name)));
    return { from, to, days: n, whole: n >= 365, sales: L(sales), cost: L(s.cogs), gain: L(s.gross), rate: s.cogs > 0 ? s.gross / s.cogs : null, exp: L(s.exp), expRate: sales ? s.exp / sales : null, net: L(s.net), var: L(vr), fix: L(fix), even: m > 0 ? L(fix / months / m) : null, months,
      bs: bs && { assets: L(bs.assets), equity: L(bs.Equity || 0), bank: L(bank), partner: part, free: L(bank - S(move)), owed: L(bs['Accounts Receivable'] || 0), stock: L(stock), payable: L(bs['Accounts Payable'] || 0), current: bs['Current Liabilities'] ? bs['Current Assets'] / bs['Current Liabilities'] : null, dso: sales ? (bs['Accounts Receivable'] || 0) / sales * n : null, dio: s.cogs ? stock / s.cogs * n : null },
      cf: cs && { op: L(cs.operating || 0), inv: L(cs.investing || 0), fin: L(cs.financing || 0), change: L(cs.change || 0), net: L(cs.net || 0), from: (() => { // where the money came from and where it went: each big account by its name, the small ones together
        const o = cf.filter((r) => r.data.path[0] === 'OPERATING' && r.data.name !== 'Net Income'), name = (r) => { const t = [...r.data.path.slice(1), r.data.name].join(' › '); return /^العملاء/.test(t) ? 'العملاء' : /مخزون|مخزن|مخازن|Inventory/i.test(t) ? 'المخزون' : /مورد/.test(t) ? 'الموردين' : r.data.path[1] || r.data.name; };
        const g = [...group(o, name)].map(([n, rs]) => ({ name: n, v: S(rs) })).sort((x, y) => Math.abs(y.v) - Math.abs(x.v)), big = g.filter((x, i) => i < 5 && Math.abs(x.v) >= 1e7), rest = sum(g.filter((x) => !big.includes(x)), (x) => x.v);
        return [{ name: 'صافي الربح', v: cs.net || 0 }, ...big, { name: 'حسابات تشغيل صغيرة', v: rest }, { name: 'شراء أصول واستثمار', v: cs.investing || 0 }, { name: 'الشركاء والتمويل', v: cs.financing || 0 }].filter((x) => x.v).map((x) => ({ name: x.name, v: L(x.v) })); })() }, exps: exp.map((r) => ({ k: nameK(r), name: r.data.name, path: r.data.path, v: r.data.v })) };
  });
  // what was in the last whole year and is not in this part of a year: the profit may come down when it is written
  const now = list.at(-1), before = list.filter((x) => x.whole && x.to < now.to).at(-1); let lack = [];
  if (now && !now.whole && before) { const have = new Set(now.exps.map((x) => x.k)); lack = before.exps.filter((x) => !have.has(x.k) && /(اهلاك|زكا|عاملين|ارباح|ضريب|مخصص|تامين)/.test(key(x.name))).map((x) => ({ name: x.name, v: L(x.v) })); const cu = rows.filter((r) => r.sub === 'pnl' && r.to === before.to && r.data.s === 'oexp').filter((r) => !rows.some((z) => z.sub === 'pnl' && z.to === now.to && nameK(z) === nameK(r))); lack.push(...cu.map((r) => ({ name: r.data.name, v: L(r.data.v) }))); }
  lack = lack.filter((x) => x.v >= 10000).sort((a, b) => b.v - a.v);
  const fast = now && before ? [...group(now.exps, (x) => x.k)].map(([k, l]) => { const o = before.exps.filter((x) => x.k === k); return { k, name: l[0].name, v: sum(l, (x) => x.v), was: sum(o, (x) => x.v) }; }).filter((x) => x.was > 0).map((x) => ({ name: x.name, v: L(x.v), was: L(x.was), rate: (x.v / now.days) / (x.was / before.days) - 1, extra: L(x.v - x.was / before.days * now.days) })) : [];
  return { list: list.map(({ exps, ...x }) => x), lack, fast, salesRate: now && before ? (now.sales / now.days) / (before.sales / before.days) - 1 : null, prev: before ? { from: before.from, to: before.to } : null, types: [...types.values()].map((t) => ({ ...t, v: L(t.v) })).sort((a, b) => b.v - a.v), sure: [...types.values()].every((t) => t.sure), fresh: told ? [...types.values()].filter((t) => !t.sure).length : 0 };
}
