// The app's actions. Each one is checked and calculated here, on the server, and saved in one step:
// all of it or nothing (see tx.js). The page sends what the user typed, never a new balance or cost.
//   item.save, item.archive, item.restore, item.costs · stock.fix · move.add, move.undo
//   doc.save, doc.void (sale and purchase invoices) · pay.add, pay.void, pay.cheque · party.save, party.merge
//   count.add, count.save, count.match, count.apply, count.delete, count.line, count.where, item.alias · wh.add, wh.rename, wh.archive, wh.restore
import crypto from 'node:crypto';
import { inTx, logRow, newId } from './tx.js';
import { num, r2, r3, average, effectIn, recost } from './cost.js';
import { orgsOf, orgOf, isOwner, notYours, keeperWarehouses, PREVIEW_REFUSAL } from './rules.js';
import { mayUse } from './files.js';
import { nextCodes } from './codes.js';
import { cmpN, szKey, szIn, akey, aKey } from './names.js';

export class OpError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
const bad = (msg, extra) => new OpError(400, 'invalid_argument', msg, extra);
const denied = (msg) => new OpError(403, 'permission_denied', msg);
const missing = (msg) => new OpError(404, 'not_found', msg);
const stale = (msg, extra) => new OpError(409, 'changed', msg, extra);

