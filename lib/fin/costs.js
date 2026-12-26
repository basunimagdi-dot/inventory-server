// «تكاليف المنتجات»: one cost for a product in the whole of Orkim. The list of the costs in force, a change by hand, and the
// finished goods of the warehouse, which carry the same cost once they are joined to their product (marks of the kind «whl»).
import { pool } from '../db.js';
import { book, costBook, sort } from './more.js';
import { names, marks, mark, OPS } from './store.js';
import { costLines, cairo } from './timeline.js';
import { pairUp } from './match.js';
import { OpError, HOOK, setCost } from '../ops.js';
import { xlsxBook } from '../xlsx.js';

const bad = (m) => new OpError(400, 'invalid_argument', m), gone = (m) => new OpError(409, 'changed', m);
const P = (n) => Math.round(Number(n) * 100), L = (p) => Math.round(p) / 100, r3 = (n) => Math.round(n * 1000) / 1000, num = (v) => Number(v) || 0;
const money = (n) => num(n).toLocaleString('en-US', { maximumFractionDigits: 2 }), ID = /^[a-z0-9]{10,40}$/, DOC = /^[A-Za-z0-9_-]{1,80}$/;
const isDay = (s) => typeof s === 'string' && /^20\d\d-\d\d-\d\d$/.test(s) && new Date(s + 'T00:00:00Z').toJSON()?.slice(0, 10) === s;
const whole = (i) => i.name + (i.size ? ' ' + i.size : ''), SHOWN = new Set(['own', 'for', 'out']);
const say = (e) => e && { unit: L(e.unit), since: e.since, src: e.src, from: e.from || null, to: e.to || null, note: e.note || '', key: e.key || null, was: e.was ? L(e.was.unit) : null };

// The finished goods of Orkim's warehouses, with their product: { id, name, size, cost, q } (q: '' is not one of ours, null not said yet)
async function goods(c) {
  const { rows } = await c.query(`SELECT i.id, i.data->>'name' AS name, i.data->>'size' AS size, i.data->>'cost' AS cost, w.data->>'name' AS wh FROM docs i JOIN docs w ON w.collection = 'warehouses' AND w.id = i.data->>'type'
    WHERE i.collection = 'items' AND coalesce(i.data->>'org', 'orki') = 'orki' AND coalesce(w.data->>'org', 'orki') = 'orki' AND (w.id = 'fin' OR w.data->>'name' LIKE '%تام%') AND coalesce((i.data->>'archived')::boolean, false) = false ORDER BY i.data->>'name', i.data->>'size', i.id`);
  const said = new Map((await marks(c, 'whl')).map((m) => [m.data.k, m.data.q])); return rows.map((r) => ({ id: r.id, name: r.name || '', size: r.size || '', cost: num(r.cost), wh: r.wh || '', q: said.has(r.id) ? said.get(r.id) : null }));
}

