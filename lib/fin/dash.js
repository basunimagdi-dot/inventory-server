// The dashboard: any period, from the reports we have. A number may be in more than one report (the statements, the invoices, the
// yearly files); the one that covers most of the period is taken, and every number goes out with the days it covers and where it
// came from. Two numbers of different days are never put into one division; two periods of different length are compared by the
// average of a day, and it says so. Money is added up in piasters.
import { book, costBook, earn, days, sort, typeOf, monthsOf, balancesNow } from './more.js';
import { marks } from './store.js';
import { statements, sheet, flow } from './stmt.js';
import { key } from './read.js';

const P = (n) => Math.round(Number(n) * 100), L = (p) => Math.round(p) / 100, sum = (rs, f) => rs.reduce((n, r) => n + f(r), 0), plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const group = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }), last = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), least = (a, b) => (a < b ? a : b), most = (a, b) => (a > b ? a : b);
const top = (i) => (i?.grp || '').replace(/^(inventory|assembly)( › |$)/i, '').split(' › ')[0] || 'متنوع';

// the columns of a chart: years, months, weeks or days
export function buckets(from, to, unit) {
  const n = days(from, to), u = unit || (n > 800 ? 'y' : n > 35 ? 'm' : 'd'), out = [];
  for (let a = from; a <= to;) { const [y, m] = a.split('-').map(Number), b = least(to, u === 'y' ? y + '-12-31' : u === 'm' ? last(y, m) : u === 'w' ? plus(a, 6) : a); out.push({ from: a, to: b }); a = plus(b, 1); }
  return { unit: u, list: out };
}

