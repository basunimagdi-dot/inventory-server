// The company's statements, put together for any period. Every statement covers the days it says; two that touch are added, and a
// year less its first half is the second half. So a period is a way from its first day to its last over the statements we have.
// Money is in piasters.
import { key } from './read.js';

const DAY = 864e5, plus = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10), days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1;
export const nameK = (r) => key([...r.data.path, r.data.name].join(':'));
export const VAR = /(شحن|نقل|جاز|عمول)/;

export async function statements(K) {
  const rows = await K.rows('statement'), all = new Map(), bs = new Map(), seq = new Map(); K.heads.forEach((h, i) => seq.set(h.batch, i));
  for (const r of rows) { const m = r.sub === 'bs' ? bs : all, k = r.sub === 'bs' ? r.to : r.sub + '|' + r.from + '|' + r.to; if (!m.has(k)) m.set(k, { st: r.sub, from: r.from, to: r.to, end: plus(r.to, 1), rows: [], said: {} }); m.get(k).rows.push(r); }
  for (const h of K.heads) if (h.kind === 'statement') { const o = h.st === 'bs' ? bs.get(h.to || h.asOf) : all.get(h.st + '|' + h.from + '|' + h.to); if (o) { o.said = h.said || {}; o.seq = seq.get(h.batch); } } // the newest one is the last
  const of = (st) => [...all.values()].filter((p) => p.st === st && !p.old), ends = [...bs.keys()].sort();
  // the fewest statements from day a to the day before b; k says whether it is added or taken away
  function way(st, a, b, skip, since) {
    if (a === b) return []; const dist = new Map([[a, 0]]), from = new Map(), done = new Set(), E = of(st).filter((p) => p !== skip && !(since >= p.seq));
    for (;;) {
      let u = null; for (const [n, d] of dist) if (!done.has(n) && (u === null || d < dist.get(u))) u = n;
      if (u === null) return null; if (u === b) break; done.add(u);
      for (const p of E) for (const [x, y, k] of [[p.from, p.end, 1], [p.end, p.from, -1]]) if (x === u && !(dist.get(y) <= dist.get(u) + (k > 0 ? 1 : 1.01))) { dist.set(y, dist.get(u) + (k > 0 ? 1 : 1.01)); from.set(y, { u, p, k }); }
    }
    const out = []; for (let n = b; n !== a; n = from.get(n).u) out.push(from.get(n)); return out.reverse().map(({ p, k }) => ({ p, k }));
  }
  // the parts of a period that we have statements for, the longest first, then what is left on its two sides
  function cover(st, a, b) {
    if (!(a < b)) return []; const E = of(st), root = new Map(), find = (n) => { while (root.has(n) && root.get(n) !== n) n = root.get(n); return n; };
    for (const p of E) { for (const n of [p.from, p.end]) if (!root.has(n)) root.set(n, n); root.set(find(p.from), find(p.end)); }
    const groups = new Map(); for (const n of root.keys()) if (n >= a && n <= b) { const g = find(n), o = groups.get(g); if (!o) groups.set(g, [n, n]); else { if (n < o[0]) o[0] = n; if (n > o[1]) o[1] = n; } }
    const best = [...groups.values()].filter((x) => x[0] < x[1]).sort((x, y) => days(y[0], y[1]) - days(x[0], x[1]))[0]; if (!best) return [];
    return [...cover(st, a, best[0]), { from: best[0], to: plus(best[1], -1), way: way(st, best[0], best[1]) }, ...cover(st, best[1], b)];
  }
  // the accounts of a way, each once: { path, name, s, v }
  function lines(parts) {
    const m = new Map(); for (const { p, k } of parts) for (const r of p.rows) { const id = nameK(r) + '|' + (r.data.s || ''), o = m.get(id); if (o) o.data.v += k * r.data.v; else m.set(id, { k: nameK(r), data: { ...r.data, v: k * r.data.v } }); }
    return [...m.values()];
  }
  const totals = (l) => { const t = { income: 0, cogs: 0, exp: 0, oinc: 0, oexp: 0 }; for (const r of l) if (r.data.s) t[r.data.s] += r.data.v; t.gross = t.income - t.cogs; t.net = t.gross - t.exp + t.oinc - t.oexp; return t; };
  const said = (parts) => { const t = {}; for (const { p, k } of parts) for (const [n, v] of Object.entries(p.said)) if (typeof v === 'number') t[n] = (t[n] || 0) + k * v; return t; };
  // profit and loss of a period: what is covered of it, and its accounts
  function pnl(from, to) {
    const c = cover('pnl', from, plus(to, 1)); if (!c.length) return null; const l = lines(c.flatMap((x) => x.way));
    return { from: c[0].from, to: c.at(-1).to, days: c.reduce((n, x) => n + days(x.from, x.to), 0), parts: c.map(({ from: a, to: b }) => ({ from: a, to: b })), lines: l, ...totals(l) };
  }
  const exact = (st, from, to) => { const w = way(st, from, plus(to, 1)); return w && { from, to, lines: lines(w), said: said(w), n: w.length }; };
  // the same period written twice (a year, and its months) and not with the same profit: the newer one counts, and it is said
  const two = []; for (const p of [...all.values()].sort((x, y) => days(y.from, y.to) - days(x.from, x.to))) {
    if (p.st === 'bs' || days(p.from, p.to) <= 40) continue; const newer = way(p.st, p.from, p.end, p, p.seq), w = newer || way(p.st, p.from, p.end, p); if (!w) continue; if (newer) p.old = true;
    if (p.st === 'pnl') { const a = totals(lines([{ p, k: 1 }])), b = totals(lines(w)); if (a.net !== b.net || a.income !== b.income) two.push({ from: p.from, to: p.to, one: a.net / 100, parts: b.net / 100, sales: [a.income / 100, b.income / 100], used: newer ? 'parts' : 'one' }); }
  }
  const twice = () => two;
  // every year from its first day, as far as the statements reach
  function years() {
    const P = of('pnl'), ys = [...new Set(P.map((p) => p.from.slice(0, 4)))].sort(), out = [];
    for (const y of ys) {
      const a = y + '-01-01', c = cover('pnl', a, +y + 1 + '-01-01').find((x) => x.from === a);
      if (c) out.push({ from: a, to: c.to }); else out.push(...P.filter((p) => p.from.startsWith(y) && days(p.from, p.to) >= 28).sort((x, z) => days(z.from, z.to) - days(x.from, x.to)).slice(0, 1).map(({ from, to }) => ({ from, to })));
    }
    return out;
  }
  const at = (to, from = '0000') => { const d = ends.filter((x) => x <= to && x >= from).at(-1); return d ? bs.get(d) : null; };
  return { any: rows.length > 0, pieces: of, bs, ends, at, pnl, exact, cover, twice, years };
}