export async function costs() {
  const K = await book(), C = costBook(K), W = await goods(pool), sold = new Map(), seen = new Set(K.lines.keys()), id_ = (id) => K.item(id).id;
  const S = (await pool.query("SELECT item_id, date::text AS date, qty::float8 AS qty, amount::text AS amount FROM fin_sales WHERE live AND adj IS NULL AND type = 'Invoice' AND qty > 0 AND amount > 0 ORDER BY date")).rows;
  for (const r of S) { const id = id_(r.item_id), l = sold.get(id) || []; l.push(r); sold.set(id, l); seen.add(id); } for (const o of C?.items.values() || []) if (o.p > 0 || o.c > 0) seen.add(o.id);
  const by = new Map(); for (const w of W) if (w.q) { const q = id_(w.q); by.set(q, [...(by.get(q) || []), w]); }
  const items = [...seen].map((id) => {
    const i = K.item(id), E = K.line(id), e = E.at(-1), o = C?.items.get(id), s = sort(i), inC = o && o.price > 0; if (!i.name || (s === 'rest' && !e)) return null;
    // the price is always of the same days as the cost: the report's own when the cost held through all of it, or the invoices since it changed
    const own = inC && (!e || e.since <= C.from), l = own ? [] : (sold.get(id) || []).filter((r) => !e || r.date >= e.since), q = l.reduce((n, r) => n + r.qty, 0), price = own ? o.price : q > 0 ? l.reduce((n, r) => n + P(r.amount), 0) / q : null;
    return { id, name: i.name, grp: i.grp.replace(/^(Inventory|Assembly) › /i, ''), sort: s, cost: say(e) || null, price: price == null ? null : L(price), pf: price == null ? null : own ? C.from : l[0].date, pt: price == null ? null : own ? C.to : l.at(-1).date, rate: e && price != null ? (price - e.unit) / e.unit : null, sales: L(o?.p || 0), wh: (by.get(id) || []).map((w) => ({ id: w.id, name: whole(w), cost: w.cost })) };
  }).filter(Boolean).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name, 'ar', { numeric: true }));
  const open = W.filter((w) => w.q === null), it = new Map(items.map((i) => [i.id, i])), pr = pairUp(open, items.filter((i) => SHOWN.has(i.sort))), w_ = (id) => { const w = W.find((x) => x.id === id); return { id, name: whole(w), cost: w.cost }; }, q_ = (id) => ({ id, name: it.get(id).name, cost: it.get(id).cost?.unit ?? null });
  return { today: cairo(), report: C && { from: C.from, to: C.to }, items, wh: { name: W[0]?.wh || '', n: W.length, joined: W.filter((w) => w.q).length, sure: pr.sure.map(([w, q]) => ({ w: w_(w), q: q_(q) })), ask: pr.ask.map((a) => ({ w: w_(a.id), like: a.like.map(q_) })), none: pr.none.map(w_), not: W.filter((w) => w.q === '').map((w) => w_(w.id)) } };
}
// everything that was said about one product, newest first
export async function costHistory(id) {
  const N = await names(pool), i = ID.test(String(id)) && N.item(id); if (!i) throw new OpError(404, 'not_found', 'المنتج ده مش موجود. حدّث الصفحة.');
  const { T } = await costLines(pool, (x) => N.item(x) || { id: x, name: '' }), E = T.get(i.id) || [], hand = (await marks(pool, 'cost')).filter((m) => N.item(m.data.id)?.id === i.id);
  return { id: i.id, name: i.name, list: E.map(say).reverse(), hand: hand.map((m) => ({ key: m.data.k, unit: m.data.unit, since: m.data.since, note: m.data.note || '', at: m.at, by: m.by })).reverse() };
}
// The whole list as an Excel file, to change the costs in it and send it back
export async function costsBook() {
  const { items } = await costs(), l = items.filter((i) => i.sort !== 'rest').sort((a, b) => a.grp.localeCompare(b.grp, 'ar') || a.name.localeCompare(b.name, 'ar', { numeric: true }));
  return xlsxBook([['الصنف', 'المجموعة', 'التكلفة', 'المعرف'], ...l.map((i) => [i.name, i.grp, i.cost ? i.cost.unit : '', i.id])], [44, 28, 14, 24], [3], [0], 'التكاليف');
}

// ---------- the warehouse carries the same cost ----------
async function push({ c, user, tx }) {
  const L_ = (await marks(c, 'whl')).filter((m) => m.data.q); if (!L_.length) return; const N = await names(c), { T } = await costLines(c, (id) => N.item(id) || { id, name: '' });
  for (const m of L_) {
    const e = T.get(N.item(m.data.q)?.id)?.at(-1), i = e && await tx.get('items', m.data.k); if (!i || i.archived || Math.abs(P(i.cost) - Math.round(e.unit)) < 1) continue;
    setCost(tx, i, L(e.unit), user.username); i.updatedAt = tx.tick();
  }
}
const entryOf = async (c, id) => { const N = await names(c), i = N.item(id); if (!i) throw gone('المنتج ده مش موجود. حدّث الصفحة.'); const { T } = await costLines(c, (x) => N.item(x) || { id: x, name: '' }); return { i, E: T.get(i.id) || [] }; };
const write = (c, user, i, since, unit, note) => mark(c, user, 'cost', i.id + '|' + since, { id: i.id, since, unit, note });

