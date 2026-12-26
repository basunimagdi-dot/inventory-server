// The decisions of the week: fixed rules over the numbers that are already on the screens. Three at most, one of a kind, the
// larger sum of money first. Every one carries the number it was built on, so the next week can say whether it moved.
import { marks } from './store.js';
import { costBook, sort, profit, both, limits, balancesNow } from './more.js';
import { key } from './read.js';
import { inForce } from './timeline.js';

const P = (n) => Math.round(Number(n) * 100), sum = (rs, f) => rs.reduce((n, r) => n + f(r), 0), L = (p) => Math.round(p) / 100;
const group = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };
const MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const D = (d) => { const [, m, n] = d.split('-').map(Number); return `${n} ${MON[m - 1]}`; }, W = (n) => Math.round(n).toLocaleString('en-US'), W2 = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }), pc = (v, d = 0) => (v * 100).toFixed(d) + '%', plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const spanOf = (a, b) => (a.slice(5) === '01-01' && b.slice(5) === '12-31' ? a.slice(0, 4) : `${MON[+a.slice(5, 7) - 1]}–${MON[+b.slice(5, 7) - 1]} ${b.slice(0, 4)}`);
// These come from files of a year or half of one, so they say the same thing week after week: one of them at most.
const SLOW = new Set(['drop', 'grow', 'weak', 'cost', 'commission']);
// Every sentence is written with X in the place of the name. «mask» keeps it that way: it is what may leave the server (words.js).
export const X = '[*]', fill = (t, m) => t.replaceAll(X, () => m.name);
const KIND = { customer: 'عميل', rep: 'مندوب', item: 'صنف', cost: 'صنف' };
const UP = new Set(['collect', 'weak', 'drop']); // the rules whose number gets better when it goes up