// CRUMB: what dividing a package by its weight can leave behind (2 kg from a 30 kg sack, 15 times).
const MAXN = 9999999, EPS = 1e-9, CRUMB = 0.0005;
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const enD = (s) => String(s ?? '').replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0);
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const fmt = (n) => num(n).toLocaleString('en-US', { maximumFractionDigits: 3 });
const money = (n) => num(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const spaces = (s) => enD(s).replace(/\s+/g, ' ').trim();
// «7», «٧», « 07 » are the same invoice number.
export const normNo = (s) => enD(s).replace(/[\s\u200e\u200f]+/g, '').replace(/^0+(?=.)/, '').toLowerCase();
const cairoDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function qty(v, what, { zero = false, max = MAXN } = {}) {
  const n = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN;
  if (n < 0) throw bad('مينفعش رقم بالسالب. راجع ' + what + '.');
  if (!Number.isFinite(n) || (!zero && n <= 0)) throw bad('راجع ' + what + '.');
  if (n > max) throw bad('راجع ' + what + '. الرقم كبير قوي.');
  return r3(n);
}
function day(v, what = 'التاريخ') {
  const d = String(v ?? ''), t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00Z') : new Date(NaN);
  if (Number.isNaN(+t) || t.toISOString().slice(0, 10) !== d || d < '2020-01-01' || +t > Date.now() + 1900 * 864e5) throw bad('راجع ' + what + '.');
  return d;
}
const full = (i) => i.name + (i.size ? ' ' + i.size : '');
// «كجم», «كيلو» and «kg» are one unit; so are «شيكاره» and «شيكارة».
const uKey = (s) => { const k = whKey(s).replace(/\s+/g, ''); return ['كجم', 'كيلو', 'كيلوجرام', 'كج', 'ك', 'kg', 'kgs'].includes(k) ? 'كجم' : k; };
const stockOf = (i, w) => num(i.stock?.[w]);
const total = (i) => r3(Object.values(i.stock || {}).reduce((a, b) => a + num(b), 0));
const org0 = (d) => d.org || 'orki';

// ---------- who may do what ----------
function mustBe(user, ...roles) {
  if (user.role === 'viewer') throw denied('حساب المتابعة للقراية بس.');
  if (!roles.includes(user.role)) throw denied(roles.length === 1 ? 'العملية دي للمدير العام بس.' : 'العملية دي لمدير المخازن أو المدير العام.');
}
const STAFF = ['admin', 'wh_manager', 'keeper'], HEADS = ['admin', 'wh_manager'];
function mustOrg(user, org) { if (!orgsOf(user).includes(org)) throw denied(notYours(user)); }
// A record of a company that isn't his gets the same answer as one that isn't there.
const sees = (user, org) => orgsOf(user).includes(org);
// The company of a record that belongs to a warehouse. When the warehouse is gone for good and the record doesn't say, nobody
// can tell: the general manager of one company doesn't see it (as in canRead, rules.js), for the others it counts as Orkim's.
const orgAt = (user, w, d) => (w ? org0(w) : d?.org || (user.role === 'admin' && !isOwner(user) ? '' : 'orki'));
function mustWh(user, wh) { const s = keeperWarehouses(user); if (s && !s.has(wh)) throw denied('المخزن ده مش من المخازن المسؤول عنها.'); }

// ---------- shared pieces ----------
async function getItem(tx, user, id, { archived = false } = {}) {
  const i = await tx.get('items', id);
  if (!i || (i.archived && !archived) || !sees(user, org0(i))) throw missing('الصنف ده مش موجود، أو اتحذف من شاشة تانية.');
  return i;
}
async function getWh(tx, id, org, user) {
  const w = await tx.get('warehouses', id);
  if (!w || w.archived || (org && org0(w) !== org) || (user && !sees(user, org0(w)))) throw missing('المخزن ده مش موجود، أو اتحذف من شاشة تانية.');
  return w;
}
const itemMoves = (tx, id) => tx.find('moves', "data->>'itemId' = $2", [id]);
function setStock(i, wh, v) { i.stock = { ...(i.stock || {}), [wh]: r3(v) }; }
// The finance screens listen here: the cost of a product is one for the whole company (fin/costs.js).
export const HOOK = { cost: null };
export function setCost(tx, i, to, by) {
  const from = num(i.cost);
  if (Math.abs(from - to) < EPS) return;
  i.cost = to;
  i.costLog = [...(i.costLog || []), { at: tx.tick(), from, to, by }].slice(-60);
}
function sellCheck(i, w, need) {
  if (need > stockOf(i, w) + EPS) throw stale('رصيد «' + full(i) + '» ' + fmt(stockOf(i, w)) + ' بس، والمطلوب ' + fmt(need) + '.', { itemId: i.id });
}
// The last kilograms of a package: a crumb more or less than what is left means all of it.
const lastBit = (q, left) => (left > 0 && Math.abs(left - q) < CRUMB ? r3(left) : q);
// A priced receipt on goods that have a balance but no cost would halve the average without a word: ask what the old goods cost.
//   zero: {itemId: 'price' (same as this receipt) | number}
function zeroCost(tx, user, list, zero) {
  const ask = [];
  for (const { id, i, price } of list) {
    if (!(price > 0) || num(i.cost) > 0 || !(total(i) > EPS) || ask.some((x) => x.itemId === id)) continue;
    const z = isPlain(zero) ? zero[id] : null;
    if (z == null) { ask.push({ itemId: id, name: full(i), total: total(i), unit: i.unit || '', price }); continue; }
    setCost(tx, i, z === 'price' ? r3(price) : qty(z, 'تكلفة «' + full(i) + '»', { zero: true }), user.username);
  }
  if (ask.length) throw new OpError(409, 'zero_cost', ask.map((x) => '«' + x.name + '» عليه رصيد ' + fmt(x.total) + ' ' + x.unit + ' من غير تكلفة').join('، ') + '. لازم تتحدد تكلفة الرصيد القديم الأول، وإلا متوسط التكلفة هيطلع أقل من الحقيقة. محصلش حفظ.', { ask });
}

// Takes movements out of an item's history: the average cost becomes what it would have been without
// them, and the cost and profit of the sales that came after are corrected.
async function takeBack(tx, id, i, gone, hint) {
  const moves = await itemMoves(tx, id);
  const events = [...moves.map((m) => ({ ...m.data, id: m.id })), ...(i.costLog || []).map((c, k) => ({ id: 'log' + k, at: c.at, set: true, cost: c.to, costBefore: c.from }))];
  const r = recost({ total: total(i), cost: num(i.cost), events, removed: gone, hint });
  const out = { kept: false, sales: 0, from: num(i.cost), to: num(i.cost) };
  if (!r) return out;
  if (r.negative) throw bad('مينفعش الإلغاء: «' + full(i) + '» اتباع أو اتصرف منه بعد كده أكتر من اللي كان هيبقى موجود. الغي الفواتير اللي بعدها الأول، ولو البضاعة رجعت للمورد سجّلها «صادر» من الحركة اليدوية.');
  out.kept = r.kept; i.cost = out.to = r.cost;
  const byId = new Map(moves.map((m) => [m.id, m.data])), docs = new Map();
  for (const [eid, c] of r.changed) {
    const m = byId.get(eid);
    if (!m) { const k = Number(eid.slice(3)); i.costLog = i.costLog.map((x, j) => (j === k ? { ...x, from: c.to } : x)); continue; }
    if (m.costBefore != null) m.costBefore = c.to;
    if (!m.docId || !(m.kind === 'sale' || m.kind === 'in')) continue;
    const col = m.kind === 'sale' ? 'invoices' : 'purchases', v = await tx.get(col, m.docId);
    const l = v && v.status !== 'void' && (v.lines || [])[(v.moveIds || []).indexOf(eid)];
    if (!l || l.itemId !== id) continue;
    if (m.kind === 'in') { l.costBefore = c.to; continue; }
    if (Math.abs(num(l.cost) - c.from) < 0.02) { l.cost = c.to; docs.set(m.docId, v); }
  }
  for (const v of docs.values()) {
    v.cost = r2(v.lines.reduce((a, l) => a + num(l.qty) * num(l.cost), 0));
    v.profit = r2(num(v.total) - v.cost);
    out.sales++;
  }
  return out;
}
const costNote = (list) => {
  const n = list.reduce((a, r) => a + r.sales, 0), k = list.filter((r) => r.kept).map((r) => '«' + r.name + '»');
  return [n ? 'واتصححت تكلفة وربح ' + (n === 1 ? 'فاتورة بيع واحدة' : n === 2 ? 'فاتورتين بيع' : fmt(n) + ' فواتير بيع') + ' بعدها.' : '',
    k.length ? 'تكلفة ' + k.join('، ') + ' اتعدّلت بالإيد قبل كده، فسابها البرنامج زي ما هي. راجعها.' : ''].filter(Boolean).join(' ');
};

// ---------- items ----------
const ITEM_TEXT = { name: 120, size: 30, code: 40, barcode: 60, unit: 20, pkgUnit: 20, photo: 80 };
const ITEM_NUM = ['min', 'cost', 'pkgSize'];
const FIELD_AR = { name: 'الاسم', size: 'حجم العبوة', code: 'الكود', barcode: 'الباركود', unit: 'الوحدة', pkgUnit: 'وحدة الوزن', photo: 'الصورة', min: 'الحد الأدنى', cost: 'التكلفة', pkgSize: 'وزن العبوة', type: 'التصنيف' };
function itemFields(set) {
  const out = {};
  for (const [k, max] of Object.entries(ITEM_TEXT)) if (k in set) out[k] = ['name', 'size', 'code'].includes(k) ? enD(text(set[k], max)) : text(set[k], max);
  for (const k of ITEM_NUM) if (k in set) out[k] = qty(set[k] || 0, FIELD_AR[k], { zero: true });
  if ('type' in set) out.type = text(set.type, 80);
  if ('name' in out && !out.name) throw bad('اكتب اسم الصنف.');
  if (out.barcode && !/^[\x20-\x7E]+$/.test(out.barcode)) throw bad('الباركود لازم يكون أرقام أو حروف إنجليزي.');
  return out;
}
async function uniqueCodes(tx, org, id, f) {
  for (const k of ['code', 'barcode']) {
    if (!f[k]) continue;
    const { rows } = await tx.client.query(
      `SELECT id FROM docs WHERE collection = 'items' AND coalesce(data->>'org','orki') = $1 AND data->>'archived' IS DISTINCT FROM 'true' AND data->>$2 = $3 AND id <> $4 LIMIT 1`, [org, k, f[k], id]);
    if (rows[0]) throw bad(k === 'code' ? 'الكود ده مستخدم لصنف تاني.' : 'الباركود ده مستخدم لصنف تاني.');
  }
}
const GW_TYPES = new Set(['pest', 'pgr', 'fert', 'raw']);
async function checkType(tx, org, type) {
  if (org === 'gw') { if (!GW_TYPES.has(type)) throw bad('اختار التصنيف.'); } else await getWh(tx, type, 'orki');
}
async function itemSave(tx, user, d) {
  mustBe(user, ...STAFF);
  const set = isPlain(d.set) ? { ...d.set } : {};
  if (user.role !== 'admin') delete set.cost;
  const f = itemFields(set), now = tx.tick();
  const photoOk = async () => { if (!(await mayUse(tx.client, user, f.photo))) throw missing('الصورة مش موجودة.'); };
  if (!d.id) {
    const org = d.org === 'gw' ? 'gw' : 'orki';
    mustOrg(user, org);
    if (!f.name) throw bad('اكتب اسم الصنف.');
    await photoOk();
    await checkType(tx, org, f.type);
    if (org === 'orki') mustWh(user, f.type);
    await uniqueCodes(tx, org, '', f);
    const id = newId(), ob = Object.entries(isPlain(d.open) ? d.open : {}).map(([w, q]) => [w, qty(q || 0, 'رصيد أول المدة', { zero: true })]).filter(([, q]) => q > 0);
    if (ob.length) mustBe(user, ...HEADS);
    const item = { name: '', code: '', barcode: '', unit: '', size: '', min: 0, cost: 0, pkgSize: 0, pkgUnit: '', photo: '', ...f, org, stock: {}, createdAt: now, updatedAt: now };
    if (user.role !== 'admin') delete item.cost;
    tx.put('items', id, item);
    for (const [w, q] of ob) {
      await getWh(tx, w, org);
      if (org === 'orki' && w !== f.type) throw bad('الصنف في أوركيم رصيده بيبقى في مخزن تصنيفه بس.');
      setStock(item, w, q);
      tx.add('moves', { itemId: id, name: item.name, kind: 'open', wh: w, qty: q, date: d.date ? day(d.date) : cairoDay(), at: tx.tick(), ref: '', note: '' });
    }
    return { result: { id }, label: 'صنف جديد: ' + full(item) + (ob.length ? ' · رصيد أول المدة ' + ob.map(([, q]) => fmt(q)).join(' + ') : '') };
  }
  const i = await getItem(tx, user, d.id), org = org0(i), from = isPlain(d.from) ? d.from : {};
  if (org === 'orki') mustWh(user, i.type);
  if (f.photo && f.photo !== i.photo) await photoOk();
  // Only the fields the user changed come here. One that someone else changed meanwhile is not overwritten.
  const eq = (k, a, b) => (ITEM_NUM.includes(k) ? Math.abs(num(a) - num(b)) < EPS : enD(a ?? '').trim() === enD(b ?? '').trim());
  const show = (k, x) => (x == null || x === '' ? 'فاضي' : ITEM_NUM.includes(k) ? money(x) : k === 'type' ? 'تصنيف تاني' : x);
  for (const k of Object.keys(f)) {
    if (k in from && !eq(k, from[k], i[k]) && !eq(k, f[k], i[k])) throw stale(FIELD_AR[k] + ' اتغيّر من شاشة تانية وانت فاتح الصنف' + (k === 'photo' ? '' : ': كان «' + show(k, from[k]) + '» وبقى «' + show(k, i[k]) + '»') + '. محصلش حفظ. اقفل الشاشة وافتح الصنف تاني.');
  }
  await uniqueCodes(tx, org, d.id, f);
  // The balance is counted in the unit: changing the unit's name must not turn 23 sacks into 23 kilograms.
  const unitNew = 'unit' in f && uKey(f.unit) !== uKey(i.unit), sizeNew = 'pkgSize' in f && num(i.pkgSize) > 0 && Math.abs(f.pkgSize - num(i.pkgSize)) > EPS;
  if (unitNew || sizeNew) {
    const T = total(i), used = Math.abs(T) > EPS || (await itemMoves(tx, d.id)).length > 0, c = isPlain(d.conv) ? d.conv : {};
    if (used && !['rename', 'convert', 'size'].includes(c.mode)) {
      throw new OpError(409, 'unit_change', unitNew ? '«' + full(i) + '» عليه رصيد ' + fmt(T) + ' ' + (i.unit || '') + ' أو حركات قديمة بالوحدة دي. محصلش حفظ: لازم تحدد الأول هنحوّل الرصيد ولا الاسم بس اللي اتغيّر. اعمل تحديث للصفحة.'
        : '«' + full(i) + '» رصيده ' + fmt(T) + ' ' + (i.unit || '') + '، ووزن العبوة هيتغيّر من ' + fmt(i.pkgSize) + ' لـ ' + fmt(f.pkgSize) + '. محصلش حفظ: لازم تأكد الأول. اعمل تحديث للصفحة.',
      { unit: unitNew, total: T, from: i.unit || '', to: f.unit ?? i.unit ?? '', size: num(i.pkgSize), sizeTo: 'pkgSize' in f ? f.pkgSize : num(i.pkgSize), sizeUnit: i.pkgUnit || 'كجم' });
    }
    if (used && unitNew && c.mode === 'size') throw bad('راجع الوحدة.');
    if (used && unitNew && c.mode === 'convert') return convertUnit(tx, user, d, i, f, c);
  }
  let moved = 0;
  if ('type' in f && f.type !== i.type) {
    if (user.role === 'keeper') throw denied('تغيير التصنيف لمدير المخازن أو المدير العام. محصلش أي حفظ.');
    await checkType(tx, org, f.type);
    if (org === 'orki') {
      for (const [w, q0] of Object.entries(i.stock || {})) {
        const q = num(q0);
        if (w === f.type || q <= 0) continue;
        tx.add('moves', { itemId: d.id, name: f.name || i.name, kind: 'tr', wh: w, to: f.type, qty: q, date: d.date ? day(d.date) : cairoDay(), at: tx.tick(), ref: 'تغيير التصنيف', note: 'نقل لمخزن التصنيف' });
        setStock(i, w, 0); moved = r3(moved + q);
      }
      if (moved) setStock(i, f.type, stockOf(i, f.type) + moved);
    }
  }
  if ('cost' in f) { setCost(tx, i, f.cost, user.username); delete f.cost; }
  Object.assign(i, f, { updatedAt: now });
  return { result: { id: d.id }, label: 'تعديل صنف: ' + full(i) + (moved ? ' · اتنقل رصيده ' + fmt(moved) : '') };
}
// Moves an item's balance to the new unit: 23 sacks of 25 kg at 7,500 become 575 kg at 300, the same value.
// The old item keeps its movements and invoices in the old unit and is hidden, so cancelling an old invoice
// still gives back sacks; the new item carries the code, the barcode and the new balance.
async function convertUnit(tx, user, d, i, f, c) {
  mustBe(user, ...HEADS);
  const k = Number(c.factor), T = total(i);
  if (!Number.isFinite(k) || k <= 0 || k > 1e6) throw bad('راجع رقم التحويل بين الوحدتين.');
  if (Math.abs(num(c.total) - T) > EPS) throw stale('رصيد «' + full(i) + '» اتغيّر وانت فاتح الشاشة: بقى ' + fmt(T) + ' ' + (i.unit || '') + '. راجع واحفظ تاني.');
  if ('type' in f && f.type !== i.type) throw bad('غيّر التصنيف لوحده، وبعدين حوّل الوحدة.');
  if (Object.values(i.stock || {}).some((q) => num(q) < -EPS)) throw bad('الصنف رصيده بالسالب. ظبط الرصيد الأول.');
  const drafts = await tx.find('counts', "data->>'status' = 'draft' AND data->'lines' ? $2", [d.id]);
  if (drafts.length) throw bad('«' + full(i) + '» متعدّ في مسودة جرد لسه متعتمدتش (' + drafts[0].data.date + '). اعتمدها أو احذفها الأول، وبعدين حوّل الوحدة.');
  const now = tx.tick(), date = d.date ? day(d.date) : cairoDay(), cost = 'cost' in f ? f.cost : r3(num(i.cost) / k);
  const said = fmt(T) + ' ' + (i.unit || '') + ' = ' + fmt(r3(T * k)) + ' ' + f.unit, move = { name: f.name || i.name, date, ref: 'تحويل وحدة', note: said, conv: true };
  // converted before, and an old invoice was cancelled since: its goods join the item that already has the new unit
  const old = i.convTo && (await tx.get('items', i.convTo)), join = old && !old.archived && uKey(old.unit) === uKey(f.unit) ? i.convTo : null;
  const id = join || newId();
  let to = join ? old : null;
  if (!to) {
    to = { ...structuredClone(i), ...f, cost, price: r3(num(i.price) / k), min: 'min' in f ? f.min : r3(num(i.min) * k), stock: {}, costLog: [], convFrom: d.id, createdAt: now, updatedAt: now };
    if (!num(i.price)) delete to.price;
    if (user.role !== 'admin' && i.cost == null) delete to.cost;
    if (!('pkgSize' in f) && uKey(f.unit) === uKey(i.pkgUnit)) { to.pkgSize = 0; to.pkgUnit = ''; }
    tx.put('items', id, to);
  }
  for (const [w, q0] of Object.entries(i.stock || {})) {
    const q = num(q0), n = r3(q * k);
    if (!(q > EPS)) continue;
    tx.add('moves', { ...move, itemId: d.id, kind: 'adj', wh: w, qty: -q, costBefore: num(i.cost), at: tx.tick() });
    const m = { ...move, itemId: id, kind: join ? 'in' : 'open', wh: w, qty: n };
    if (join) { m.costBefore = num(to.cost); if (cost > 0) { m.cost = cost; m.avg = 6; to.cost = average(total(to), num(to.cost), n, cost); } }
    setStock(to, w, stockOf(to, w) + n); setStock(i, w, 0);
    tx.add('moves', { ...m, at: tx.tick() });
  }
  Object.assign(i, { archived: true, convTo: id, convK: k, code: '', barcode: '', updatedAt: tx.tick() });
  to.updatedAt = tx.tick();
  return { result: { id, note: said }, label: 'تحويل وحدة: ' + full(i) + ' · ' + said };
}
async function itemArchive(tx, user, d) {
  mustBe(user, ...HEADS);
  const i = await getItem(tx, user, d.id);
  if (Object.values(i.stock || {}).some((q) => Math.abs(num(q)) > EPS)) throw bad('الصنف عليه رصيد. اعمل له صادر أو تسوية الأول قبل الحذف.');
  const drafts = (await tx.find('counts', "data->>'status' = 'draft' AND data->'lines' ? $2", [d.id])).filter((c) => num(c.data.lines[d.id]) > EPS);
  if (drafts.length) throw bad('محصلش حذف: «' + full(i) + '» متعدّ ' + fmt(drafts[0].data.lines[d.id]) + ' في مسودة جرد لسه متعتمدتش (' + drafts[0].data.date + '). اعتمدها أو امسح رقمه منها الأول.');
  i.archived = true; i.updatedAt = tx.tick();
  return { label: 'حذف صنف: ' + full(i) };
}
async function itemRestore(tx, user, d) {
  mustBe(user, ...HEADS);
  const i = await getItem(tx, user, d.id, { archived: true }), org = org0(i);
  if (!i.archived) return { result: { id: d.id }, label: '' };
  try { await uniqueCodes(tx, org, d.id, { code: i.code }); } catch { i.code = ''; }
  try { await uniqueCodes(tx, org, d.id, { barcode: i.barcode }); } catch { i.barcode = ''; }
  i.archived = false; i.updatedAt = tx.tick();
  return { result: { id: d.id }, label: 'رجوع صنف محذوف: ' + full(i) };
}
async function itemCosts(tx, user, d) {
  mustBe(user, 'admin');
  const list = Array.isArray(d.list) ? d.list : [];
  if (!list.length || list.length > 5000) throw bad('مفيش تكاليف تتحفظ.');
  const clash = [];
  for (const x of list) {
    const i = await getItem(tx, user, x?.id);
    const c = qty(x.to || 0, 'تكلفة «' + full(i) + '»', { zero: true });
    if (Math.abs(num(x.from) - num(i.cost)) > EPS && Math.abs(c - num(i.cost)) > EPS) { clash.push('«' + full(i) + '» بقت ' + money(i.cost)); continue; }
    setCost(tx, i, c, user.username); i.updatedAt = tx.tick();
  }
  if (clash.length) throw stale('محصلش حفظ: فيه تكلفة اتغيّرت من شاشة تانية وانت بتكتب: ' + clash.slice(0, 5).join('، ') + '. راجعها واحفظ تاني.');
  return { result: { n: list.length }, label: 'تعديل تكلفة ' + fmt(list.length) + ' صنف' };
}

// ---------- balances ----------
async function stockFix(tx, user, d) {
  mustBe(user, ...HEADS);
  const i = await getItem(tx, user, d.itemId), org = org0(i);
  const w = await getWh(tx, d.wh, org);
  const v = qty(d.qty, 'الرصيد', { zero: true }), cur = stockOf(i, d.wh), note = text(d.note, 200), date = day(d.date);
  if (!note) throw bad('اكتب سبب التعديل.');
  if (Math.abs(num(d.seen) - cur) > EPS) throw stale('رصيد «' + full(i) + '» اتغيّر وانت فاتح الشاشة: كان ' + fmt(d.seen) + ' وبقى ' + fmt(cur) + '. راجع الرقم واحفظ تاني.', { cur });
  const q = r3(v - cur);
  if (Math.abs(q) < EPS) throw bad('ده نفس الرصيد الحالي.');
  setStock(i, d.wh, v); i.updatedAt = tx.tick();
  tx.add('moves', { itemId: d.itemId, name: i.name, kind: 'adj', manual: true, wh: d.wh, qty: q, costBefore: num(i.cost), date, at: tx.tick(), ref: 'تعديل يدوي', note: note + ' · كان ' + cur + ' وبقى ' + v, by: user.name || user.username });
  return { result: { qty: v }, label: 'تعديل رصيد يدوي: ' + full(i) + ' في ' + w.name + '، كان ' + fmt(cur) + ' وبقى ' + fmt(v) + ' · ' + note };
}
async function moveAdd(tx, user, d) {
  mustBe(user, 'admin');
  if (!['in', 'out', 'tr'].includes(d.kind)) throw bad('اختار نوع الحركة.');
  const i = await getItem(tx, user, d.itemId), org = org0(i);
  const w = await getWh(tx, d.wh, org), date = day(d.date);
  const z = num(i.pkgSize), kg = d.unit === 's';
  if (kg && !(z > 0)) throw stale('وزن عبوة «' + full(i) + '» اتغيّر. افتح الصفحة تاني.');
  if (kg && Math.abs(num(d.size) - z) > EPS) throw stale('وزن عبوة «' + full(i) + '» اتغيّر من شاشة تانية. راجع الكمية واحفظ تاني.');
  const uq = qty(d.qty, 'الكمية'), q = kg ? (d.kind === 'in' ? r3(uq / z) : lastBit(r3(uq / z), stockOf(i, d.wh))) : uq, uc = d.kind === 'in' ? r3(qty(d.cost || 0, 'سعر الشراء', { zero: true }) * (kg ? z : 1)) : 0;
  const m = { itemId: d.itemId, name: i.name, kind: d.kind, wh: d.wh, qty: q, date, ref: text(d.ref, 80), note: text(d.note, 200) };
  if (kg) Object.assign(m, { uq, uu: i.pkgUnit || 'كجم' });
  if (d.kind === 'in') zeroCost(tx, user, [{ id: d.itemId, i, price: uc }], d.zero);
  m.costBefore = num(i.cost); // the average at that moment, for the profit report
  if (d.kind === 'in') {
    if (uc > 0) { m.cost = uc; m.avg = 6; i.cost = average(total(i), num(i.cost), q, uc); }
    setStock(i, d.wh, stockOf(i, d.wh) + q);
  } else {
    sellCheck(i, d.wh, q);
    setStock(i, d.wh, stockOf(i, d.wh) - q);
    if (d.kind === 'tr') {
      if (d.to === d.wh) throw bad('اختار مخزن تحويل مختلف.');
      await getWh(tx, d.to, org); m.to = d.to;
      setStock(i, d.to, stockOf(i, d.to) + q);
    }
  }
  i.updatedAt = tx.tick();
  const id = tx.add('moves', { ...m, at: tx.tick() });
  return { result: { id, qty: q }, label: { in: 'وارد', out: 'صادر', tr: 'تحويل' }[d.kind] + ': ' + fmt(q) + ' ' + (i.unit || '') + ' ' + full(i) + ' · ' + w.name };
}
// The invoice a movement came from, also for invoices saved before movements carried the invoice's id.
async function invoiceOf(tx, id, m) {
  if (m.docId) for (const c of ['purchases', 'invoices']) { const v = await tx.get(c, m.docId); if (v && v.status !== 'void') return v; }
  for (const c of ['purchases', 'invoices']) {
    const r = await tx.find(c, "data->>'status' IS DISTINCT FROM 'void' AND (data->'moveIds' ? $2 OR ($3 = 'in' AND $4 = 'شراء ' || (data->>'no') AND $5 = data->>'partyName'))", [id, m.kind, m.ref || '', m.note || '']);
    const v = r.find((x) => (x.data.moveIds || []).includes(id) || (!m.docId && (x.data.lines || []).some((l) => l.itemId === m.itemId)));
    if (v) return v.data;
  }
  return null;
}
async function moveUndo(tx, user, d) {
  mustBe(user, 'admin');
  const m = await tx.get('moves', d.id);
  if (!m || !sees(user, orgAt(user, (await tx.get('warehouses', m.wh)) || (m.to && await tx.get('warehouses', m.to)), m))) throw missing('الحركة دي اتلغت قبل كده.');
  if (!['in', 'out', 'tr'].includes(m.kind) || m.conv) throw bad('الحركة دي مش بتتلغي من هنا.');
  const v = await invoiceOf(tx, d.id, m);
  if (v) throw bad('دي من فاتورة رقم ' + v.no + '. الغيها من الفاتورة نفسها.');
  const i = await getItem(tx, user, m.itemId, { archived: true });
  const back = {};
  for (const w of new Set([m.wh, m.to].filter(Boolean))) back[w] = r3(stockOf(i, w) - effectIn(m, w));
  if (Object.values(back).some((q) => q < -EPS)) throw bad('مينفعش الإلغاء: الرصيد هيبقى بالسالب.');
  const r = await takeBack(tx, m.itemId, i, new Set([d.id]), m.costBefore);
  for (const [w, q] of Object.entries(back)) setStock(i, w, q);
  if (i.archived) i.archived = false;
  i.updatedAt = tx.tick();
  tx.del('moves', d.id);
  const note = costNote([{ ...r, name: full(i) }]);
  return { result: { cost: num(i.cost), note }, label: 'إلغاء حركة ' + ({ in: 'وارد', out: 'صادر', tr: 'تحويل' }[m.kind]) + ': ' + fmt(m.qty) + ' ' + full(i) + (r.from !== r.to ? ' · التكلفة رجعت ' + money(r.to) : '') };
}

// ---------- invoices ----------
const DOC = { sale: { col: 'invoices', kind: 'cust', ref: 'فاتورة ', dir: 'in', name: 'فاتورة بيع' }, buy: { col: 'purchases', kind: 'supp', ref: 'شراء ', dir: 'out', name: 'فاتورة شراء' } };
const METHODS = new Set(['cash', 'bank', 'cheque', 'wallet']);
// Names that are most likely the same person: «محمد عبدالله» and «محمد عبد الله», «النيل» and «شركة النيل», or one letter apart.
const TITLES = new Set(['شركه', 'الشركه', 'مؤسسه', 'مءسسه', 'مكتب', 'محل', 'محلات', 'مصنع', 'الحاج', 'حاج', 'الحاجه', 'استاذ', 'الاستاذ', 'مهندس', 'المهندس', 'باشمهندس', 'دكتور', 'الدكتور', 'م', 'د', 'ا']);
const partyKey = (s) => { const w = whKey(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' '), k = w.filter((x) => !TITLES.has(x)); return (k.length ? k : w).join(''); };
function oneApart(a, b) {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 8 || a[0] !== b[0]) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const x = a.length >= b.length ? a.slice(i + 1) : a.slice(i), y = b.length >= a.length ? b.slice(i + 1) : b.slice(i);
  return x === y;
}
function similar(all, kind, name, not) {
  const k = partyKey(name), r = all.filter((p) => p.id !== not).map((p) => ({ p, k: partyKey(p.data.name) }));
  const hit = k && (r.find((x) => x.k === k) || r.find((x) => oneApart(x.k, k)));
  if (hit) throw new OpError(409, 'similar', 'فيه ' + (kind === 'cust' ? 'عميل' : 'مورد') + ' اسمه «' + hit.p.data.name + '». لو هو نفسه اكتب الاسم زي ما هو متسجل. محصلش حفظ.', { similar: { id: hit.p.id, name: hit.p.data.name } });
}
async function party(tx, kind, id, name, sure) {
  const n = spaces(text(name, 80));
  const found = id && (await tx.get('parties', id));
  if (found && found.kind === kind && spaces(found.name) === n) return { id, name: found.name };
  if (!n) throw bad('اكتب ' + (kind === 'cust' ? 'اسم العميل.' : 'اسم المورد.'));
  const all = await tx.find('parties', "data->>'kind' = $2", [kind]), p = all.find((x) => spaces(x.data.name) === n);
  if (p) return { id: p.id, name: p.data.name };
  if (!sure) similar(all, kind, n);
  return { id: tx.add('parties', { org: 'gw', kind, name: n, phone: '', opening: 0, note: '', at: tx.tick() }), name: n };
}
function payment(tx, p, base) {
  if (!METHODS.has(p.method)) throw bad('اختار طريقة الدفع.');
  const chq = p.method === 'cheque', no = chq ? text(p.chequeNo, 30) : '', due = chq ? p.due : '';
  if (chq && (!no || !due)) throw bad('اكتب رقم الشيك وتاريخ استحقاقه.');
  return tx.add('payments', { org: 'gw', status: 'ok', note: '', ref: '', docId: '', ...base, method: p.method, amount: r2(p.amount), chequeNo: no, bank: chq ? text(p.bank, 40) : '', due: chq ? day(due, 'تاريخ استحقاق الشيك') : '', chqStatus: chq ? 'pending' : '', at: tx.tick() });
}
async function docSave(tx, user, d) {
  mustBe(user, 'admin');
  const T = DOC[d.t];
  if (!T) throw bad('طلب غير صالح.');
  const sale = d.t === 'sale', no = enD(text(d.no, 20)), date = day(d.date), wh = await getWh(tx, d.wh, 'gw');
  if (!no) throw bad('اكتب رقم الفاتورة.');
  const nos = (await tx.client.query("SELECT data->>'no' AS no, data->>'status' AS st FROM docs WHERE collection = $1", [T.col])).rows;
  if (nos.some((r) => r.st !== 'void' && normNo(r.no) === normNo(no))) {
    const next = String(nos.reduce((a, r) => Math.max(a, parseInt(enD(r.no), 10) || 0), 0) + 1);
    throw new OpError(409, 'no_taken', 'رقم الفاتورة ' + no + ' متسجل قبل كده. الرقم الجاي ' + next + '.', { next });
  }
  if (!Array.isArray(d.lines) || !d.lines.length || d.lines.length > 300) throw bad('ضيف صنف واحد على الأقل.');
  let sub = 0;
  const lines = [], need = {}, left = {};
  for (const x of d.lines) {
    const i = await getItem(tx, user, x?.itemId);
    if (org0(i) !== 'gw') throw bad('«' + full(i) + '» مش من أصناف جولدن ويف.');
    const z = num(i.pkgSize), kg = x.unit === 's', q = qty(x.qty, 'كمية «' + full(i) + '»'), p = qty(x.price, 'سعر «' + full(i) + '»', { zero: true });
    if (Math.abs(num(x.size) - z) > EPS) throw stale('وزن عبوة «' + full(i) + '» اتغيّر من شاشة تانية. راجع السطر واحفظ تاني.');
    left[x.itemId] ??= stockOf(i, d.wh);
    const qB = kg ? (sale ? lastBit(r3(q / z), left[x.itemId]) : r3(q / z)) : q, pB = kg ? p * z : p, uu = kg ? i.pkgUnit || 'كجم' : i.unit || '';
    if (qB <= 0) throw bad('راجع كمية «' + full(i) + '».');
    sub += q * p; need[x.itemId] = r3((need[x.itemId] || 0) + qB); left[x.itemId] = r3(left[x.itemId] - qB);
    const l = { itemId: x.itemId, name: i.name, sz: i.size || '', unit: i.unit || '', size: z, sizeUnit: z > 0 ? i.pkgUnit || 'كجم' : '', uq: q, uu, up: p, qty: qB };
    lines.push(sale ? { ...l, price: pB, cost: num(i.cost) } : { ...l, cost: pB });
  }
  if (sale) for (const [id, q] of Object.entries(need)) sellCheck(await tx.get('items', id), d.wh, q);
  const disc = qty(d.disc || 0, 'الخصم', { zero: true, max: 1e12 }), tot = r2(sub - disc);
  if (disc > sub + 0.005) throw bad('الخصم (' + money(disc) + ') أكبر من إجمالي الفاتورة (' + money(sub) + ').');
  if (d.total != null && Math.abs(num(d.total) - tot) > 0.01) throw stale('إجمالي الفاتورة على السيرفر ' + money(tot) + ' مش زي اللي على الشاشة. افتح الصفحة تاني وراجع الفاتورة.');
  // the discount on a purchase lowers the cost of its items, shared by each line's value
  if (!sale && disc > 0 && sub > 0) for (const l of lines) { l.gross = l.cost; l.cost = r3((l.cost * (sub - disc)) / sub); }
  if (!sale) { const old = []; for (const l of lines) old.push({ id: l.itemId, i: await tx.get('items', l.itemId), price: l.cost }); zeroCost(tx, user, old, d.zero); }
  const pay = isPlain(d.pay) && num(d.pay.amount) > 0 ? { ...d.pay, amount: r2(num(d.pay.amount)) } : null;
  if (pay && pay.amount > tot + 0.005) throw bad('المدفوع أكبر من إجمالي الفاتورة.');
  const p = await party(tx, T.kind, d.party?.id, d.party?.name, d.party?.sure === true), id = newId(), moveIds = [];
  for (const l of lines) {
    const i = await tx.get('items', l.itemId), m = { itemId: l.itemId, name: i.name, kind: sale ? 'sale' : 'in', wh: d.wh, qty: l.qty, date, ref: T.ref + no, note: p.name, docId: id };
    if (sale) {
      setStock(i, d.wh, stockOf(i, d.wh) - l.qty);
      // a price below cost is a one-off: it isn't kept for the next invoice
      if (l.price > 0 && l.price >= l.cost - 0.005) { l.priceBefore = num(i.price); i.price = l.price; }
    } else {
      l.costBefore = m.costBefore = num(i.cost); m.cost = l.cost; m.avg = 6;
      i.cost = average(total(i), num(i.cost), l.qty, l.cost);
      setStock(i, d.wh, stockOf(i, d.wh) + l.qty);
    }
    i.updatedAt = tx.tick();
    moveIds.push(tx.add('moves', { ...m, at: tx.tick() }));
  }
  const doc = { org: 'gw', no, date, party: p.id, partyName: p.name, wh: d.wh, lines, sub: r3(sub), disc, total: tot, note: text(d.note, 160), status: 'ok', moveIds, at: tx.tick(), by: user.name || user.username };
  if (sale) { const cost = r2(lines.reduce((a, l) => a + l.qty * l.cost, 0)); Object.assign(doc, { cust: p.name, cost, profit: r2(tot - cost) }); }
  tx.put(T.col, id, doc);
  if (pay) payment(tx, pay, { dir: T.dir, party: p.id, partyName: p.name, date, ref: T.ref + no, docId: id });
  return { result: { id, no, total: tot }, label: T.name + ' رقم ' + no + ' · ' + p.name + ' · ' + money(tot) + ' ج.م · ' + wh.name + (pay ? ' · مدفوع ' + money(pay.amount) : '') };
}
async function docVoid(tx, user, d) {
  mustBe(user, 'admin');
  const T = DOC[d.t], v = T && (await tx.get(T.col, d.id));
  if (!v) throw missing('الفاتورة دي مش موجودة.');
  if (v.status === 'void') throw new OpError(409, 'already', 'الفاتورة ' + v.no + ' ملغاة قبل كده. محصلش أي تغيير.');
  const sale = d.t === 'sale', hw = await tx.get('warehouses', v.wh);
  let back = v.wh;
  if (sale && (!hw || hw.archived)) {
    if (!d.back) throw new OpError(409, 'need_wh', 'مخزن الفاتورة اتحذف. اختار البضاعة ترجع لأنهي مخزن.');
    await getWh(tx, d.back, 'gw'); back = d.back;
  }
  // A purchase line already cancelled from the movements log (older versions allowed it) isn't taken out twice.
  const mine = new Map();
  for (const [k, l] of (v.lines || []).entries()) {
    const mid = (v.moveIds || [])[k], m = mid && (await tx.get('moves', mid));
    if (!sale && mid && !m) continue;
    const x = mine.get(l.itemId) || { qty: 0, moves: new Set(), lines: [] };
    x.qty = r3(x.qty + num(l.qty)); x.lines.push(l); if (m) x.moves.add(mid);
    mine.set(l.itemId, x);
  }
  const notes = [], lost = [];
  for (const [id, x] of mine) {
    const i = await tx.get('items', id);
    if (!i) { lost.push(x.lines[0].name); continue; }
    if (!sale && x.qty > stockOf(i, v.wh) + EPS) throw bad('مينفعش تتلغي: رصيد «' + full(i) + '» في ' + (hw?.name || 'المخزن') + ' بقى ' + fmt(stockOf(i, v.wh)) + ' بس، والفاتورة فيها ' + fmt(x.qty) + '.');
    const first = x.lines[0], c0 = num(i.cost);
    const r = await takeBack(tx, id, i, x.moves, sale ? first.cost : first.costBefore);
    // Goods coming back when the history can't be replayed: they come back at the cost they left with.
    if (sale && (r.kept || !x.moves.size)) { let T1 = total(i); i.cost = c0; for (const l of x.lines) { i.cost = average(T1, num(i.cost), num(l.qty), num(l.cost)); T1 = r3(T1 + num(l.qty)); } r.kept = false; }
    notes.push({ ...r, name: full(i) });
    setStock(i, back, stockOf(i, back) + (sale ? x.qty : -x.qty));
    if (sale) {
      if (i.archived) i.archived = false;
      const l = [...x.lines].reverse().find((y) => y.priceBefore != null);
      if (l && num(i.price) === num(l.price)) i.price = x.lines.find((y) => y.priceBefore != null).priceBefore;
      if (back !== v.wh) tx.add('moves', { itemId: id, name: i.name, kind: 'tr', wh: v.wh, to: back, qty: x.qty, date: cairoDay(), at: tx.tick(), ref: 'إلغاء ' + T.ref + v.no, note: 'رجوع من مكان محذوف' });
    }
    i.updatedAt = tx.tick();
  }
  for (const mid of v.moveIds || []) if (await tx.get('moves', mid)) tx.del('moves', mid);
  // Its payments: the money went back (they are cancelled too), or it stays as the customer's credit.
  const pays = await tx.find('payments', "data->>'docId' = $2 AND data->>'status' IS DISTINCT FROM 'void'", [d.id]), keep = d.money === 'keep', reason = text(d.reason, 160), by = user.name || user.username;
  for (const { data: p } of pays) {
    if (keep) Object.assign(p, { docId: '', wasDoc: d.id, ref: T.ref + v.no + ' (ملغاة)' });
    else Object.assign(p, { status: 'void', voidAt: tx.tick(), voidBy: by, voidReason: 'إلغاء ' + T.ref + v.no });
  }
  Object.assign(v, { status: 'void', voidAt: tx.tick(), voidBy: by, ...(reason ? { voidReason: reason } : {}) });
  return { result: { no: v.no, note: costNote(notes), lost }, label: 'إلغاء ' + T.name + ' رقم ' + v.no + ' · ' + (v.partyName || v.cust || '') + ' · ' + money(v.total) + ' ج.م' + (pays.length ? (keep ? ' · والمدفوع فضل رصيد للحساب' : ' · واتلغى معاها ' + fmt(pays.length) + ' دفعة') : '') + (reason ? ' · السبب: ' + reason : '') };
}

