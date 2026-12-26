// The numbers of the finance screens, from the lines that count. A period is what the reports themselves cover, so the total
// of a screen is the total of its reports. Money is added up in piasters.
import { pool } from '../db.js';
import { names, openNames, marks, mark, OPS } from './store.js';
import { book, both as twoWay, profit, grow, barterSub } from './more.js';
import { decide } from './decide.js';
import { dress, tell } from './words.js';
import { OpError } from '../ops.js';
import { key } from './read.js';

const P = (n) => Math.round(Number(n) * 100), L = (p) => p / 100, sum = (rs, f = (r) => r.p) => rs.reduce((n, r) => n + f(r), 0);
const group = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1, plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const docs = (rs) => new Set(rs.map((r) => r.type + '|' + r.no)).size;
const TELE = /تليسيلز/;
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

async function load(c = pool) {
  const N = await names(c), inv = new Map((await marks(c, 'inv')).map((m) => [m.data.k, m.data.as])), who = (id) => N.customer(id), what = (id) => N.item(id);
  const { rows: B } = await c.query("SELECT id, name, state, seq, reports, created_at, created_by, approved_at, approved_by, cancelled_at, cancelled_by FROM fin_batches ORDER BY created_at DESC, id");
  const parts = B.filter((b) => b.state === 'approved').flatMap((b) => b.reports.map((r, part) => ({ ...r, batch: b.id, part }))), at = new Map(parts.map((r) => [r.batch + '|' + r.part, r]));
  const dress = (r) => { const w = who(r.customer_id); const says = r.type && inv.get(r.type + '|' + r.no); return { ...r, swap: !!r.type && (says ? says === 'barter' : barterSub(w)), says: says || null, p: P(r.amount), who: w, main: w?.main, rep: w?.rep || '', rk: key(w?.rep || ''), span: at.get(r.batch_id + '|' + r.part) }; };
  const nameOf = (main) => N.mains.get(main)?.name || '';
  return { N, B, parts, dress, what, nameOf, c };
}
const SQL = {
  sales: "SELECT s.batch_id, s.part, s.type, s.no, s.date::text, s.customer_id, s.item_id, s.qty::float8, s.price::float8, s.pct::float8, s.amount::text, s.adj, s.live FROM fin_sales s JOIN fin_batches b ON b.id = s.batch_id WHERE b.state = 'approved' ORDER BY s.date, s.no, s.batch_id, s.part, s.line",
  pay: "SELECT s.batch_id, s.part, s.no, s.date::text, s.customer_id, s.memo, s.amount::text, s.live FROM fin_payments s JOIN fin_batches b ON b.id = s.batch_id WHERE b.state = 'approved' ORDER BY s.date, s.no, s.batch_id, s.part, s.line",
  bal: "SELECT s.batch_id, s.part, s.as_of::text, s.customer_id, s.amount::text FROM fin_balances s WHERE s.live ORDER BY s.batch_id, s.part, s.line",
};
const periodsOf = (parts) => [...group(parts.filter((r) => ['sales', 'pay'].includes(r.kind)), (r) => r.from + '|' + r.to)].map(([k, rs]) => ({ from: k.split('|')[0], to: k.split('|')[1], sales: rs.some((r) => r.kind === 'sales'), pay: rs.some((r) => r.kind === 'pay') })).sort((a, b) => (a.to < b.to ? 1 : a.to > b.to ? -1 : a.from < b.from ? 1 : -1));
const inSpan = (x) => (r) => r.span?.from === x.from && r.span?.to === x.to;

export async function state() {
  const D = await load(), last = (k) => D.parts.filter((r) => r.kind === k).map((r) => r.to || r.asOf).sort().at(-1) || null;
  const ds = D.parts.filter((r) => r.kind !== 'clist').flatMap((r) => [r.from || r.asOf, r.to || r.asOf]).filter(Boolean).sort();
  return { reports: D.parts.length, range: ds.length ? { from: ds[0], to: ds.at(-1) } : null, periods: periodsOf(D.parts), last: { sales: last('sales'), pay: last('pay'), bal: last('bal'), cost: last('cost'), vendor: last('vendor'), cust: last('cust'), cmp: last('cmp'), month: last('month'), prof: last('prof'), statement: last('statement') }, names: await openNames(D.c, D.N),
    files: D.B.map((b) => ({ id: b.id, name: b.name, state: b.state, at: b.created_at, approved: b.approved_at, by: b.approved_by, cancelled: b.cancelled_at, kinds: [...group(b.reports, (r) => r.kind)].map(([k, rs]) => ({ kind: k, n: rs.length, lines: rs.reduce((n, r) => n + r.lines, 0), total: k === 'statement' && rs.length > 1 && rs.every((r) => r.st === 'bs') ? L(P(rs.at(-1).total)) : L(rs.reduce((n, r) => n + P(r.total), 0)), st: rs.every((r) => r.st === rs[0].st) ? rs[0].st : undefined, from: rs.map((r) => r.from || r.asOf).sort()[0], to: rs.map((r) => r.to || r.asOf).sort().at(-1) })) })) };
}