// v: the week's screen. s: its sales lines { type, no, item_id, qty, p, adj, main }. Everything a rule measures is returned, and «hit»
// says it crossed its limit: a decision of last week is looked up here even when it isn't one any more.
async function measure(K, v, s, more) {
  const T = await limits(K.c), out = [], add = (rule, id, hit, amount, value, unit, title, text, go, who) => { const m = { kind: who?.[0] || KIND[go?.[0]] || '', name: who?.[1] ?? (KIND[go?.[0]] ? go[2] : ''), title, text }; out.push({ id: rule + '|' + id, rule, hit, amount: Math.round(amount), value, unit, title: fill(title, m), text: fill(text, m), go: go || null, mask: m }); }, day = v.period.to;
  const kinds = (id) => K.who(id).kind, mixed = (id) => kinds(id) === 'mixed' || K.who(id).swap, C = costBook(K), P_ = more.profit;
  const says = (e, dated) => (e.src === 'report' ? (dated ? spanOf(e.from, e.to) : 'تكلفة ' + spanOf(e.from, e.to)) : (dated ? '' : 'التكلفة ') + 'من ' + D(e.since));
  // a rep collects less than he sells
  const owed = v.reps.filter((r) => r.bal > 0), mean = owed.length ? sum(owed, (r) => r.bal) / owed.length : 0;
  for (const r of v.reps) if (r.sales > 0 && !r.noPay && v.pay) { const x = (r.pay || 0) / r.sales; add('collect', r.id, x < T.collect / 100 && r.bal >= mean && mean > 0, r.sales - (r.pay || 0), x, 'pct', `تحصيل ${X} أقل من ${T.collect === 50 ? 'نص' : T.collect + '% من'} مبيعاته`, `باع بـ${W(r.sales)} وحصّل ${W(r.pay || 0)}. راجع أكبر الأرصدة عنده قبل أي آجل جديد.`, ['rep', r.id, r.name]); }
  // a balance that grows and nothing is paid
  const was = await balancesNow(K, plus(day, -T.silent)); for (const k of v.customers) { const o = was.get(k.id); if (!(k.bal > 0) || mixed(k.id) || !o || o.day === k.day) continue; add('silent', k.id, k.bal > L(o.p) && !(k.last && k.last.date > o.day), k.bal - L(o.p), k.bal, 'money', `كلّم ${X} على رصيده`, `رصيده زاد من ${W(L(o.p))} لـ${W(k.bal)} من ${D(o.day)}، ومفيش ولا دفعة ظهرت في التقارير.`, ['customer', k.id, k.name]); }
  // our own goods sold for less than they cost
  if (C) {
    const Cw = C.at(v.period.from, v.period.to), cutOf = new Map([...group(s, (r) => r.type + '|' + r.no)].map(([k, rs]) => { const g = sum(rs.filter((r) => !r.adj), (r) => r.p); return [k, g > 0 ? 1 + sum(rs.filter((r) => ['disc', 'pct'].includes(r.adj)), (r) => r.p) / g : 1]; }));
    const lines = s.filter((r) => !r.adj && r.type === 'Invoice' && r.qty > 0 && r.p > 0 && !mixed(r.main) && ['own', 'for'].includes(sort(K.item(r.item_id))) && Cw.unit(r.item_id) != null);
    for (const [id, rs] of group(lines, (r) => K.item(r.item_id).id)) { const u = Cw.unit(id), low = rs.map((r) => ({ r, price: r.p * cutOf.get(r.type + '|' + r.no) / r.qty })).filter((x) => x.price < u * 0.995), lost = sum(low, (x) => (u - x.price) * x.r.qty), n = K.item(id).name; add('under', id, low.length > 0, L(lost), L(lost), 'money', `«${X}» اتباع بأقل من تكلفته`, low.length ? `اتباع بـ${W2(L(Math.min(...low.map((x) => x.price))))} بعد الخصم، وخاماته وتعبئته بـ${W2(L(u))} (${says(Cw.entry(id))}).` : '', ['item', id, n]); }
  }
  // one price for one item
  for (const x of v.spread) add('spread', x.id + (x.tele ? 't' : 'w'), x.ratio > 1 + T.spread / 100, x.short, x.ratio - 1, 'pct', `حدّد سعر واضح لـ«${X}»`, `نفس الصنف اتباع من ${W2(x.lo.price)} لـ${W2(x.hi.price)} جنيه في نفس الفترة، ${x.tele ? 'والاتنين تلي سيلز' : 'والاتنين مندوبين'}.`, ['item', x.id, x.name]);
  // what it costs us went up
  if (C) for (const o of C.items.values()) { const e = inForce(K.line(o.id), day), w = e?.was; if (!w || !['own', 'for'].includes(o.sort)) continue; const r = e.unit / w.unit - 1; add('cost', o.id, r > T.cost / 100, L((e.unit - w.unit) * o.qty), L(e.unit), 'money', `راجع سعر «${X}»: تكلفته زادت`, `التكلفة كانت ${W2(L(w.unit))} (${says(w, 1)})، وبقت ${W2(L(e.unit))} (${says(e, 1)}).`, ['cost', o.id, o.name]); }
  // a big item that leaves little
  if (C) { const own = [...C.items.values()].filter((o) => o.sort === 'own' && o.unit != null), all = sum(own, (o) => o.p); for (const o of own) { const r = (o.p - o.c) / o.c; if (o.p < all * 0.01) continue; add('weak', o.id, r < T.weak / 100, L(o.c * T.weak / 100 - (o.p - o.c)), r, 'pct', `راجع سعر «${X}»: مكسبه ضعيف`, `مكسبه على التكلفة ${pc(r)} بس، واتباع منه بـ${W(L(o.p))} في ${spanOf(C.from, C.to)}. ده قبل العمالة والتشغيل.`, ['cost', o.id, o.name]); } }
  // the company: sales up and the gain down; an expense that runs ahead of the sales
  const Co = P_.company, now = Co?.list.at(-1), prev = Co?.prev && Co.list.find((x) => x.to === Co.prev.to);
  if (now && prev && now.rate != null && prev.rate != null) add('drop', 'company', Co.salesRate > 0 && (prev.rate - now.rate) * 100 > T.drop, (prev.rate - now.rate) * now.cost, now.rate, 'pct', 'راجع التسعير: المبيعات بتزيد والمكسب على التكلفة بينزل', `المكسب على التكلفة كان ${pc(prev.rate, 1)} في ${spanOf(prev.from, prev.to)}، وبقى ${pc(now.rate, 1)} في ${spanOf(now.from, now.to)}. جزء من النزول ممكن يكون بيع بضاعة المقايضة.`, ['tab', 'prof', '']);
  if (now && prev && Co.salesRate > 0) for (const x of Co.fast) add('grow', key(x.name), x.rate > Co.salesRate * T.grow && x.extra > 20000, x.extra, x.v / now.months, 'money', `راجع «${X}»`, `زاد ${pc(x.rate)} في اليوم عن ${spanOf(prev.from, prev.to)}، والمبيعات زادت ${pc(Co.salesRate)} بس.`, ['tab', 'prof', ''], ['حساب', x.name]);
  // a regular customer who stopped
  for (const w of more.weeks?.stopped || []) add('stop', w.id, true, w.total / Math.max(1, w.weeks), w.total, 'money', `اسأل ${X}: بطّل يشتري ليه؟`, `كان بيشتري بانتظام، وآخر فاتورة ليه ${D(w.last)}.`, ['customer', w.id, w.name]);
  // paid in advance and the goods not delivered
  const ago = await balancesNow(K, plus(day, -T.prepaid)); for (const k of v.customers) { const o = ago.get(k.id); if (!(k.bal < 0) || mixed(k.id) || !o || o.day === k.day) continue; add('prepaid', k.id, o.p < 0 && L(o.p) <= k.bal, -k.bal, -k.bal, 'money', `سلّم ${X} بضاعته`, `ليه عندنا ${W(-k.bal)} من ${D(o.day)} أو قبلها، ورصيده ماقلّش.`, ['customer', k.id, k.name]); }
  // commission far above the others
  for (const r of P_.reps?.list || []) if (r.share != null) { const o = P_.reps.list.filter((x) => x !== r && x.share != null), avg = sum(o, (x) => x.pay) ? sum(o, (x) => x.comm) / sum(o, (x) => x.pay) : 0; add('commission', key(r.name), r.odd, r.comm - avg * r.pay, r.share, 'pct', `راجع عمولة ${X} مع الحسابات`, `عمولته ${pc(r.share, 1)} من تحصيله، والباقي متوسطهم ${pc(avg, 1)} (${spanOf(P_.reps.from, P_.reps.to)}).`, ['tab', 'prof', ''], ['مندوب', r.name]); }
  // a barter party we owe: goods leave more than cash
  for (const x of more.both.list) if (mixed(x.id)) add('goods', x.id, x.net > 0, x.net, x.net, 'money', `سدّد ${X} بضاعة، مش كاش`, `ليه عندنا ${W(x.net)} بعد خصم اللي عليه (أرصدة الموردين ${D(more.both.vendors.day)}). ابدأ بالأصناف اللي مكسبها عالي.`, ['customer', x.id, x.name]);
  return out;
}