// ---------- customers, suppliers, payments ----------
async function partySave(tx, user, d) {
  mustBe(user, 'admin');
  const cur = d.id ? await tx.get('parties', d.id) : null;
  if (d.id && !cur) throw missing('الاسم ده مش موجود.');
  const kind = cur ? cur.kind : d.kind, name = spaces(text(d.name, 80)), opening = Number(d.opening || 0);
  if (!['cust', 'supp'].includes(kind)) throw bad('طلب غير صالح.');
  if (!name) throw bad('اكتب الاسم.');
  if (!Number.isFinite(opening) || Math.abs(opening) > 1e10) throw bad('راجع الرصيد.');
  const all = await tx.find('parties', "data->>'kind' = $2", [kind]);
  if (all.some((p) => p.id !== d.id && spaces(p.data.name) === name)) throw bad('الاسم ده موجود قبل كده.');
  if (d.sure !== true && (!cur || spaces(cur.name) !== name)) similar(all, kind, name, d.id);
  const f = { name, phone: text(d.phone, 40), note: text(d.note, 200), opening: r2(opening) }, was = cur ? r2(num(cur.opening)) : 0, moved = cur && Math.abs(was - f.opening) > 0.004;
  // a changed opening balance changes every statement printed before: it leaves a line in the statement
  if (moved) openChange(tx, user, cur, f.opening, '');
  const id = cur ? d.id : tx.add('parties', { ...f, org: 'gw', kind, at: tx.tick() });
  if (cur) Object.assign(cur, f);
  return { result: { id }, label: (cur ? 'تعديل ' : 'إضافة ') + (kind === 'cust' ? 'عميل: ' : 'مورد: ') + name + (moved ? ' · رصيد أول المدة كان ' + money(was) + ' وبقى ' + money(f.opening) : '') };
}
function openChange(tx, user, p, to, why) {
  p.openLog = [...(p.openLog || []), { at: tx.tick(), by: user.name || user.username, from: r2(num(p.opening)), to, ...(why ? { why } : {}) }].slice(-30);
}
// Two names of one person become one: invoices, payments and the opening balance move to the name that stays.
async function partyMerge(tx, user, d) {
  mustBe(user, 'admin');
  const a = await tx.get('parties', d.from), b = await tx.get('parties', d.to);
  if (!a || !b) throw missing('الاسم ده مش موجود.');
  if (d.from === d.to || a.kind !== b.kind) throw bad(a.kind !== b.kind ? 'مينفعش تدمج عميل مع مورد.' : 'اختار اسمين مختلفين.');
  const cust = a.kind === 'cust', docs = await tx.find(cust ? 'invoices' : 'purchases', "data->>'party' = $2 OR (coalesce(data->>'party','') = '' AND coalesce(data->>'partyName', data->>'cust') = $3)", [d.from, a.name]);
  const pays = await tx.find('payments', "data->>'party' = $2", [d.from]);
  for (const { data: v } of docs) { v.party = d.to; v.partyName = b.name; if ('cust' in v) v.cust = b.name; }
  for (const { data: x } of pays) { x.party = d.to; x.partyName = b.name; }
  if (Math.abs(num(a.opening)) > 0.004) openChange(tx, user, b, r2(num(b.opening) + num(a.opening)), 'دمج «' + a.name + '»');
  b.opening = r2(num(b.opening) + num(a.opening));
  if (!b.phone && a.phone) b.phone = a.phone;
  if (a.note && !String(b.note || '').includes(a.note)) b.note = text([b.note, a.note].filter(Boolean).join(' · '), 200);
  tx.del('parties', d.from);
  return { result: { id: d.to, docs: docs.length, pays: pays.length }, label: 'دمج ' + (cust ? 'عميل' : 'مورد') + ': «' + a.name + '» في «' + b.name + '» · ' + fmt(docs.length) + ' فاتورة و' + fmt(pays.length) + ' دفعة · رصيد أول المدة ' + money(a.opening) };
}
async function payAdd(tx, user, d) {
  mustBe(user, 'admin');
  const p = await tx.get('parties', d.party);
  if (!p) throw missing('الاسم ده مش موجود.');
  const supp = p.kind === 'supp', amount = r2(num(d.pay?.amount)), disc = r2(num(d.disc)), dn = supp ? 'خصم مكتسب ' : 'خصم مسموح بيه ';
  if (!(amount > 0) && !(disc > 0)) throw bad('اكتب المبلغ أو الخصم.');
  if (amount < 0 || disc < 0 || amount > 1e10 || disc > 1e10) throw bad('راجع المبلغ.');
  const base = { dir: supp ? 'out' : 'in', party: d.party, partyName: p.name, date: day(d.date), note: text(d.note, 160) };
  if (amount > 0) payment(tx, { ...d.pay, amount }, base);
  if (disc > 0) tx.add('payments', { org: 'gw', status: 'ok', chequeNo: '', bank: '', due: '', ref: '', docId: '', ...base, method: 'disc', amount: disc, chqStatus: '', at: tx.tick() });
  return { result: { amount, disc }, label: (supp ? 'سداد لـ' : 'تحصيل من ') + p.name + ': ' + [amount > 0 ? money(amount) + ' ج.م' : '', disc > 0 ? dn + money(disc) + ' ج.م' : ''].filter(Boolean).join(' + ') };
}
async function payVoid(tx, user, d) {
  mustBe(user, 'admin');
  const x = await tx.get('payments', d.id), why = text(d.reason, 160);
  if (!x) throw missing('الدفعة دي مش موجودة.');
  if (x.status === 'void') throw new OpError(409, 'already', 'الدفعة دي ملغاة قبل كده. محصلش أي تغيير.');
  if (!why) throw bad('اكتب سبب الإلغاء.');
  Object.assign(x, { status: 'void', voidAt: tx.tick(), voidBy: user.name || user.username, voidReason: why });
  return { result: { id: d.id }, label: 'إلغاء ' + (x.method === 'disc' ? 'خصم' : x.dir === 'in' ? 'تحصيل من' : 'سداد لـ') + ' ' + x.partyName + ': ' + money(x.amount) + ' ج.م بتاريخ ' + x.date + ' · السبب: ' + why };
}
async function payCheque(tx, user, d) {
  mustBe(user, 'admin');
  const x = await tx.get('payments', d.id);
  if (!x || x.method !== 'cheque' || x.status === 'void') throw missing('الشيك ده مش موجود، أو اتلغى مع فاتورته.');
  if (!['pending', 'collected', 'bounced'].includes(d.to)) throw bad('طلب غير صالح.');
  const is = { pending: '«لسه معلّق»', collected: '«اتصرف»', bounced: '«مرتد»' };
  if (d.to === x.chqStatus || (d.to !== 'pending' && x.chqStatus !== 'pending')) throw new OpError(409, 'already', 'الشيك ده متسجل ' + is[x.chqStatus] + ' قبل كده.');
  const was = x.chqStatus;
  if (d.to === 'pending') { x.chqDate = ''; delete x.chqAt; }
  else {
    // the day the money really moved: the cash report counts the cheque on it
    const on = d.date ? day(d.date) : cairoDay();
    if (on < String(x.date || '')) throw bad('تاريخ ' + (d.to === 'collected' ? 'الصرف' : 'الارتداد') + ' قبل تاريخ استلام الشيك (' + x.date + '). راجعه.');
    if (on > cairoDay()) throw bad('التاريخ لسه مجاش. الشيك بيتسجل «اتصرف» يوم ما يتصرف فعلاً.');
    x.chqDate = on; x.chqAt = tx.tick();
  }
  x.chqStatus = d.to;
  return { label: 'شيك ' + (x.chequeNo || '') + ' · ' + x.partyName + ' · ' + money(x.amount) + ' ج.م: ' + (d.to === 'pending' ? 'رجع معلّق (كان ' + is[was] + ')' : (d.to === 'collected' ? 'اتصرف' : 'مرتد') + ' بتاريخ ' + x.chqDate) };
}