export async function dash(q) {
  const K = await book(), Z = await statements(K), from = q.from;
  const heads = (k) => K.heads.filter((r) => r.kind === k), dates = K.heads.flatMap((r) => [r.from || r.asOf, r.to || r.asOf]).filter(Boolean).sort(); if (!dates.length) return { empty: true };
  const end = least(q.to, most(today(), dates.at(-1))), period = { from, to: q.to, days: days(from, q.to), end };
  period.first = dates[0]; period.last = dates.at(-1); if (from > end) return { period, future: true };

  // ---------- where numbers come from ----------
  const union = (k) => { const l = []; for (const r of heads(k).filter((r) => r.from).sort((a, b) => (a.from < b.from ? -1 : 1))) { const x = l.at(-1); if (x && r.from <= plus(x.to, 1)) x.to = most(x.to, r.to); else l.push({ from: r.from, to: r.to }); } return l; };
  const U = { sales: union('sales'), pay: union('pay') }, cut = (l, a, b) => l.map((x) => ({ from: most(x.from, a), to: least(x.to, b) })).filter((x) => x.from <= x.to), span = (l) => (l.length ? { from: l[0].from, to: l.at(-1).to, days: sum(l, (x) => days(x.from, x.to)) } : null);
  // two weekly reports share a day; a week is what its report says, as on the screen of the week
  const heads2 = new Map(K.heads.map((r) => [r.batch + '|' + r.part, r])), weekOf = (r) => { const h = heads2.get(r.batch_id + '|' + r.part); return h.from + '|' + h.to; }, weeks = new Set([...heads('sales'), ...heads('pay')].filter((r) => days(r.from, r.to) <= 16).map((r) => r.from + '|' + r.to));
  const S = (await K.c.query('SELECT batch_id, part, type, no, date::text, customer_id, item_id, qty::float8, amount::text, adj FROM fin_sales WHERE live ORDER BY date')).rows.map((r) => ({ ...r, p: P(r.amount), week: weekOf(r) })), C = (await K.c.query('SELECT batch_id, part, date::text, customer_id, amount::text FROM fin_payments WHERE live ORDER BY date')).rows.map((r) => ({ ...r, p: P(r.amount), week: weekOf(r) })), within = (l, a, b) => { const k = a + '|' + b; return l.filter(weeks.has(k) ? (r) => r.week === k : (r) => r.date >= a && r.date <= b); };
  const cust = K.latest(await K.rows('cust')), month = (await K.rows('month')).map((r) => ({ ...r.data, from: `${r.data.y}-${String(r.data.m).padStart(2, '0')}-01`, to: last(r.data.y, r.data.m) })), cmpRows = K.latest(await K.rows('cmp')), cmpHead = heads('cmp').filter((r) => r.to === cmpRows[0]?.to).at(-1), memo = new Map(), once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
  const pnl = (a, b) => once('p' + a + b, () => (a <= b ? Z.pnl(a, b) : null));
  // the one that covers most; the earlier of two that are nearly the same
  const pick = (l) => { const c = l.filter((x) => x && x.days > 0), m = Math.max(0, ...c.map((x) => x.days)); return c.find((x) => x.days >= m * 0.9) || null; };
  const custIn = (a, b) => cust.length && cust[0].from >= a && cust[0].to <= b;
  // over several years: each year from its own best report, as in the columns, as long as they follow each other
  const byYear = (a, b) => {
    let run = null, best = null; for (let y = +a.slice(0, 4); y <= +b.slice(0, 4); y++) { const x = salesOf(most(a, y + '-01-01'), least(b, y + '-12-31')); if (!x) { run = null; continue; } run = run && x.from === plus(run.to, 1) ? { v: run.v + x.v, days: run.days + x.days, from: run.from, to: x.to, src: run.src === x.src ? x.src : 'mix' } : x; if (!best || run.days > best.days) best = run; } return best;
  };
  const salesOf = (a, b) => once('s' + a + b, () => { b = least(b, end); if (a > b) return null; const p = pnl(a, b), u = cut(U.sales, a, b), z = a.slice(0, 4) !== b.slice(0, 4) && byYear(a, b), one = pick([p && { v: p.income, days: p.days, from: p.from, to: p.to, src: 'pnl' }, u.length && { v: sum(within(S, a, b), (r) => r.p), ...span(u), src: 'inv' }, custIn(a, b) && { v: sum(cust, (r) => r.data.v), from: cust[0].from, to: cust[0].to, days: days(cust[0].from, cust[0].to), src: 'cust' }]); return z && (!one || z.days > one.days) ? z : one; });
  // what was collected, by the statements: what they owed + what was sold - what they owe
  const byBooks = (a, b) => { const D = Z.ends.filter((d) => d >= plus(a, -1) && d <= b); let best = null; for (const x of D) for (const y of D) if (x < y && (!best || days(x, y) > days(best[0], best[1]))) { const p = pnl(plus(x, 1), y); if (p && p.days === days(x, y) - 1) best = [x, y, p]; } if (!best) return null; const [x, y, p] = best; return { v: sheet(Z.bs.get(x)).owed + p.income - sheet(Z.bs.get(y)).owed, from: p.from, to: p.to, days: p.days, src: 'books' }; };
  const payOf = (a, b) => once('c' + a + b, () => { b = least(b, end); if (a > b) return null; const u = cut(U.pay, a, b); return pick([u.length && { v: sum(within(C, a, b), (r) => r.p), ...span(u), src: 'inv' }, byBooks(a, b)]); });
  const plOf = (f) => (a, b) => { const p = a <= least(b, end) ? pnl(a, least(b, end)) : null; return p && { v: f(p), from: p.from, to: p.to, days: p.days, src: 'pnl' }; };
  const F = { sales: salesOf, pay: payOf, gain: plOf((p) => p.gross), exp: plOf((p) => p.exp), net: plOf((p) => p.net) };

  // ---------- compared with what ----------
  const cmp = q.cf && q.ct && q.cf < from ? { from: q.cf, to: q.ct <= from && weeks.has(q.cf + '|' + q.ct) ? q.ct : least(q.ct, plus(from, -1)) } : null, whole = Z.years().filter((y) => days(y.from, y.to) >= 365 && y.to < from).at(-1), full = (x, a, b) => x.days >= days(a, b) * 0.97;
  // a day of this period -> the same day of the period it is compared with (the end of a month stays the end of a month)
  const mate = (d) => { if (cmp.from.slice(8) !== from.slice(8)) return plus(d, days(from, cmp.from) - 1); const n = (+cmp.from.slice(0, 4) - +from.slice(0, 4)) * 12 + +cmp.from.slice(5, 7) - +from.slice(5, 7), y = +d.slice(0, 4), m = +d.slice(5, 7) + n, e = last(y, m); return plus(d, 1).slice(8) === '01' || +d.slice(8) > +e.slice(8) ? e : e.slice(0, 8) + d.slice(8); };
  const months = (a, b) => a.endsWith('-01') && plus(b, 1).endsWith('-01'), like = (a, b, c, d) => days(a, b) === days(c, d) || (months(a, b) && months(c, d) && Math.abs(days(a, b) - days(c, d)) <= 4); // the same length, or whole months
  // the same days of the period before, when the reports have them; else all of it, by the average of a day; else the last whole year
  const versus = (f, x) => {
    if (!cmp) return null; const a = mate(x.from), b = least(mate(x.to), cmp.to), w = a <= b ? f(a, b) : null; if (w && full(w, a, b) && full(x, x.from, x.to) && like(x.from, x.to, a, b)) return { w, avg: false };
    const w2 = f(cmp.from, cmp.to); if (w2) return { w: w2, avg: !(full(x, from, q.to) && full(w2, cmp.from, cmp.to) && like(from, q.to, cmp.from, cmp.to)) }; const w3 = !w2 && whole ? f(whole.from, whole.to) : null; return w3 ? { w: w3, avg: true } : null;
  };
  // -> { v: what it was, for as many days as now; r: the change; avg: by the average of a day; from, to }
  const change = (f, x) => {
    const c = x && versus(f, x); if (!c) return null; const { w, avg } = c, v = avg ? w.v / w.days * x.days : w.v; return { v: L(v), r: v > 0 ? x.v / v - 1 : null, avg, from: w.from, to: w.to };
  };
  const out1 = (x, f) => x && { v: L(x.v), from: x.from, to: x.to, src: x.src, part: !full(x, from, end), was: change(f, x) }, kpi = {};
  for (const [k, f] of Object.entries(F)) kpi[k] = out1(f(from, end), f);
  if (kpi.pay) { const s = salesOf(kpi.pay.from, kpi.pay.to); if (s && s.from === kpi.pay.from && s.to === kpi.pay.to) kpi.pay.of = { v: L(s.v), r: s.v > 0 ? P(kpi.pay.v) / s.v : null }; } // what was sold in the same days

  // ---------- what we have and what we owe, at the end of the period ----------
  const bs = Z.at(end), Sh = bs && sheet(bs), before = Z.at(plus(from, -1)), Sb = before && sheet(before), then = (k) => (Sb && Sb.at !== Sh.at ? { v: L(Sb[k]), r: Sb[k] > 0 ? Sh[k] / Sb[k] - 1 : null, at: Sb.at } : null), old = (d) => d < from;
  const Bn = await balancesNow(K, end), Bb = await balancesNow(K, from), dayOf = (m) => [...m.values()].map((x) => x.day).sort().at(-1) || null, pos = (m) => sum([...m.values()].filter((x) => x.p > 0), (x) => x.p), bd = dayOf(Bn), bb = dayOf(Bb);
  if (bd && !(Sh && Sh.at > bd)) kpi.owed = { v: L(pos(Bn)), at: bd, src: 'bal', old: old(bd), was: bb && bb < bd ? { v: L(pos(Bb)), r: pos(Bb) > 0 ? pos(Bn) / pos(Bb) - 1 : null, at: bb } : null }; else if (Sh) kpi.owed = { v: L(Sh.owed), at: Sh.at, src: 'bs', old: old(Sh.at), was: then('owed') };
  const vends = K.latest((await K.rows('vendor')).filter((r) => r.to <= end)), vd = vends[0]?.to; if (vd && !(Sh && Sh.at > vd)) kpi.payable = { v: L(sum(vends, (r) => r.data.v)), at: vd, src: 'vendor', old: old(vd), was: null }; else if (Sh) kpi.payable = { v: L(Sh.payable), at: Sh.at, src: 'bs', old: old(Sh.at), was: then('payable') };
  if (Sh) { for (const [k, n] of [['stock', 'stock'], ['bank', 'free']]) kpi[k] = { v: L(Sh[n]), at: Sh.at, src: 'bs', old: old(Sh.at), was: then(n) }; kpi.bank.partner = L(Sh.bank - Sh.free); } // what was moved to a partner's account is not in the safes

  // ---------- the period cut into columns ----------
  const B = buckets(from, q.to), tr = [], share = (x, b) => (x ? x.days / days(b.from, least(b.to, end)) : 0), col = (f, l) => l.map((b) => { const x = b.from > end ? null : f(b.from, b.to); return { from: b.from, to: b.to, v: x ? L(x.v) : null, part: x ? share(x, b) < 0.97 || b.to > end : false, till: x?.to || null, src: x?.src || null }; });
  const repsMonth = (kind) => { const l = month.filter((r) => r.k === kind && r.from >= from && r.to <= end); return l.length ? { n: new Set(l.map((r) => key(r.rep))).size, of: (a, b) => { const x = l.filter((r) => r.from >= a && r.to <= b); return x.length ? { v: sum(x, (r) => r.v), days: days(a, b), from: a, to: b, src: 'month' } : null; }, days: sum([...new Set(l.map((r) => r.from))], (d) => days(d, last(+d.slice(0, 4), +d.slice(5, 7)))) } : null; };
  for (const k of Object.keys(F)) {
    const kind = k === 'sales' || k === 'pay' ? k : null, m = kind && B.unit === 'm' ? repsMonth(kind) : null; let l = col(F[k], B.list), got = sum(B.list, (b) => (b.from > end ? 0 : F[k](b.from, b.to)?.days || 0)), unit = B.unit, some = 0;
    if (m && m.days > got * 2) { l = col(m.of, B.list); some = m.n; } else if (kind && B.unit === 'm' && B.list.length <= 4 && sum(cut(U[kind], from, end), (x) => days(x.from, x.to)) >= period.days * 0.8) { const w = buckets(from, q.to, 'w'); l = col((a, b) => { const e = least(b, end), u = cut(U[kind], a, e); return u.length ? { v: sum(within(kind === 'sales' ? S : C, a, e), (r) => r.p), ...span(u), src: 'inv' } : null; }, w.list); unit = 'w'; }
    if (l.some((x) => x.v !== null)) tr.push({ k, unit, some, list: l });
  }

  // for a short period: the twelve months up to it, to see where it stands
  const around = []; if (period.days <= 100) {
    const y = +end.slice(0, 4), m = +end.slice(5, 7), l = Array.from({ length: 12 }, (_, i) => { const b = last(y, m - 11 + i); return { from: b.slice(0, 8) + '01', to: b }; });
    for (const k of Object.keys(F)) {
      const x = l.map((b) => F[k](b.from, b.to)), kind = k === 'sales' || k === 'pay' ? k : null, few = kind && month.filter((r) => r.k === kind), of = (b) => { const r = few.filter((r) => r.from === b.from); return r.length ? { v: sum(r, (r) => r.v), days: days(b.from, b.to), to: b.to, src: 'month' } : null; }; let some = 0, c = x;
      if (kind && x.filter((r, i) => r && share(r, l[i]) > 0.97).length < 3) { const o = l.map(of), got = o.filter(Boolean).length; if (got >= 3) { c = o; some = new Set(few.filter((r) => r.from >= l[0].from && r.to <= l[11].to).map((r) => key(r.rep))).size; } }
      if (c.filter(Boolean).length >= 3) around.push({ k, unit: 'm', some, list: l.map((b, i) => ({ ...b, v: c[i] ? L(c[i].v) : null, part: c[i] ? share(c[i], b) < 0.97 : false, till: c[i]?.to || null, now: b.to >= from && b.from <= q.to })) });
    }
  }

  // a whole year that has no profit month by month: the years beside it
  if (period.days >= 365 && period.days <= 366 && !tr.some((t) => t.k === 'net')) {
    const y = +from.slice(0, 4), l = Array.from({ length: 5 }, (_, i) => ({ from: y - 4 + i + '-01-01', to: y - 4 + i + '-12-31' }));
    for (const k of Object.keys(F)) { const c = l.map((b) => F[k](b.from, b.to)); if (c.filter(Boolean).length >= 2) around.push({ k, unit: 'y', some: 0, list: l.map((b, i) => ({ ...b, v: c[i] ? L(c[i].v) : null, part: c[i] ? share(c[i], b) < 0.97 : false, till: c[i]?.to || null, now: b.from === from })) }); }
  }

  // ---------- profit and loss ----------
  const told = (await marks(K.c, 'acct'))[0]?.data.map || {}, kind = (r) => told[r.k] || typeOf(r), Pn = pnl(from, end); let pl = null;
  if (Pn) {
    const c = versus(pnl, Pn), w = c?.w || null, same = c && !c.avg, f = w ? (same ? 1 : Pn.days / w.days) : 0, cols = B.unit === 'd' ? [] : B.list.map((b) => (b.from > end ? null : pnl(b.from, least(b.to, end)))), several = cols.filter(Boolean).length > 1;
    const ex = Pn.lines.filter((r) => r.data.s === 'exp'), vr = sum(ex.filter((r) => kind(r) === 'var'), (r) => r.data.v), mo = monthsOf(Pn.from, Pn.to), m = Pn.income ? (Pn.gross - vr) / Pn.income : 0, line = (p) => p && { from: p.from, to: p.to, days: p.days, sales: L(p.income), cogs: L(p.cogs), gain: L(p.gross), rate: p.cogs > 0 ? p.gross / p.cogs : null, exp: L(p.exp), other: L(p.oinc - p.oexp), net: L(p.net) };
    const keys = new Map(); for (const p of [Pn, w, ...(several ? cols : [])]) if (p) for (const r of p.lines) if (!keys.has(r.k + '|' + r.data.s)) keys.set(r.k + '|' + r.data.s, r);
    const val = (p, id) => { const r = p?.lines.find((x) => x.k + '|' + x.data.s === id); return r ? r.data.v : 0; };
    pl = { ...line(Pn), part: !full(Pn, from, end), holes: Pn.parts.length > 1 ? Pn.parts : null, months: mo, avg: L(Pn.income / mo), fix: L(Pn.exp - vr), var: L(vr), even: m > 0 ? L((Pn.exp - vr) / mo / m) : null, was: w && { ...line({ ...w, income: w.income * f, cogs: w.cogs * f, gross: w.gross * f, exp: w.exp * f, oinc: w.oinc * f, oexp: w.oexp * f, net: w.net * f }), avg: !same },
      cols: several ? cols.map((p, i) => (p ? { ...line(p), at: B.list[i].from, part: share(p, B.list[i]) < 0.97 } : { at: B.list[i].from, none: true })) : null,
      rows: [...keys].map(([id, r]) => ({ s: r.data.s, k: r.k, name: r.data.name, grp: r.data.path.slice(2).join(' › '), type: r.data.s === 'exp' ? kind(r) : null, v: L(val(Pn, id)), was: w ? L(val(w, id) * f) : null, cols: several ? cols.map((p) => (p ? L(val(p, id)) : null)) : null })).filter((r) => r.v || r.was || r.cols?.some(Boolean)).sort((a, b) => b.v - a.v) };
    const S0 = (l, f_) => l.reduce((n, r) => n + P(f_(r) || 0), 0); pl.groups = [...group(pl.rows.filter((r) => r.s === 'exp'), (r) => r.grp.split(' › ')[0] || r.name)].map(([name, l]) => ({ name, n: l.length, v: L(S0(l, (r) => r.v)), was: w ? L(S0(l, (r) => r.was)) : null, cols: several ? cols.map((p, i) => (p ? L(S0(l, (r) => r.cols[i])) : null)) : null })).sort((a, b) => b.v - a.v);
  }

  // ---------- goods, customers and reps ----------
  const costs = []; for (let i = 0, c; (c = costBook(K, i)); i++) costs.push(c);
  const costFor = (a, b) => { const o = (c) => { const x = most(c.from, a), y = least(c.to, b); return x <= y ? days(x, y) : 0; }; return costs.filter((c) => o(c) || (c.to < a && days(c.to, a) <= 366)).sort((x, y) => o(y) - o(x))[0] || null; }; // never the cost of a later year
  const goods = (a, b) => { // the lines sold in a period: { item_id, qty, p, adj, customer_id }
    b = least(b, end); if (a > b) return null; const u = cut(U.sales, a, b), c = costs.filter((x) => x.from >= a && x.to <= b).sort((x, y) => days(y.from, y.to) - days(x.from, x.to))[0], half = (h, p, n) => h && h.from >= a && h.to <= b && { src: 'cmp', from: h.from, to: h.to, days: days(h.from, h.to), lines: () => cmpRows.map((r) => ({ item_id: r.item_id, qty: r.data[n], p: r.data[p], adj: null })) };
    const x = pick([u.length && { src: 'inv', ...span(u), who: true, lines: () => within(S, a, b) }, custIn(a, b) && { src: 'cust', who: true, from: cust[0].from, to: cust[0].to, days: days(cust[0].from, cust[0].to), lines: () => cust.map((r) => ({ item_id: r.item_id, qty: r.data.qty, p: r.data.v, adj: r.data.adj, customer_id: r.customer_id })) }, c && { src: 'cost', from: c.from, to: c.to, days: days(c.from, c.to), lines: () => [...c.items.values()].map((i) => ({ item_id: i.id, qty: i.qty, p: i.p, adj: null })) }, half(cmpHead, 'b', 'qb'), half(cmpHead?.before, 'a', 'qa')]);
    return x && { ...x, lines: x.lines() };
  };
  const G = goods(from, end); let sold = null;
  if (G) {
    const c = versus(goods, G), w = c?.w || null, f = w ? (c.avg ? G.days / w.days : 1) : 0, Ck = costFor(G.from, G.to)?.at(G.from, G.to, false) || null, real = G.lines.filter((l) => !l.adj), all = sum(real, (l) => l.p), wasI = new Map(), wasK = new Map();
    if (w) for (const l of w.lines) { if (!l.adj) { const i = K.item(l.item_id).id; wasI.set(i, (wasI.get(i) || 0) + l.p * f); } if (l.customer_id && w.who) { const m = K.main(l.customer_id); wasK.set(m, (wasK.get(m) || 0) + l.p * f); } }
    const items = [...group(real, (l) => K.item(l.item_id).id)].map(([id, ls]) => { const i = K.item(id), p = sum(ls, (l) => l.p), qty = sum(ls, (l) => l.qty || 0), un = Ck?.unit(id) ?? null; return { id, name: i.name, cat: top(i), sort: sort(i), qty: Math.round(qty * 1000) / 1000, sales: p, cost: un == null || !qty ? null : un * qty, was: w ? wasI.get(id) || 0 : null }; });
    for (const [id, p] of wasI) if (!items.some((i) => i.id === id)) { const i = K.item(id); items.push({ id, name: i.name, cat: top(i), sort: sort(i), qty: 0, sales: 0, cost: null, was: p, gone: true }); }
    const sums = (l) => { const k = l.filter((i) => i.cost != null), s = sum(k, (i) => i.sales), c = sum(k, (i) => i.cost), a = sum(l, (i) => i.sales); return { sales: L(a), was: w ? L(sum(l, (i) => i.was)) : null, gain: k.length && s >= a * 0.5 ? L(s - c) : null, rate: c > 0 && s >= a * 0.5 ? (s - c) / c : null, share: all > 0 ? a / all : 0 }; };
    const e = earn(G.lines, Ck), adj = [...group(G.lines.filter((l) => l.adj), (l) => l.adj)].map(([k, ls]) => ({ k, v: L(sum(ls, (l) => l.p)) })), I = items.map((i) => ({ id: i.id, name: i.name, cat: i.cat, qty: i.qty, sales: L(i.sales), was: i.was == null ? null : L(i.was), gain: i.cost == null ? null : L(i.sales - i.cost), rate: i.cost > 0 ? (i.sales - i.cost) / i.cost : null, share: all > 0 ? i.sales / all : 0 })), inv = G.src === 'inv' ? group(G.lines, (l) => l.type + '|' + l.no + (l.no ? '' : l.date + l.customer_id)) : null;
    sold = { src: G.src, from: G.from, to: G.to, days: G.days, part: !full(G, from, end), was: w && { src: w.src, from: w.from, to: w.to, avg: c.avg }, cost: Ck && { from: Ck.from, to: Ck.to }, goods: L(all), net: L(sum(G.lines, (l) => l.p)), gain: e.cover >= 0.5 ? e.gain : null, rate: e.cover >= 0.5 ? e.rate : null, cover: e.cover, adj,
      returns: G.src === 'inv' ? { v: L(sum(G.lines.filter((l) => l.type === 'Credit Memo'), (l) => l.p)), n: [...inv.keys()].filter((k) => k.startsWith('Credit Memo')).length } : null, invoices: inv && [...inv.keys()].filter((k) => k.startsWith('Invoice')).length, avg: inv ? L(sum(G.lines.filter((l) => l.type === 'Invoice'), (l) => l.p) / Math.max(1, [...inv.keys()].filter((k) => k.startsWith('Invoice')).length)) : null,
      sorts: [...group(items, (i) => i.sort)].map(([k, l]) => ({ k, ...sums(l) })).sort((a, b) => b.sales - a.sales), cats: [...group(items, (i) => i.cat)].map(([name, l]) => ({ name, id: key(name), n: l.filter((i) => !i.gone).length, ...sums(l) })).sort((a, b) => b.sales - a.sales), items: I.filter((i) => i.sales).sort((a, b) => b.sales - a.sales).slice(0, 400), count: I.filter((i) => i.sales).length,
      up: w ? I.filter((i) => i.sales > i.was).sort((a, b) => (b.sales - b.was) - (a.sales - a.was)).slice(0, 10) : [], down: w ? I.filter((i) => i.sales < i.was).sort((a, b) => (a.sales - a.was) - (b.sales - b.was)).slice(0, 10) : [] };
    if (G.who) {
      const all_ = sum(G.lines, (l) => l.p), ks = [...group(G.lines, (l) => K.main(l.customer_id))].map(([id, ls]) => { const x = earn(ls, Ck), k = K.who(id), v = sum(ls, (l) => l.p); return { id, name: k.name, rep: k.rep, kind: k.swap ? 'mixed' : k.kind || 'normal', sales: L(v), was: w?.who ? L(wasK.get(id) || 0) : null, gain: x.cover >= 0.5 ? x.gain : null, rate: x.cover >= 0.5 ? x.rate : null, share: all_ > 0 ? v / all_ : 0, bal: Bn.has(id) ? L(Bn.get(id).p) : null }; }).sort((a, b) => b.sales - a.sales);
      const lost = w?.who ? [...wasK].filter(([id, p]) => p > 0 && !ks.some((k) => k.id === id && k.sales > 0)).map(([id, p]) => ({ id, name: K.who(id).name, rep: K.who(id).rep, was: L(p) })).sort((a, b) => b.was - a.was) : null;
      sold.customers = { list: ks.slice(0, 400), count: ks.filter((k) => k.sales > 0).length, top10: sum(ks.slice(0, 10), (k) => k.share), lost: lost && { n: lost.length, v: L(sum(lost, (k) => P(k.was))), list: lost.slice(0, 10) } };
      sold.reps = [...group(G.lines, (l) => key(K.who(K.main(l.customer_id)).rep))].map(([id, ls]) => { const x = earn(ls, Ck), v = sum(ls, (l) => l.p); return { id, name: K.who(K.main(ls[0].customer_id)).rep, customers: new Set(ls.map((l) => K.main(l.customer_id))).size, sales: L(v), gain: x.cover >= 0.5 ? x.gain : null, rate: x.cover >= 0.5 ? x.rate : null, share: all_ > 0 ? v / all_ : 0 }; }).sort((a, b) => b.sales - a.sales);
    }
  }
  // the reps: what each sold beside what he collected, both from the same reports and days
  const reps = {}, us = span(cut(U.sales, from, end)), up = span(cut(U.pay, from, end)), mm = month.filter((r) => r.from >= from && r.to <= end), ms = [...new Set(mm.map((r) => r.from))].sort(), pair = pick([us && up && { src: 'inv', from: most(us.from, up.from), to: least(us.to, up.to), days: Math.min(us.days, up.days) }, ms.length && { src: 'month', from: ms[0], to: last(+ms.at(-1).slice(0, 4), +ms.at(-1).slice(5, 7)), days: sum(ms, (d) => days(d, last(+d.slice(0, 4), +d.slice(5, 7)))) }]);
  if (pair) {
    const m = new Map(), o = (name) => { const k = key(name); if (!m.has(k)) m.set(k, { id: k, name, sales: 0, pay: 0 }); return m.get(k); };
    if (pair.src === 'month') for (const r of mm) o(r.rep)[r.k] += r.v; else { for (const r of within(S, from, end)) o(K.who(K.main(r.customer_id)).rep).sales += r.p; for (const r of within(C, from, end)) o(K.who(K.main(r.customer_id)).rep).pay += r.p; }
    const l = [...m.values()].sort((a, b) => b.sales - a.sales); reps.pair = { ...pair, list: l.map((r) => ({ ...r, sales: L(r.sales), pay: L(r.pay) })), sales: L(sum(l, (r) => r.sales)), pay: L(sum(l, (r) => r.pay)) };
  }
  const prof = (await K.rows('prof')).filter((r) => r.from >= from && r.to <= end), pt = prof.map((r) => r.to).sort().at(-1), pr = prof.filter((r) => r.to === pt); if (pr.length) reps.prof = { from: pr[0].from, to: pt, list: pr.map(({ data: d }) => ({ name: d.rep, sales: L(d.sales), gain: L(d.gross), rate: d.cogs ? d.gross / d.cogs : null, exp: L(d.exp), net: L(d.net) })).sort((a, b) => b.net - a.net) };

  // ---------- who owes and who is owed ----------
  let debt = null; if (bd) { const l = [...Bn].map(([id, x]) => ({ id, name: K.who(id).name, rep: K.who(id).rep, kind: K.who(id).swap ? 'mixed' : K.who(id).kind || 'normal', v: x.p, day: x.day, was: Bb.has(id) && Bb.get(id).day < x.day ? L(Bb.get(id).p) : null })), o = l.filter((x) => x.v > 0).sort((a, b) => b.v - a.v), t = sum(o, (x) => x.v); debt = { day: bd, old: old(bd), before: bb && bb < bd ? bb : null, owed: L(t), credit: L(sum(l.filter((x) => x.v < 0), (x) => x.v)), count: o.length, top10: t ? sum(o.slice(0, 10), (x) => x.v) / t : 0, list: o.slice(0, 200).map((x) => ({ ...x, v: L(x.v), share: x.v / t })), reps: [...group(o, (x) => key(x.rep))].map(([, rs]) => ({ name: rs[0].rep, v: L(sum(rs, (r) => r.v)), n: rs.length })).sort((a, b) => b.v - a.v) }; }
  const vendors = vd ? { day: vd, old: old(vd), total: L(sum(vends, (r) => r.data.v)), list: vends.map((r) => ({ name: r.data.name, v: L(r.data.v) })).sort((a, b) => b.v - a.v) } : null;

  // ---------- the balance sheets of the period, and the cash ----------
  const inB = B.unit === 'd' ? [] : B.list.map((b) => Z.at(least(b.to, end), b.from)).filter(Boolean), opening = Z.at(plus(from, -1)), sheets = [...new Map([opening, ...(inB.length ? inB : [bs])].filter(Boolean).map((b) => [b.to, b])).values()].sort((a, b) => (a.to < b.to ? -1 : 1)), shown = sheets.length > 7 ? [sheets[0], ...sheets.slice(-6)] : sheets;
  const books = shown.map((b) => { const s = sheet(b), y = b.to.slice(0, 4) + '-01-01', p = pnl(y, b.to), ok = p && p.from === y && p.to === b.to && p.days === days(y, b.to), n = ok ? p.days : 0; return { ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === 'number' && k !== 'current' ? L(v) : v])), partner: L(sum(s.partner, (x) => x.v)), before: b.to < from, dso: n && p.income ? s.owed / p.income * n : null, dio: n && p.cogs ? s.stock / p.cogs * n : null, dpo: n && p.cogs ? s.payable / p.cogs * n : null }; });
  const cs = Z.cover('cf', from, plus(end, 1)).sort((a, b) => days(b.from, b.to) - days(a.from, a.to))[0], cf = cs && Z.exact('cf', cs.from, cs.to), begin = cs && (Z.pieces('cf').find((p) => p.from === cs.from)?.said.start ?? Z.pieces('cf').find((p) => p.end === cs.from)?.said.end), cash = cf && { from: cs.from, to: cs.to, part: days(cs.from, cs.to) < days(from, end) * 0.97, start: typeof begin === 'number' ? L(begin) : null, // as the cash statement itself counts it
    op: L(cf.said.operating || 0), inv: L(cf.said.investing || 0), fin: L(cf.said.financing || 0), change: L(cf.said.change || 0), from_: flow(cf).map((x) => ({ name: x.name, v: L(x.v) })) };

  // ---------- which reports we have for it ----------
  const cells = B.unit === 'd' ? [{ from, to: q.to }] : B.list, part = (f, wide = []) => cells.map((b) => { if (b.from > end) return null; const e = least(b.to, end), x = Math.min(1, f(b.from, e) / days(b.from, e)); return x < 0.5 && wide.some((w) => w.from <= b.from && w.to >= b.from && days(b.from, w.to) >= days(b.from, e) * 0.5) ? 'wide' : Math.round(x * 100) / 100; }), in_ = (list, a, b) => list.some((d) => d >= a && d <= b), asked = (k) => heads(k).map((r) => r.asOf || r.to), files = (l) => (a, b) => sum(cut(l, a, b), (x) => days(x.from, x.to));
  const cover = [['pnl', (a, b) => pnl(a, b)?.days || 0, Z.pieces('pnl')], ['bs', (a, b) => (in_(Z.ends, a, b) ? 1e9 : 0)], ['cf', (a, b) => sum(Z.cover('cf', a, plus(b, 1)), (x) => days(x.from, x.to)), Z.pieces('cf')], ['sales', files(U.sales), cust.length ? [{ from: cust[0].from, to: cust[0].to }] : []], ['pay', files(U.pay)], ['bal', (a, b) => (in_(asked('bal'), a, b) ? 1e9 : 0)], ['vendor', (a, b) => (in_(asked('vendor'), a, b) ? 1e9 : 0)], ['cost', files(union('cost'))]].map(([k, f, w]) => ({ k, cells: part(f, w) }));
  return { period, cmp, base: whole || null, unit: B.unit, kpi, trend: tr, around, pl, sold, reps, debt, vendors, books, cash, cover, cells: cells.map(({ from: a, to: b }) => ({ from: a, to: b })), twice: Z.twice() };
}
