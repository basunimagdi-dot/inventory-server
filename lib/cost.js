// Average cost after something is cancelled: the item's history is replayed as if it never happened.
//   event = a movement {id, at, kind, qty, cost?, costBefore?, avg?} or a manual cost change {id, at, set: true, cost, costBefore}
// The average is kept with 6 decimals and shown with 2: with 2 only, many small receipts of a cheap item with a big
// balance never moved it. A receipt saved that way carries avg: 6; older ones are replayed with the 2 decimals they had.
export const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const r2 = (n) => Math.round(n * 100) / 100;
export const r3 = (n) => Math.round(n * 1e6) / 1e6;

// What a movement does to the item's total over all warehouses.
export const effect = (m) => (m.set || m.kind === 'tr' ? 0 : m.kind === 'out' || m.kind === 'sale' ? -num(m.qty) : num(m.qty));
// What it does to one warehouse.
export function effectIn(m, wh) {
  const q = num(m.qty);
  if (m.kind === 'tr') return (m.to === wh ? q : 0) - (m.wh === wh ? q : 0);
  if (m.wh !== wh) return 0;
  return m.kind === 'out' || m.kind === 'sale' ? -q : q;
}
export const average = (total, cost, qty, price, dec = 6) => { const T = Math.max(0, total), c = (T * cost + qty * price) / (T + qty); return dec === 6 ? r3(c) : r2(c); };
const priced = (e) => e.kind === 'in' && e.cost != null && num(e.qty) > 0;

function play(events, total, cost, skip) {
  let T = total, c = cost, negative = false;
  const before = new Map();
  for (const e of events) {
    if (skip?.has(e.id)) continue;
    before.set(e.id, c);
    if (e.set) c = num(e.cost);
    else {
      if (priced(e)) c = average(T, c, num(e.qty), num(e.cost), e.avg === 6 ? 6 : 2);
      T = r3(T + effect(e));
      if (T < -1e-9) negative = true;
    }
  }
  return { cost: c, before, negative };
}
// The cost just before the first event, worked out backwards from today's cost. The cost written on a
// receipt (costBefore) is exact; the arithmetic is only for records older than that, because it magnifies rounding.
function unwind(events, total, cost, written) {
  let T = total, c = cost;
  for (const e of [...events].reverse()) {
    if (e.set) { c = num(e.costBefore); continue; }
    const B = r3(T - effect(e)), b = Math.max(0, B), q = num(e.qty);
    if (written && e.costBefore != null) c = num(e.costBefore);
    else if (priced(e)) c = b > 0 ? Math.max(0, (c * (b + q) - q * num(e.cost)) / b) : num(e.costBefore ?? c);
    T = B;
  }
  return r2(c);
}

// total, cost: the item now. removed: ids of the cancelled events. hint: the cost recorded elsewhere for the first of them.
// Returns null when there is nothing to do, else
//   cost: the new average · kept: the cost was changed by hand without a record, so it stays
//   negative: without the cancelled goods, later sales would have sold more than there was
//   changed: Map(event id -> {from, to}) the cost each later event saw
export function recost({ total, cost, events, removed, hint }) {
  const all = [...events].sort((a, b) => num(a.at) - num(b.at) || (String(a.id) < String(b.id) ? -1 : 1));
  const k = all.findIndex((e) => removed.has(e.id));
  if (k < 0) return null;
  const tail = all.slice(k), T0 = r3(total - tail.reduce((a, e) => a + effect(e), 0));
  const known = tail[0].costBefore ?? hint;
  let c0 = known != null ? num(known) : unwind(tail, total, num(cost), true), was = play(tail, T0, c0);
  if (known == null && Math.abs(was.cost - num(cost)) > 0.02) was = play(tail, T0, c0 = unwind(tail, total, num(cost)));
  const now = play(tail, T0, c0, removed);
  const kept = known != null && Math.abs(was.cost - num(cost)) > 0.02;
  const changed = new Map();
  if (!kept) for (const [id, c] of now.before) if (Math.abs(c - was.before.get(id)) > 1e-9) changed.set(id, { from: was.before.get(id), to: c });
  return { cost: kept ? num(cost) : now.cost, kept, negative: now.negative && !was.negative, changed };
}