// ---------- stocktakes ----------
async function getDraft(tx, user, id) {
  const c = await tx.get('counts', id);
  const w = c && await tx.get('warehouses', c.wh), org = orgAt(user, w, c);
  if (!c || !sees(user, org)) throw missing('مسودة الجرد دي اتحذفت من شاشة تانية.');
  mustWh(user, c.wh);
  if (c.status !== 'draft') throw new OpError(409, 'applied', 'الجرد ده اتعتمد خلاص، ومينفعش يتعدّل ولا يتعتمد تاني.');
  return { c, w, org };
}
const LINE_ID = /^[A-Za-z0-9_-]{1,80}$/;
function cleanLines(v) {
  const out = {};
  for (const [id, q] of Object.entries(isPlain(v) ? v : {})) if (LINE_ID.test(id)) out[id] = qty(q, 'الكميات', { zero: true });
  return out;
}
const cleanMap = (v, f) => Object.fromEntries(Object.entries(isPlain(v) ? v : {}).slice(0, 5000).filter(([k]) => k.length <= 120).map(([k, x]) => [k, f(x)]));
// n = the line's own number in the file: two lines that say the same are still two lines
const cleanExtra = (v) => (Array.isArray(v) ? v : []).slice(0, 2000).filter(isPlain).map((x, k) => ({ n: k + 1, name: text(x.name, 120), size: text(x.size, 30), suggest: text(x.suggest, 120), qty: qty(x.qty || 0, 'الكميات', { zero: true }), unit: text(x.unit, 20), ...(x.note ? { note: text(x.note, 200) } : {}), ...(x.bad ? { bad: text(x.bad, 40) } : {}) }));
const sizeOf = (i) => i.size || (num(i.pkgSize) > 0 ? num(i.pkgSize) + ' ' + (i.pkgUnit || 'كجم') : '');
// One key for a name and size, also when the size is written inside the name
const nzKey = (n, z) => { const h = szKey(z) ? null : szIn(n); return h ? cmpN(h.base) + '|' + szKey(h.size) : akey(n, z); };
// The item that already has this name and size. In Golden Wave the category isn't the warehouse, so all categories are looked at
const twinOf = (items, type, name, size, org) => { const k = nzKey(name, size), l = items.filter((i) => !i.data.archived && (org === 'gw' || i.data.type === type) && nzKey(i.data.name, sizeOf(i.data)) === k); return l.find((i) => i.data.type === type) || l[0]; };
// lineAt = when each number was counted. ages: how long ago (ms) it was typed: a number typed without a connection reaches here
// later, and what was sold meanwhile came after it. Never before the stocktake was opened, never in the future.
function touch(tx, c, ids, ages) {
  const start = num(c.startAt) || num(c.at), now = Date.now();
  c.v = num(c.v) + 1; c.at = tx.tick();
  c.lineAt = { ...(c.lineAt || {}) };
  const past = (id) => { const a = num(ages?.[id]) + num(tx.late); return a > 0 && c.at - now < 2000 ? Math.max(start, Math.min(c.at, now - a)) : c.at; };
  for (const id of ids) if (id in (c.lines || {})) c.lineAt[id] = past(id); else delete c.lineAt[id];
  return start;
}
async function countAdd(tx, user, d) {
  mustBe(user, ...STAFF);
  const w = await getWh(tx, d.wh, null, user), org = org0(w);
  mustWh(user, d.wh);
  const file = /^[a-z0-9]{8,64}$/.test(String(d.file || '')) ? String(d.file) : '';
  if (file && d.again !== true) {
    const [f] = (await tx.find('counts', "data->>'wh' = $2 AND data->>'file' = $3", [d.wh, file])).sort((a, b) => num(a.data.startAt) - num(b.data.startAt));
    if (f) throw new OpError(409, 'same_file', 'الملف ده بنفس الأرقام اترفع قبل كده لـ«' + w.name + '». محصلش حفظ.', { first: { id: f.id, date: f.data.date, status: f.data.status, by: f.data.by || '', at: num(f.data.startAt) } });
  }
  const sent = d.inbox ? await tx.get('inbox', d.inbox) : null, x = sent && sees(user, orgAt(user, await tx.get('warehouses', sent.wh), sent)) ? sent : null;
  if (x) {
    mustWh(user, x.wh);
    if (x.status !== 'new') throw stale('الجرد اللي وصل من اللينك ده اتعمل منه مسودة أو اتشال من شاشة تانية. محصلش حفظ.');
  }
  const lines = cleanLines(d.lines), at = tx.tick(), photos = [];
  for (const x of (Array.isArray(d.photos) ? d.photos : []).filter((x) => typeof x === 'string' && LINE_ID.test(x)).slice(0, 40)) if (await mayUse(tx.client, user, x)) photos.push(x);
  const c = { wh: d.wh, date: day(d.date), status: 'draft', lines, flags: cleanMap(d.flags, (x) => text(x, 300)), alts: cleanMap(d.alts, (x) => (Array.isArray(x) ? x.slice(0, 6).map(num) : [])), extra: cleanExtra(d.extra),
    photos, note: text(d.note, 300), at, startAt: at, v: 1, lineAt: Object.fromEntries(Object.keys(lines).map((k) => [k, at])), by: user.name || user.username, ...(file ? { file } : {}) };
  const id = tx.add('counts', c);
  if (x) Object.assign(x, { status: 'done', count: id, doneBy: user.name || user.username, doneAt: at });
  return { result: { id, v: 1 }, label: 'مسودة جرد جديدة: ' + w.name + ' · ' + c.date + ' · ' + fmt(Object.keys(lines).length) + ' صنف' };
}
// lines: {itemId: [what the screen had, the new number]}, null = not counted. Only changed numbers are sent.
function mergeLines(c, sent, names) {
  const ids = [], clash = [];
  c.lines = { ...(c.lines || {}) };
  for (const [id, p] of Object.entries(isPlain(sent) ? sent : {})) {
    if (!LINE_ID.test(id) || !Array.isArray(p)) continue;
    const cur = id in c.lines ? num(c.lines[id]) : null, from = p[0] == null ? null : num(p[0]), to = p[1] == null ? null : qty(p[1], 'الكميات', { zero: true });
    if (cur === to) continue;
    if (cur !== from) { clash.push([id, cur]); continue; }
    if (to == null) delete c.lines[id]; else c.lines[id] = to;
    ids.push(id);
  }
  return { ids, clash, names };
}
async function clashText(tx, clash, org) {
  const t = [];
  for (const [id, cur] of clash.slice(0, 4)) { const i = await tx.get('items', id); t.push('«' + (i && org0(i) === org ? full(i) : 'صنف') + '» بقى ' + (cur == null ? 'من غير رقم' : fmt(cur))); }
  return t.join('، ') + (clash.length > 4 ? ' و' + fmt(clash.length - 4) + ' كمان' : '');
}
async function countSave(tx, user, d) {
  mustBe(user, ...STAFF);
  const { c, w, org } = await getDraft(tx, user, d.id), m = mergeLines(c, d.lines);
  if (m.clash.length) throw stale('محصلش حفظ: فيه أرقام في الجرد ده اتغيّرت من شاشة تانية: ' + (await clashText(tx, m.clash, org)) + '. راجعها واحفظ تاني.', { clash: Object.fromEntries(m.clash) });
  if (m.ids.length) touch(tx, c, m.ids, d.ages);
  for (const [k, f] of [['reviewed', (x) => !!x], ['keep', (x) => !!x], ['nopair', (x) => !!x], ['replies', (x) => text(x, 300)]]) if (isPlain(d[k])) c[k] = { ...(c[k] || {}), ...cleanMap(d[k], f) };
  // «Reviewed» comes with a number or a choice. Alone, on a line without a number, it answers nothing: the line still waits.
  for (const id of Object.keys(c.flags || {})) if (c.reviewed?.[id] && !(id in (c.lines || {})) && c.keep?.[id] == null) delete c.reviewed[id];
  if (m.ids.length) await saveLog(tx, user, d.id, w?.name || '');
  return { result: { v: num(c.v) }, quiet: true };
}
// The page saves a draft every few seconds. In the log, one person's saves in a row on one draft are one line.
async function saveLog(tx, user, id, wh) {
  const now = tx.changes().slice(0, 600), label = (ch) => 'تعديل ' + fmt(Object.keys(ch.find((x) => x.id === id)?.d?.lines?.sub || {}).length) + ' رقم في مسودة جرد ' + wh;
  const { rows: [r] } = await tx.client.query("SELECT id, username, op, changes, at > now() - interval '30 minutes' AS fresh FROM audit WHERE collection = 'count' AND doc_id = $1 ORDER BY id DESC LIMIT 1", [id]);
  const a = r?.changes?.[0], b = now[0];
  if (r?.fresh && r.username === user.username && r.op === 'count.save' && r.changes.length === 1 && now.length === 1 && a.id === id && b.id === id && a.d && b.d) {
    for (const [k, y] of Object.entries(b.d)) {
      const x = a.d[k];
      if (x?.sub && y.sub) for (const [j, p] of Object.entries(y.sub)) x.sub[j] = [j in x.sub ? x.sub[j][0] : p[0], p[1]];
      else if (Array.isArray(x) && Array.isArray(y)) a.d[k] = [x[0], y[1]];
      else a.d[k] = y;
    }
    await tx.client.query('UPDATE audit SET at = now(), label = $2, changes = $3 WHERE id = $1', [r.id, label([a]), JSON.stringify([a])]);
  } else await logRow(tx.client, user.username, { c: 'count', id, op: 'count.save', label: label(now), changes: now });
}
// Names in the sheet that matched no item: sel = an item's id (remembered as another name for it), '+' = a new item, '-' = ignore.
// How much one of this unit is: طن -> 1000 kg, ملي -> 0.001 l; nothing for شيكارة, عدد
const unitAmt = (u) => (u ? szKey('1 ' + text(u, 20)).match(/^([\d.]+)(kg|l)$/) : null);
// Which line of the draft this is: by its number, and for a draft from before the numbers by what it says.
const lineNo = (list, x) => (list || []).findIndex((e) => (x.n == null || e.n == null || e.n === x.n) && e.name === x.name && String(e.size || '') === String(x.size || '') && num(e.qty) === num(x.qty) && String(e.bad || '') === String(x.bad || ''));
async function countMatch(tx, user, d) {
  mustBe(user, ...STAFF);
  const { c, w, org } = await getDraft(tx, user, d.id), m = mergeLines(c, d.lines);
  if (m.clash.length) throw stale('محصلش حفظ: فيه أرقام في الجرد ده اتغيّرت من شاشة تانية: ' + (await clashText(tx, m.clash, org)) + '.', { clash: Object.fromEntries(m.clash) });
  const dec = Array.isArray(d.dec) ? d.dec.slice(0, 2000) : [], type = org === 'orki' ? c.wh : text(d.type, 20) || 'pest';
  if (org === 'gw' && !GW_TYPES.has(type)) throw bad('اختار التصنيف.');
  const items = await tx.find('items', "coalesce(data->>'org','orki') = $2", [org]), ids = [...m.ids];
  const fresh = [], asFile = {};
  let made = 0, linked = 0, skipped = 0, back = 0;
  c.flags = { ...(c.flags || {}) }; c.reviewed = { ...(c.reviewed || {}) };
  const codes = nextCodes(type, w, dec.filter((x) => x?.sel === '+').length, items.map((i) => ({ id: i.id, type: i.data.type, code: i.data.code })), org);
  for (const x of dec) {
    if (!isPlain(x) || !isPlain(x.x)) continue;
    if (x.sel === '<') { // a line that was ignored comes back to the list, at its own place
      const k = lineNo(c.ignored, x.x);
      if (k < 0) throw stale('«' + text(x.x.name, 60) + '» اترجّع خلاص من شاشة تانية.');
      const [{ by, ...e }] = c.ignored.splice(k, 1), to = (c.extra || []).findIndex((y) => num(y.n) > num(e.n));
      c.extra = [...(c.extra || [])]; c.extra.splice(to < 0 || e.n == null ? c.extra.length : to, 0, e); back++; continue;
    }
    const at = lineNo(c.extra, x.x);
    if (at < 0) throw stale('«' + text(x.x.name, 60) + '» اتراجع من شاشة تانية. محصلش حفظ، افتح الجرد تاني.');
    const [e] = c.extra.splice(at, 1);
    if (x.sel === '-') { skipped++; c.ignored = [...(c.ignored || []), { ...e, by: user.name || user.username }].slice(-500); continue; }
    let id = x.sel;
    const alias = text(x.alias, 200);
    if (id === '+') {
      const name = enD(text(x.name || e.suggest || e.name, 120)), size = enD(text(x.size ?? e.size ?? '', 30));
      if (!name) throw bad('فيه صنف جديد من غير اسم.');
      const twin = twinOf(items, type, name, size, org);
      if (twin) {
        id = twin.id;
        // made a moment ago with another unit, and the page didn't know: 3 طن must not be added as 3 كجم
        const a = unitAmt(x.qu), b = unitAmt(twin.data.unit);
        if (a && b && a[2] === b[2] && a[1] !== b[1] && num(x.qty)) throw stale('محصلش حفظ: «' + full(twin.data) + '» اتضاف دلوقتي ووحدته «' + twin.data.unit + '»، والسطر ده بـ«' + text(x.qu, 20) + '». دوس تاني والعدد هيتحوّل لوحده.');
      }
      else {
        const now = tx.tick(), it = { org, name, size, code: codes[made] || '', barcode: '', type, unit: text(x.unit || e.unit, 20) || (org === 'orki' && c.wh !== 'raw' ? 'عدد' : 'كجم'), min: 0, ...(user.role === 'admin' ? { cost: 0 } : {}), stock: {}, createdAt: now, updatedAt: now };
        if (alias && x.renamed) it.aliases = [alias];
        id = tx.add('items', it); items.push({ id, data: it }); fresh.push({ id, ...it }); made++;
      }
    } else {
      const i = items.find((y) => y.id === id);
      if (!i || i.data.archived || (org === 'orki' && i.data.type !== c.wh)) throw missing('الصنف اللي اخترته مش موجود في المخزن ده.');
      if (alias && !(i.data.aliases || []).some((a) => aKey(a) === aKey(alias))) i.data.aliases = [...(i.data.aliases || []), alias];
      linked++;
    }
    const q = qty(x.qty ?? (e.bad ? null : e.qty), 'كمية «' + e.name + '»', { zero: true });
    if (!e.bad && (q === num(e.qty) || x.same === true)) asFile[id] = num(c.lineAt?.[id]); // the sheet's own number: it was counted before the sheet was read, not now
    else delete asFile[id];
    if (id in c.lines) { c.lines[id] = r3(num(c.lines[id]) + q); c.flags[id] = text('متكرر: اتجمع مع سطر تاني لنفس الصنف («' + e.name + '»)' + (x.flag ? ' · ' + x.flag : ''), 300); delete c.reviewed[id]; }
    else { c.lines[id] = q; c.reviewed[id] = true; if (x.flag) c.flags[id] = text(x.flag, 300); }
    ids.push(id);
  }
  const start = touch(tx, c, ids, d.ages);
  for (const id of Object.keys(asFile)) c.lineAt[id] = asFile[id] || start;
  return { result: { v: num(c.v), made, linked, skipped, back, count: { ...c, id: d.id }, items: fresh }, label: 'مراجعة أسماء في جرد ' + (w?.name || '') + ': ' + [linked ? fmt(linked) + ' ربط' : '', made ? fmt(made) + ' صنف جديد' : '', skipped ? fmt(skipped) + ' تجاهل' : '', back ? fmt(back) + ' رجع بعد التجاهل' : ''].filter(Boolean).join(' · ') };
}
// Movements that happened after an item was counted: dated after the stocktake, or the same day and saved after the number.
// Other stocktakes don't count: this one replaces them.
async function laterMoves(tx, c, itemIds) {
  const out = {}, start = num(c.startAt) || num(c.at);
  const rows = await tx.find('moves', "data->>'date' >= $2 AND (data->>'wh' = $3 OR data->>'to' = $3)", [c.date, c.wh]);
  for (const { data: m } of rows) {
    if ((m.kind === 'adj' && !m.manual) || (itemIds && !itemIds.has(m.itemId))) continue;
    if (m.date > c.date || num(m.at) > num(c.lineAt?.[m.itemId] || start)) out[m.itemId] = r3((out[m.itemId] || 0) + effectIn(m, c.wh));
  }
  for (const k of Object.keys(out)) if (Math.abs(out[k]) < EPS) delete out[k];
  return out;
}
async function countCheck(tx, user, d) {
  const c = await tx.get('counts', d.id);
  const w = c && await tx.get('warehouses', c.wh);
  if (!c || !sees(user, orgAt(user, w, c))) throw missing('مسودة الجرد دي اتحذفت من شاشة تانية.');
  mustWh(user, c.wh);
  return { result: { v: num(c.v), status: c.status, later: c.status === 'draft' ? await laterMoves(tx, c) : {} }, quiet: true };
}
async function countApply(tx, user, d) {
  mustBe(user, ...HEADS);
  const { c, w, org } = await getDraft(tx, user, d.id);
  if (!w || w.archived) throw missing('مخزن الجرد ده اتحذف.');
  if (num(d.v) !== num(c.v)) throw stale('محصلش اعتماد: فيه أرقام في الجرد ده اتغيّرت من شاشة تانية بعد ما فتحته. راجعها واعتمد تاني.', { v: num(c.v) });
  // seen: the numbers that were on the screen when it was asked. A save made on top of a newer draft has the right version and not all its numbers.
  if (isPlain(d.seen)) {
    const L = c.lines || {}, k = Object.keys(L);
    if (Object.keys(d.seen).length !== k.length || k.some((id) => !(id in d.seen) || Math.abs(num(L[id]) - num(d.seen[id])) > EPS)) throw stale('محصلش اعتماد: فيه أرقام في الجرد ده اتغيّرت من شاشة تانية. راجعها واعتمد تاني.', { v: num(c.v) });
  }
  const items = (await tx.find('items', "coalesce(data->>'org','orki') = $2 AND data->>'archived' IS DISTINCT FROM 'true'", [org]));
  // Counted, and then the item was deleted: its number would go nowhere
  const lost = [];
  for (const id of Object.keys(c.lines || {})) if (num(c.lines[id]) > EPS && !items.some((i) => i.id === id)) { const i = await tx.get('items', id); if (i) lost.push([id, org0(i) === org ? i : { name: 'صنف من الشركة التانية' }]); }
  const conv = lost.find(([, i]) => i.convTo);
  if (conv) throw bad('محصلش اعتماد: وحدة «' + full(conv[1]) + '» اتغيّرت بعد ما اتعدّ ' + fmt(c.lines[conv[0]]) + ' ' + (conv[1].unit || '') + '. دوس «اعتماد» تاني والعدد هيتنقل للوحدة الجديدة.');
  if (lost.length) throw bad('محصلش اعتماد: «' + full(lost[0][1]) + '» اتحذف من الأصناف وعدده في الجرد ده ' + fmt(c.lines[lost[0][0]]) + (lost.length > 1 ? '، ومعاه ' + fmt(lost.length - 1) + ' كمان' : '') + '. دوس «اعتماد» تاني والبرنامج هيسألك ترجّعه.');
  // Another stocktake of this warehouse was approved after this one was counted, and the question didn't say so
  if (Array.isArray(d.newer)) {
    const nw = (await tx.find('counts', "data->>'status' = 'applied' AND data->>'wh' = $2 AND data->>'date' >= $3", [c.wh, c.date])).filter((x) => x.id !== d.id && (x.data.date > c.date || num(x.data.appliedAt) > (num(c.startAt) || num(c.at))));
    if (nw.some((x) => !d.newer.includes(x.id))) throw stale('محصلش اعتماد: فيه جرد تاني لنفس المخزن اتعتمد بعد ما بدأت ده. دوس «اعتماد» تاني وراجع التنبيه.', { newer: nw.map((x) => ({ id: x.id, date: x.data.date })) });
  }
  const later = await laterMoves(tx, c), lines = { ...(c.lines || {}) }, gone = {}, system = {}, after = {};
  const mine = items.filter((i) => i.id in lines || org !== 'orki' || i.data.type === c.wh);
  if (!mine.some((i) => i.id in lines)) throw bad('مفيش أصناف متعدّة.');
  // Its number in the file couldn't be read, and nobody wrote the right one: it isn't «finished».
  const no = mine.filter((i) => c.flags?.[i.id] && !c.reviewed?.[i.id] && !(i.id in lines) && c.keep?.[i.id] == null);
  if (no.length) throw bad('محصلش اعتماد: العدد في الملف مش مفهوم أو اتمسح لـ' + no.slice(0, 4).map((i) => '«' + full(i.data) + '»').join('، ') + (no.length > 4 ? ' و' + fmt(no.length - 4) + ' كمان' : '') + '. اكتب العدد الصح، أو اختار «سيبه برصيده».');
  // Not in the sheet but had a balance when it was counted: it is out of stock, unless the user chose to leave it.
  for (const i of mine) if (!(i.id in lines) && !(c.keep || {})[i.id] && stockOf(i.data, c.wh) - num(later[i.id]) > EPS) { lines[i.id] = 0; gone[i.id] = true; }
  // The items to be emptied are the ones the question named, not only as many
  const same = Array.isArray(d.goneIds) ? d.goneIds.length === Object.keys(gone).length && d.goneIds.every((id) => gone[id]) : d.gone == null || num(d.gone) === Object.keys(gone).length;
  if (!same) throw stale('محصلش اعتماد: الأرصدة أو الاختيارات اتغيّرت وانت بتأكد. راجع الجرد واعتمد تاني.');
  // Movements after the count change the balance the question promised
  const moved = isPlain(d.later) && mine.find((i) => i.id in lines && Math.abs(num(later[i.id]) - num(d.later[i.id])) > EPS);
  if (moved) throw stale('محصلش اعتماد: اتسجلت حركة على «' + full(moved.data) + '» بعد العدّ ومكانتش في السؤال. دوس «اعتماد» تاني وراجع الرقم.', { later });
  let n = 0, value = 0;
  for (const i of mine) {
    if (!(i.id in lines)) continue;
    const cur = stockOf(i.data, c.wh), l = num(later[i.id]), sys = r3(cur - l), q = r3(num(lines[i.id]) - sys);
    system[i.id] = sys; if (l) after[i.id] = l;
    if (Math.abs(q) < EPS) continue;
    const to = r3(cur + q);
    if (to < -EPS) throw bad('مينفعش الاعتماد: «' + full(i.data) + '» اتعدّ ' + fmt(lines[i.id]) + ' واتصرف منه بعد العدّ ' + fmt(-l) + '. راجع الرقم.');
    n++; value += q * num(i.data.cost);
    setStock(i.data, c.wh, to); i.data.updatedAt = tx.tick();
    tx.add('moves', { itemId: i.id, name: i.data.name, kind: 'adj', wh: c.wh, qty: q, costBefore: num(i.data.cost), date: c.date, at: tx.tick(), ref: 'جرد ' + c.date, note: (gone[i.id] ? 'مش موجود في الجرد' : 'فعلي ' + lines[i.id]) + ' · نظام ' + sys + (l ? ' · وبعد العدّ ' + (l > 0 ? '+' : '') + l : ''), countId: d.id });
  }
  Object.assign(c, { status: 'applied', lines, system, gone, appliedAt: tx.tick(), appliedBy: user.name || user.username, summary: { items: n, value: Math.round(value), gone: Object.keys(gone).length }, v: num(c.v) + 1, ...(Object.keys(after).length ? { after } : {}) });
  return { result: { items: n, gone: Object.keys(gone).length, after: Object.keys(after).length }, label: 'اعتماد جرد ' + w.name + ' · ' + c.date + ': ' + fmt(n) + ' تسوية' + (Object.keys(gone).length ? ' · ' + fmt(Object.keys(gone).length) + ' صنف اتصفّر' : '') };
}
async function countDelete(tx, user, d) {
  mustBe(user, ...STAFF);
  const { c, w } = await getDraft(tx, user, d.id);
  tx.del('counts', d.id);
  // A stocktake that came by the link goes back to the list it came from.
  let back = 0;
  for (const x of await tx.find('inbox', "data->>'count' = $2 AND data->>'status' = 'done'", [d.id])) { x.data.status = 'new'; for (const k of ['count', 'doneBy', 'doneAt']) delete x.data[k]; back++; }
  return { result: { back }, label: 'حذف مسودة جرد: ' + (w?.name || '') + ' · ' + c.date + (back ? ' · رجع في «جرد وصل من اللينك»' : '') };
}
// A line of an approved stocktake that belonged to no item becomes a new item, with its number as the opening balance. Once only.
async function countLine(tx, user, d) {
  mustBe(user, ...HEADS);
  const c = await tx.get('counts', d.id);
  if (!c || !sees(user, orgAt(user, await tx.get('warehouses', c.wh), c))) throw missing('الجرد ده مش موجود.');
  const w = await getWh(tx, c.wh), org = org0(w);
  mustWh(user, c.wh);
  if (c.status !== 'applied') throw bad('الجرد ده لسه متعتمدش. ضيف الصنف من خطوات المراجعة.');
  const e = (d.from === 'ignored' ? c.ignored : c.extra)?.[d.ix], x = isPlain(d.x) ? d.x : {};
  if (!e || e.name !== x.name || String(e.size || '') !== String(x.size || '') || num(e.qty) !== num(x.qty)) throw stale('السطر ده اتغيّر من شاشة تانية. افتح الجرد تاني.');
  if (e.done) throw stale('السطر ده اتضاف قبل كده' + (e.done.by ? ' (' + e.done.by + ')' : '') + '. محصلش حفظ.');
  const q = qty(e.qty, 'الكمية'), name = enD(text(d.name || e.suggest || e.name, 120)), size = enD(text(e.size, 30)), type = org === 'orki' ? c.wh : text(d.type, 20);
  if (!name) throw bad('اكتب اسم الصنف.');
  await checkType(tx, org, type);
  const items = await tx.find('items', "coalesce(data->>'org','orki') = $2", [org]), twin = twinOf(items, type, name, size, org);
  if (twin) throw new OpError(409, 'exists', '«' + full(twin.data) + '» موجود عندك فعلاً ورصيده ' + fmt(stockOf(twin.data, c.wh)) + '. محصلش حفظ. لو الكمية ناقصة، عدّلها من «تعديل الرصيد» في كارت الصنف.', { itemId: twin.id });
  const now = tx.tick(), [code] = nextCodes(type, w, 1, items.map((i) => ({ id: i.id, type: i.data.type, code: i.data.code })), org);
  const it = { org, name, size, code: code || '', barcode: '', type, unit: text(e.unit, 20) || (org === 'orki' && c.wh !== 'raw' ? 'عدد' : 'كجم'), min: 0, ...(user.role === 'admin' ? { cost: 0 } : {}), stock: { [c.wh]: q }, createdAt: now, updatedAt: now };
  if (akey(e.name, e.size) !== akey(name, size)) it.aliases = [text(e.name + '|' + (e.size || ''), 200)];
  const id = tx.add('items', it);
  tx.add('moves', { itemId: id, name, kind: 'open', wh: c.wh, qty: q, date: c.date, at: tx.tick(), ref: '', note: 'من سطر مدخلش جرد ' + c.date });
  e.done = { item: id, by: user.name || user.username, at: now };
  return { result: { id, name, size, qty: q }, label: 'صنف جديد من سطر في جرد ' + w.name + ' · ' + c.date + ': ' + full(it) + ' · رصيد أول المدة ' + fmt(q) };
}
// Whose sheet is this? Each row belongs to the warehouse of its hidden id, or else of its name and size.
//   rows: [[id, name, size]]. Answers only when most of the rows are another warehouse's and few are this one's.
async function countWhere(tx, user, d) {
  mustBe(user, ...STAFF);
  const w = await getWh(tx, d.wh, null, user), org = org0(w), his = new Set(orgsOf(user));
  mustWh(user, d.wh);
  const whs = new Map((await tx.find('warehouses')).filter((x) => !x.data.archived).map((x) => [x.id, x.data])), here = org === 'gw' ? 'gw' : d.wh;
  const { rows: items } = await tx.client.query("SELECT id, data->>'org' AS org, data->>'type' AS type, data->>'name' AS name, data->>'size' AS size, data->>'pkgSize' AS \"pkgSize\", data->>'pkgUnit' AS \"pkgUnit\", data->>'archived' = 'true' AS archived, data->'aliases' AS aliases FROM docs WHERE collection = 'items'");
  const byId = new Map(), exact = new Map(), names = new Map(), put = (m, k, b) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(b); };
  for (const i of items) {
    const b = i.org === 'gw' ? 'gw' : i.type;
    if (!his.has(b === 'gw' ? 'gw' : 'orki') || (b !== 'gw' && !whs.has(b))) continue;
    byId.set(i.id, { b, name: cmpN(i.name) });
    if (i.archived) continue;
    put(names, cmpN(i.name), b); put(exact, akey(i.name, sizeOf(i)), b); if (sizeOf(i)) put(exact, akey(i.name + ' ' + sizeOf(i), ''), b);
    for (const a of i.aliases || []) put(exact, aKey(a), b);
  }
  const hits = {}; let n = 0;
  for (const r of (Array.isArray(d.rows) ? d.rows : []).slice(0, 5000)) {
    if (!Array.isArray(r)) continue;
    const [id, name, size] = r.map((x) => text(x, 160)), i = byId.get(id), k = cmpN(name), at = new Set();
    if (!k && !i) continue;
    n++;
    if (i && (!k || k === i.name)) at.add(i.b);
    else {
      const h = szKey(size) ? null : szIn(name);
      for (const m of [exact.get(akey(name, size)), h && exact.get(akey(h.base, h.size)), !szKey(size) && names.get(k)]) for (const b of m || []) at.add(b);
      if (names.get(k)?.has(here) || (h && names.get(cmpN(h.base))?.has(here))) at.add(here); // same name, another size: still this warehouse's
    }
    for (const b of at) hits[b] = (hits[b] || 0) + 1;
  }
  const mine = hits[here] || 0, [b, k] = Object.entries(hits).filter(([x]) => x !== here).sort((x, y) => y[1] - x[1])[0] || [];
  const other = b && k * 2 > n && mine * 2 <= k ? { id: b === 'gw' ? '' : b, name: b === 'gw' ? 'جولدن ويف' : whs.get(b).name, hits: k, may: b !== 'gw' && org !== 'gw' && (keeperWarehouses(user)?.has(b) ?? true) } : null;
  return { result: { n, mine, other }, quiet: true };
}
// Forgets a name that stocktake files used for an item. From then on that name is asked about again.
async function itemAlias(tx, user, d) {
  mustBe(user, ...STAFF);
  const i = await getItem(tx, user, d.id);
  if (org0(i) === 'orki') mustWh(user, i.type);
  const a = String(d.drop ?? '');
  if (!(i.aliases || []).includes(a)) throw stale('الاسم ده اتشال من شاشة تانية.');
  i.aliases = i.aliases.filter((x) => x !== a);
  return { result: { id: d.id, aliases: i.aliases }, label: 'شيل اسم محفوظ من «' + full(i) + '»: ' + a.replace('|', ' ').trim() };
}