for (const k of ['approve', 'cancel']) { const own = OPS[k]; OPS[k] = async (x, d) => { const r = await own(x, d); await push(x); return r; }; }
Object.assign(OPS, {
  // seen: the cost his screen showed. If it is another one by now, he looks again first.
  async cost(x, { id, unit, since, note, seen }) {
    if (typeof id !== 'string' || !ID.test(id)) throw bad('طلب غير صالح.'); if (typeof unit !== 'number' || !(unit > 0 && unit <= 1e7)) throw bad('اكتب التكلفة رقم أكبر من صفر.');
    if (!isDay(since) || since < '2015-01-01') throw bad('راجع التاريخ.'); if (since > cairo()) throw bad('التاريخ لسه ماجاش. اكتب التكلفة لما تبدأ.');
    const { i, E } = await entryOf(x.c, id), cur = E.at(-1), v = L(P(unit)); if (!(v > 0)) throw bad('اكتب التكلفة رقم أكبر من صفر.'); if ((cur ? L(cur.unit) : null) !== (seen ?? null)) throw gone(`تكلفة «${i.name}» اتغيرت وانت فاتح الشاشة، وبقت ${cur ? money(L(cur.unit)) : 'فاضية'}. راجعها واحفظ تاني.`);
    if (cur && P(v) === Math.round(cur.unit) && since >= cur.since) throw bad('دي نفس التكلفة الموجودة.');
    await write(x.c, x.user, i, since, v, typeof note === 'string' ? note.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) : ''); await push(x);
    return { label: `تكلفة «${i.name}»: ${cur ? money(L(cur.unit)) + ' بقت ' : ''}${money(v)} من ${since}` };
  },
  async costdel(x, { key: k }) {
    if (typeof k !== 'string' || k.length > 80) throw bad('طلب غير صالح.'); const m = (await marks(x.c, 'cost')).find((y) => y.data.k === k); if (!m) throw gone('التعديل ده مبقاش موجود. حدّث الصفحة.');
    await mark(x.c, x.user, 'cost', k, null); await push(x); return { label: `إلغاء تعديل تكلفة «${(await names(x.c)).item(m.data.id)?.name || ''}»: ${money(m.data.unit)} من ${m.data.since}` };
  },
  // The finished goods of the warehouse and their products. take: whose cost is right where the two differ; q '' : not one of these products
  async join(x, { list }) {
    if (!Array.isArray(list) || !list.length || list.length > 2000 || list.some((l) => !l || typeof l.w !== 'string' || !DOC.test(l.w) || typeof l.q !== 'string' || (l.q && !ID.test(l.q)) || !['fin', 'wh'].includes(l.take))) throw bad('طلب غير صالح.');
    const { c, user } = x, W = new Map((await goods(c)).map((w) => [w.id, w])), N = await names(c), { T } = await costLines(c, (id) => N.item(id) || { id, name: '' }), today = cairo(), wrote = new Map();
    for (const l of list) {
      const w = W.get(l.w), i = l.q && N.item(l.q); if (!w || (l.q && !i)) throw gone('فيه صنف اتغيّر أو اتحذف. حدّث الصفحة.'); await mark(c, user, 'whl', w.id, { q: i ? i.id : '' }); if (!i) continue;
      const e = T.get(i.id)?.at(-1); if (w.cost > 0 && (!e || (l.take === 'wh' && P(w.cost) !== Math.round(e.unit)))) { if (wrote.has(i.id) && wrote.get(i.id) !== w.cost) throw bad(`«${i.name}» مربوط بيه صنفين في المخزن بتكلفتين مختلفتين. اختار تكلفة التقارير، أو صلّح واحد منهم الأول.`); wrote.set(i.id, w.cost); await write(c, user, i, today, r3(w.cost), 'من تكلفة المخزن'); }
    }
    await push(x); return { label: `ربط ${list.length} صنف من المخزن بمنتجاته` };
  },
  async unjoin(x, { w }) { if (typeof w !== 'string' || !DOC.test(w)) throw bad('طلب غير صالح.'); await mark(x.c, x.user, 'whl', w, null); return { label: 'فك ربط صنف في المخزن بمنتجه' }; },
});

// A cost changed in the screens of the warehouse is the same cost: it is written here too, from today. When the unit of the item
// changed (a carton now, not a bottle) its cost is of something else, so the two are taken apart and he is asked again.
HOOK.cost = async (tx, user) => {
  const D = tx.dirty().filter((r) => r.c === 'items' && r.before && r.data && (r.data.org || 'orki') === 'orki' && num(r.before.cost) !== num(r.data.cost)); if (!D.length) return;
  const c = tx.client, said = new Map((await marks(c, 'whl')).filter((m) => m.data.q).map((m) => [m.data.k, m.data.q])), mine = D.filter((r) => said.has(r.id)); if (!mine.length) return; const N = await names(c); let any = false;
  for (const r of mine) {
    if (r.before.unit !== r.data.unit && r.before.unit) { await mark(c, user, 'whl', r.id, null); continue; }
    const i = N.item(said.get(r.id)); if (!i || !(num(r.data.cost) > 0) || num(r.before.cost) === num(r.data.cost)) continue; await write(c, user, i, cairo(), r3(num(r.data.cost)), 'من شاشة المخازن'); any = true;
  }
  if (any) await push({ c, user, tx });
};