// the big accounts of a balance sheet
export function sheet(b) {
  if (!b) return null; const s = b.said, S = (l) => l.reduce((n, r) => n + r.data.v, 0), full = (r) => [...r.data.path, r.data.name].join(' › ');
  const stock = S(b.rows.filter((r) => r.data.path.includes('Current Assets') && /مخزون|مخزن|مخازن|Inventory/i.test(full(r)))), move = b.rows.filter((r) => r.data.path.includes('Checking/Savings') && /تحويلات/.test(r.data.name)), bank = s['Checking/Savings'] || 0;
  return { at: b.to, assets: s.assets || 0, equity: s.Equity || 0, bank, partner: move.map((r) => ({ name: r.data.name, v: r.data.v })), free: bank - S(move), owed: s['Accounts Receivable'] || 0, stock, near: (s['Current Assets'] || 0) - bank - (s['Accounts Receivable'] || 0) - stock, fixed: (s.assets || 0) - (s['Current Assets'] || 0), payable: s['Accounts Payable'] || 0, soon: (s['Current Liabilities'] || 0) - (s['Accounts Payable'] || 0), later: (s.Liabilities || 0) - (s['Current Liabilities'] || 0), debts: s.Liabilities || 0, current: s['Current Liabilities'] ? (s['Current Assets'] || 0) / s['Current Liabilities'] : null };
}
// where the money came from and where it went: each big account by its name, the small ones together
export function flow(c) {
  if (!c) return null; const cs = c.said, S = (l) => l.reduce((n, r) => n + r.data.v, 0), o = c.lines.filter((r) => r.data.path[0] === 'OPERATING' && r.data.name !== 'Net Income');
  const name = (r) => { const t = [...r.data.path.slice(1), r.data.name].join(' › '); return /^العملاء/.test(t) ? 'العملاء' : /مخزون|مخزن|مخازن|Inventory/i.test(t) ? 'المخزون' : /مورد/.test(t) ? 'الموردين' : r.data.path[1] || r.data.name; }, m = new Map(); for (const r of o) m.set(name(r), [...(m.get(name(r)) || []), r]);
  const g = [...m].map(([n, rs]) => ({ name: n, v: S(rs) })).sort((x, y) => Math.abs(y.v) - Math.abs(x.v)), big = g.filter((x, i) => i < 5 && Math.abs(x.v) >= 1e7), rest = S(g.filter((x) => !big.includes(x)).map((x) => ({ data: x })));
  return [{ name: 'صافي الربح', v: cs.net || 0 }, ...big, { name: 'حسابات تشغيل صغيرة', v: rest }, { name: 'شراء أصول واستثمار', v: cs.investing || 0 }, { name: 'الشركاء والتمويل', v: cs.financing || 0 }].filter((x) => x.v);
}