// ---------- company details, printed on Golden Wave's invoices ----------
const CO = { name: 60, line: 80, phone: 60, address: 120, tax: 40, reg: 40, foot: 200, logo: 80 };
async function companySave(tx, user, d) {
  mustBe(user, 'admin');
  const f = Object.fromEntries(Object.entries(CO).map(([k, max]) => [k, text(d[k], max)]));
  if (!f.name) throw bad('اكتب اسم الشركة.');
  const cur = await tx.get('settings', 'gw');
  if (f.logo && f.logo !== cur?.logo && !(await mayUse(tx.client, user, f.logo))) throw missing('الصورة مش موجودة.');
  if (cur) Object.assign(cur, f, { updatedAt: tx.tick() });
  else tx.put('settings', 'gw', { ...f, updatedAt: tx.tick() });
  return { label: 'تعديل بيانات الشركة في الفواتير' };
}

// ---------- warehouses ----------
const whKey = (s) => spaces(s).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase();
async function whOp(tx, user, d, what) {
  mustBe(user, ...HEADS);
  const all = await tx.find('warehouses');
  const cur = what === 'add' ? null : all.find((w) => w.id === d.id);
  if (what !== 'add' && (!cur || !sees(user, org0(cur.data)))) throw missing('المخزن ده مش موجود.');
  const org = cur ? org0(cur.data) : d.org === 'gw' ? 'gw' : 'orki';
  mustOrg(user, org);
  if (what === 'add' || what === 'rename') {
    const name = text(d.name, 50);
    if (!name) throw bad('اكتب اسم المخزن.');
    if (all.some((w) => w.id !== d.id && !w.data.archived && org0(w.data) === org && whKey(w.data.name) === whKey(name))) throw bad('فيه مخزن بنفس الاسم.');
    if (cur) { const was = cur.data.name; cur.data.name = name; return { label: 'تغيير اسم مخزن: ' + was + ' بقى ' + name }; }
    const held = org === 'gw' && d.held;
    const id = tx.add('warehouses', { name, org, ...(held ? { kind: 'held', holder: text(d.holder, 60), phone: text(d.phone, 40) } : {}), order: Math.max(0, ...all.filter((w) => org0(w.data) === org).map((w) => num(w.data.order))) + 1 });
    return { result: { id }, label: (held ? 'مكان أمانة جديد: ' : 'مخزن جديد: ') + name };
  }
  if (what === 'restore') { cur.data.archived = false; return { label: 'رجوع مخزن محذوف: ' + cur.data.name }; }
  const { rows } = await tx.client.query("SELECT data->>'name' AS n, data->>'archived' AS a, data->>'type' AS t, coalesce((data->'stock'->>$1)::numeric, 0) AS q FROM docs WHERE collection = 'items' AND (coalesce((data->'stock'->>$1)::numeric, 0) <> 0 OR data->>'type' = $1)", [d.id]);
  if (rows.some((r) => Math.abs(Number(r.q)) > EPS)) throw bad('المخزن عليه رصيد، مينفعش يتحذف.');
  if (org === 'orki' && rows.some((r) => r.t === d.id && r.a !== 'true')) throw bad('فيه أصناف تصنيفها «' + cur.data.name + '». غيّر تصنيفها أو احذفها الأول.');
  for (const c of await tx.find('counts', "data->>'wh' = $2 AND data->>'status' = 'draft'", [d.id])) tx.del('counts', c.id);
  cur.data.archived = true;
  return { label: 'حذف مخزن: ' + cur.data.name };
}