// The balances at the end of a day: for every rep, the newest report that has him. A rep whose report is older says so.
function balancesAt(all, day, since = '0000') {
  const reps = new Map(), out = [];
  for (const r of all) if (r.as_of <= day && r.as_of >= since && (!reps.has(r.rk) || reps.get(r.rk) < r.as_of)) reps.set(r.rk, r.as_of);
  for (const r of all) if (reps.get(r.rk) === r.as_of) out.push(r);
  return { rows: out, reps };
}
const repName = (rs) => rs[0]?.rep || '';

export async function view(q) {
  const D = await load(), periods = periodsOf(D.parts), balDays = [...new Set(D.parts.filter((r) => r.kind === 'bal').map((r) => r.asOf))].sort();
  let x = periods.find((p) => p.from === q.from && p.to === q.to) || periods[0];
  if (!x) { const d = balDays.at(-1); if (!d) return { empty: true }; x = { from: d, to: d, sales: false, pay: false }; }
  const [S0, C0, B0] = [(await D.c.query(SQL.sales)).rows.map(D.dress), (await D.c.query(SQL.pay)).rows.map(D.dress), (await D.c.query(SQL.bal)).rows.map(D.dress)];
  const S = S0.filter(inSpan(x)), C = C0.filter(inSpan(x)), s = S.filter((r) => r.live), c = C.filter((r) => r.live), n = days(x.from, x.to);
  const before = periods.filter((p) => p.to < x.to && p.sales).sort((a, b) => (a.to < b.to ? 1 : -1))[0], was = before && { ...before, s: S0.filter((r) => r.live && inSpan(before)(r)), c: C0.filter((r) => r.live && inSpan(before)(r)), n: days(before.from, before.to) };

  // reps
  const R = new Map(), rep = (r) => { if (!R.has(r.rk)) R.set(r.rk, { id: r.rk, name: r.rep, tele: TELE.test(key(r.who?.grp || '')), s: [], c: [], b: [], bd: null }); const o = R.get(r.rk); if (TELE.test(key(r.who?.grp || ''))) o.tele = true; return o; };
  s.forEach((r) => rep(r).s.push(r)); c.forEach((r) => rep(r).c.push(r));
  const end = balancesAt(B0, x.to), open = balancesAt(B0, x.from, plus(x.from, -1)); end.rows.forEach((r) => { const o = rep(r); o.b.push(r); o.bd = r.as_of; });
  // a rep that had a report the last time and has none now: his number is missing, not zero
  const gone = (kind) => { if (!was || !(kind === 's' ? s : c).length) return []; const now = new Set((kind === 's' ? s : c).map((r) => r.rk)); return [...group(was[kind], (r) => r.rk)].filter(([k]) => !now.has(k)).map(([k, rs]) => ({ id: k, name: repName(rs) })); };
  const noSales = gone('s'), noPay = gone('c'), lost = new Set(noPay.map((r) => r.id));

  // customers
  const K = new Map(), cust = (r) => { if (!K.has(r.main)) K.set(r.main, { id: r.main, name: D.nameOf(r.main), rep: r.rep, tele: TELE.test(key(r.who?.grp || '')), sold: 0, paid: 0, bal: 0, has: false, day: null, prev: null, accounts: [], last: null }); return K.get(r.main); };
  s.forEach((r) => { cust(r).sold += r.p; }); c.forEach((r) => { cust(r).paid += r.p; });
  end.rows.forEach((r) => { const k = cust(r); k.bal += r.p; k.has = true; k.day = r.as_of; k.accounts.push({ name: r.who.sub || r.who.name, sub: !!r.who.sub, amount: L(r.p) }); });
  // the balance before this one, for the reps that had an older report
  const older = balancesAt(B0, plus(x.to, -1)), was_ = (k) => older.reps.has(key(k.rep)) && older.reps.get(key(k.rep)) < k.day, prevAll = new Map(); for (const r of older.rows) prevAll.set(r.main, { p: (prevAll.get(r.main)?.p || 0) + r.p, day: r.as_of });
  const lastPay = new Map(); for (const r of C0) if (r.live && r.date <= x.to && r.p > 0) { const l = lastPay.get(r.main); if (!l || l.date < r.date) lastPay.set(r.main, { date: r.date, p: r.p }); else if (l.date === r.date) l.p += r.p; }
  const customers = [...K.values()].map((k) => { const l = lastPay.get(k.id), pv = prevAll.get(k.id); return { ...k, sold: L(k.sold), paid: L(k.paid), bal: k.has ? L(k.bal) : null, prev: !k.has || k.day !== end.reps.get(key(k.rep)) || !was_(k) ? null : pv && pv.day < k.day ? L(pv.p) : 0, last: l ? { date: l.date, amount: L(l.p) } : null }; });

  // the test of the week: what he owed + what he bought - what he paid = what he owes. Only where both balances are there.
  const T = new Map(), t = (r) => { if (!T.has(r.main)) T.set(r.main, { id: r.main, name: D.nameOf(r.main), rep: r.rep, open: 0, sold: 0, paid: 0, close: 0 }); return T.get(r.main); };
  const both = new Set([...end.reps].filter(([k, d]) => d === x.to && open.reps.has(k) && open.reps.get(k) < x.to).map((e) => e[0])), can = x.sales && x.pay;
  if (can) { open.rows.forEach((r) => both.has(r.rk) && (t(r).open += r.p)); s.forEach((r) => both.has(r.rk) && (t(r).sold += r.p)); c.forEach((r) => both.has(r.rk) && (t(r).paid += r.p)); end.rows.forEach((r) => both.has(r.rk) && (t(r).close += r.p)); }
  const odd = [...T.values()].map((k) => ({ ...k, diff: k.open + k.sold - k.paid - k.close })).filter((k) => k.diff).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).map((k) => ({ ...k, open: L(k.open), sold: L(k.sold), paid: L(k.paid), close: L(k.close), diff: L(k.diff) }));

  // who is also a supplier, who pays in goods, and a debt older than the year
  const Kb = await book(D.c), pairs = await twoWay(Kb), his = new Map(pairs.list.map((t) => [t.id, t])), yr = Kb.latest(await Kb.rows('cust')), bought = new Map(); for (const r of yr) { const m = Kb.main(r.customer_id); bought.set(m, (bought.get(m) || 0) + r.data.v); }
  for (const k of customers) { const w = D.N.mains.get(k.id), t = his.get(k.id); k.kind = w?.swap ? 'mixed' : w?.kind || 'normal'; k.his = t ? t.his : null; k.net = t ? t.net : null; k.old = yr.length > 0 && k.bal > 0 && k.kind !== 'mixed' && P(k.bal) > (bought.get(k.id) || 0); }

  // items
  const goods = s.filter((r) => !r.adj), adj = s.filter((r) => r.adj), it = (r) => D.what(r.item_id) || { id: r.item_id, name: '', grp: '' }, top = (r) => it(r).grp.split(' › ')[0] || 'من غير قسم';
  const cats = [...group(goods, top)].map(([k, rs]) => ({ id: key(k), name: k, amount: L(sum(rs)), docs: docs(rs) })).sort((a, b) => b.amount - a.amount);
  const items = [...group(goods, (r) => it(r).id)].map(([id, rs]) => ({ id, name: it(rs[0]).name, grp: it(rs[0]).grp, cut: it(rs[0]).cut, qty: Math.round(sum(rs, (r) => (r.qty || 0) * 1000)) / 1000, amount: L(sum(rs)) })).sort((a, b) => b.amount - a.amount);
  const spread = [...group(goods.filter((r) => r.type === 'Invoice' && r.qty > 0 && r.p > 0 && r.price > 0), (r) => it(r).id + '|' + (R.get(r.rk)?.tele ? 't' : 'w'))].map(([k, rs]) => { const o = [...rs].sort((a, b) => a.price - b.price), lo = o[0], hi = o.at(-1), e = (r) => ({ price: r.price, customer: D.nameOf(r.main), rep: r.rep, no: r.no }); const mid = sum(o, (r) => r.price * r.qty) / sum(o, (r) => r.qty); return { id: it(lo).id, name: it(lo).name, tele: k.endsWith('|t'), cut: it(lo).cut, lo: e(lo), hi: e(hi), amount: L(sum(rs)), short: Math.round(sum(o.filter((r) => r.price < mid), (r) => (mid - r.price) * r.qty)), ratio: hi.price / lo.price }; }).filter((r) => r.ratio > 1.25 && !r.cut).sort((a, b) => b.amount - a.amount);
  const ADJ = { disc: 'خصم', pct: 'خصم نسبة', shipoffer: 'عروض الشحن', ship: 'مصروفات شحن', sample: 'عينات', bonus: 'بونص', other: 'سطور تانية من غير كمية' };
  const adjust = [...group(adj, (r) => r.adj)].map(([k, rs]) => ({ id: k, name: ADJ[k] || k, amount: L(sum(rs)), docs: docs(rs) })).sort((a, b) => a.amount - b.amount), cutSum = sum(adj.filter((r) => ['disc', 'pct'].includes(r.adj)));

  const pos = customers.filter((k) => k.bal > 0), neg = customers.filter((k) => k.bal < 0), S_ = sum(s), C_ = sum(c), G = sum(goods.filter((r) => r.type === 'Invoice'));
  const pair = [...R.values()].filter((r) => r.s.length && !lost.has(r.id) && (c.length || !x.pay)), ps = pair.reduce((m, r) => m + sum(r.s), 0) , pc = c.filter((r) => pair.some((p) => p.id === r.rk)).reduce((m, r) => m + r.p, 0);
  const swap = sum(s.filter((r) => r.swap)), wasSwap = was ? sum(was.s.filter((r) => r.swap)) : 0, open_ = s.filter((r) => !r.swap && !r.says && r.type === 'Invoice' && D.N.mains.get(r.main)?.kind === 'mixed');
  const change = (now, then, m) => (then > 0 && m ? (now / n) / (then / m) - 1 : null), byDay = [...group([...end.reps], (e) => e[1])].map(([d, es]) => ({ day: d, reps: es.map(([k]) => R.get(k)?.name || ''), total: L(sum(end.rows.filter((r) => r.as_of === d))) })).sort((a, b) => (a.day < b.day ? 1 : -1));
  const res = {
    period: { ...x, days: n }, periods, before: before ? { from: before.from, to: before.to } : null,
    sales: x.sales ? { total: L(S_), docs: docs(s), lines: s.length, goods: L(sum(goods)), invoices: L(G), returns: L(sum(s.filter((r) => r.type === 'Credit Memo'))), returnDocs: docs(s.filter((r) => r.type === 'Credit Memo')), discount: L(cutSum), discountPct: G ? -cutSum / G : null, reported: L(sum(S)), skipped: L(sum(S) - S_), barter: L(swap), unsure: { docs: docs(open_), total: L(sum(open_)) }, change: was && !noSales.length ? change(S_ - swap, sum(was.s) - wasSwap, was.n) : null, missing: noSales } : null,
    pay: x.pay ? { total: L(C_), count: c.length, reported: L(sum(C)), skipped: L(sum(C) - C_), change: was && !noPay.length ? change(C_, sum(was.c), was.n) : null, missing: noPay } : null,
    ratio: x.sales && x.pay && ps > 0 ? { value: pc / ps, reps: pair.length, partial: noPay.length > 0 } : null,
    debt: end.rows.length ? { owed: L(pos.reduce((m, k) => m + P(k.bal), 0)), credit: L(neg.reduce((m, k) => m + P(k.bal), 0)), net: L(sum(end.rows)), count: end.rows.length, days: byDay, whole: byDay[0].day } : null,
    reps: [...R.values()].map((r) => ({ id: r.id, name: r.name, tele: r.tele, sales: r.s.length ? L(sum(r.s)) : null, pay: r.c.length ? L(sum(r.c)) : null, noPay: lost.has(r.id), bal: r.b.length ? L(sum(r.b)) : null, day: r.bd })).sort((a, b) => (b.sales || 0) - (a.sales || 0)),
    customers: customers.sort((a, b) => (b.bal ?? -1e15) - (a.bal ?? -1e15)), check: can && both.size ? { reps: [...both].map((k) => R.get(k)?.name || ''), customers: T.size, odd } : null,
    cats, items, spread, adjust,
    both: { day: pairs.vendors?.day || null, covered: pairs.covered, total: pairs.vendors?.total ?? null, list: pairs.list, ask: (pairs.vendors?.list || []).filter((v) => v.to === undefined && v.like?.length).map(({ name, v, like }) => ({ name, v, like })), vendors: (pairs.vendors?.list || []).map(({ name, v, to }) => ({ name, v, to: to ?? null })) },
  };
  if (x.sales || x.pay) { const [pr, gr] = [await profit({}, Kb), await grow(Kb)], { all, ...d } = await decide(Kb, res, s, { both: pairs, profit: pr, weeks: gr.weeks }); res.decisions = await dress(Kb.c, d, x === periods[0]); Object.defineProperty(res, 'measures', { value: all, enumerable: false }); res.reps.forEach((r) => { const y = pr.reps?.list.find((a) => key(a.name) === r.id); if (y) r.net = y.net; }); }
  return res;
}
// The week again, after Claude was asked for the wording that is missing.
export const wording = async (user, q) => { await tell(user, await view(q)); return view(q); };
// What the owner did about a decision. The number of that day is kept with it, for the week after.
OPS.act = async ({ c, user }, { from, to, id, status }) => {
  if (!isDay(from) || !isDay(to) || typeof id !== 'string' || id.length > 200 || ![null, 'done', 'later', 'no'].includes(status)) throw new OpError(400, 'invalid_argument', 'طلب غير صالح.');
  const v = await view({ from, to }), x = v.period?.from === from && v.period?.to === to && v.measures?.get(id); if (!x) throw new OpError(409, 'changed', 'القرار ده مبقاش موجود. حدّث الصفحة.');
  const { title, text, rule, amount, value, unit, go } = x, old = v.decisions.list.find((d) => d.id === id); await mark(c, user, 'act', `${from}|${to}|${id}`, status && { from, to, id, rule, title: old?.title || title, text: old?.text || text, amount, value, unit, go, status });
  return { label: status ? `قرار الأسبوع «${title}»: ${{ done: 'اتنفذ', later: 'اتأجل', no: 'مش مناسب' }[status]}` : `قرار الأسبوع «${title}»: رجع من غير إجابة` };
};