export async function decide(K, v, s, more) {
  const all = await measure(K, v, s, more), by = new Map(all.map((x) => [x.id, x])), W_ = v.period, A = (await marks(K.c, 'act')).map((m) => ({ ...m.data, at: m.at }));
  const mine = new Map(A.filter((a) => a.from === W_.from && a.to === W_.to).map((a) => [a.id, a])), past = A.filter((a) => a.to < W_.to), last = new Map(); for (const a of past.sort((x, y) => (x.to < y.to ? -1 : 1))) last.set(a.id, a);
  const rest = (id) => { const a = last.get(id); return a && ((a.status === 'no' && a.to >= plus(W_.to, -56)) || (a.status === 'done' && a.to >= plus(W_.to, -28))); };
  const seen = new Set([...mine.values()].map((a) => a.rule)), list = [...mine.values()].map((a) => ({ ...(by.get(a.id) || {}), ...a }));
  for (const x of all.filter((x) => x.hit && x.amount > 0 && !mine.has(x.id) && !rest(x.id)).sort((a, b) => b.amount - a.amount)) { if (list.length >= 3) break; if (seen.has(x.rule) || (SLOW.has(x.rule) && [...seen].some((r) => SLOW.has(r)))) continue; seen.add(x.rule); list.push(x); }
  const then = [...last.values()].filter((a) => a.status !== 'no' && a.to >= plus(W_.to, -35) && !mine.has(a.id)).slice(-6).map((a) => { const n = by.get(a.id), d = n ? n.value - a.value : null, tiny = a.unit === 'pct' ? 0.005 : 1; return { id: a.id, title: a.title, status: a.status, from: a.from, to: a.to, was: a.value, now: n ? n.value : null, unit: a.unit, move: d == null ? null : Math.abs(d) < tiny ? 0 : d > 0 === UP.has(a.rule) ? 1 : -1 }; });
  return { list: list.sort((a, b) => b.amount - a.amount).slice(0, 3), then, all: by, waiting: all.filter((x) => x.hit).length };
}