const OPS = {
  'count.where': countWhere, 'count.line': countLine, 'item.alias': itemAlias,
  'item.save': itemSave, 'item.archive': itemArchive, 'item.restore': itemRestore, 'item.costs': itemCosts,
  'stock.fix': stockFix, 'move.add': moveAdd, 'move.undo': moveUndo,
  'doc.save': docSave, 'doc.void': docVoid, 'party.save': partySave, 'party.merge': partyMerge, 'pay.add': payAdd, 'pay.void': payVoid, 'pay.cheque': payCheque,
  'count.add': countAdd, 'count.save': countSave, 'count.match': countMatch, 'count.apply': countApply, 'count.delete': countDelete, 'count.check': countCheck,
  'company.save': companySave,
  'wh.add': (t, u, d) => whOp(t, u, d, 'add'), 'wh.rename': (t, u, d) => whOp(t, u, d, 'rename'), 'wh.archive': (t, u, d) => whOp(t, u, d, 'archive'), 'wh.restore': (t, u, d) => whOp(t, u, d, 'restore'),
};
const READS = new Set(['count.check', 'count.where']);
// Golden Wave's own actions: refused before anything is read.
const GW_OPS = new Set(['doc.save', 'doc.void', 'party.save', 'party.merge', 'pay.add', 'pay.void', 'pay.cheque', 'company.save']);
const OP_ID = /^[A-Za-z0-9_-]{8,60}$/;
const hashOf = (op, data) => crypto.createHash('sha256').update(JSON.stringify([op, data])).digest('hex');