// The invoices and payments behind a number.
export async function lines(q) {
  const D = await load(), x = { from: q.from, to: q.to }, all = q.all === '1' && q.by === 'customer', it = (r) => D.what(r.item_id) || { id: r.item_id, name: '', grp: '' };
  const test = { all: () => true, customer: (r) => r.main === q.id, rep: (r) => r.rk === q.id, item: (r) => r.item_id !== undefined && it(r).id === q.id, swap: (r) => r.swap === true, cat: (r) => r.item_id !== undefined && !r.adj && key(it(r).grp.split(' › ')[0] || 'من غير قسم') === q.id, adj: (r) => r.adj === q.id, returns: (r) => r.type === 'Credit Memo' }[q.by];
  if (!test) return { invoices: [], payments: [] };
  const span = all ? (r) => r.date <= x.to : q.dates === '1' ? (r) => r.date >= x.from && r.date <= x.to : inSpan(x), S = (await D.c.query(SQL.sales)).rows.map(D.dress).filter((r) => r.live && span(r)), hit = S.filter(test), k = (r) => r.type + '|' + r.no + '|' + (r.no ? '' : r.date + r.main), want = new Set(hit.map(k)), part = ['item', 'cat', 'adj'].includes(q.by);
  const C = ['all', 'customer', 'rep'].includes(q.by) && q.only !== 'sales' ? (await D.c.query(SQL.pay)).rows.map(D.dress).filter((r) => r.live && span(r) && test(r)) : [];
  const line = (r) => ({ item: it(r).name + (it(r).cut ? '…' : ''), qty: r.qty, price: r.price, pct: r.pct, amount: L(r.p), hit: !part || test(r) });
  const inv = q.only === 'pay' ? [] : [...group(S.filter((r) => want.has(k(r))), k).values()].map((rs) => ({ type: rs[0].type, no: rs[0].no, date: rs[0].date, customer: D.nameOf(rs[0].main), rep: rs[0].rep, k: k(rs[0]).split('|').slice(0, 2).join('|'), swap: rs[0].swap, says: rs[0].says, mixed: D.N.mains.get(rs[0].main)?.kind === 'mixed', total: L(sum(rs)), part: part ? L(sum(rs.filter(test))) : undefined, lines: rs.map(line) })).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.no < b.no ? 1 : -1));
  return { total: L(sum(hit)), paid: L(sum(C)), count: inv.length, invoices: inv.slice(0, 300), payments: C.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 500).map((r) => ({ no: r.no, date: r.date, customer: D.nameOf(r.main), rep: r.rep, memo: r.memo, amount: L(r.p) })) };
}