// Runs one action. The same opId again (a second press, or a reply that got lost) returns the first
// result without doing anything twice. Returns {result, touched}.
export async function runOp(user, { op, opId, data, late }) {
  const fn = Object.hasOwn(OPS, op) ? OPS[op] : null;
  if (!fn || !isPlain(data)) throw bad('طلب غير صالح.');
  const read = READS.has(op);
  if (!read) {
    if (user.previewing) throw denied(PREVIEW_REFUSAL);
    if (typeof opId !== 'string' || !OP_ID.test(opId)) throw bad('طلب غير صالح.');
  }
  if (GW_OPS.has(op)) { mustBe(user, 'admin'); mustOrg(user, 'gw'); }
  return inTx(async (tx) => {
    tx.late = Math.min(864e5, Math.max(0, Number(late) || 0));
    if (!read) {
      const { rows } = await tx.client.query('SELECT username, hash, result FROM ops WHERE id = $1', [opId]);
      if (rows[0]) {
        if (rows[0].username !== user.username || rows[0].hash !== hashOf(op, data)) throw new OpError(409, 'op_reused', 'العملية دي اتقفلت. دوس حفظ تاني.');
        return { result: { ...rows[0].result, repeat: true }, touched: new Set() };
      }
    }
    const out = await fn(tx, user, data), result = out.result || {};
    if (read) return { result, touched: new Set() };
    if (HOOK.cost) await HOOK.cost(tx, user);
    const changes = tx.changes(), touched = await tx.flush(user.username), orgs = await orgsTouched(tx);
    if (changes.length && !out.quiet) await logRow(tx.client, user.username, { c: op.split('.')[0], id: String(result.id || data.id || data.itemId || '*').slice(0, 80), op, label: out.label, changes: changes.slice(0, 600), opId });
    await tx.client.query('INSERT INTO ops (id, username, name, hash, result) VALUES ($1,$2,$3,$4,$5)', [opId, user.username, op, hashOf(op, data), JSON.stringify(result)]);
    return { result, touched, orgs };
  });
}
// The companies whose records the action changed: only their people are told to read again.
async function orgsTouched(tx) {
  const { rows } = await tx.client.query("SELECT id, data->>'org' AS org FROM docs WHERE collection = 'warehouses'"), wo = Object.fromEntries(rows.map((r) => [r.id, r.org || 'orki']));
  return new Set(tx.dirty().flatMap((r) => [r.before, r.data].filter(Boolean).map((d) => orgOf(r.c, d, wo))));
}
// Did an action whose reply got lost really finish? If not, it is closed so that it can't arrive late.
export async function settleOp(user, opId) {
  if (typeof opId !== 'string' || !OP_ID.test(opId)) throw bad('طلب غير صالح.');
  return inTx(async (tx) => {
    const { rows } = await tx.client.query('SELECT username, hash, result FROM ops WHERE id = $1', [opId]);
    if (rows[0]) return { done: rows[0].username === user.username && rows[0].hash !== 'closed', result: rows[0].username === user.username ? rows[0].result : null };
    await tx.client.query("INSERT INTO ops (id, username, name, hash, result) VALUES ($1,$2,'settle','closed','{}')", [opId, user.username]);
    return { done: false };
  });
}
