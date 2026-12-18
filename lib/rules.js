// Who may read and write what.
//   admin  : everything, both companies.
//   keeper : (أمين مخزن) Orkim only. Reads items, warehouses, counts, moves.
//            Writes stocktake drafts, and items without touching stock or cost.
//            Cannot approve a stocktake (status 'applied').
//   viewer : (متابع) reads everything, writes nothing.

export const COLLECTIONS = ['warehouses', 'items', 'moves', 'counts', 'invoices', 'purchases', 'parties', 'payments'];
const GW_ONLY = new Set(['invoices', 'purchases', 'parties', 'payments']);
const KEEPER_READ = new Set(['warehouses', 'items', 'counts', 'moves']);

// Which company a document belongs to. whOrg maps warehouse id -> org.
export function orgOf(collection, d, whOrg) {
  if (!d) return 'orki';
  if (GW_ONLY.has(collection)) return 'gw';
  if (collection === 'items' || collection === 'warehouses') return d.org || 'orki';
  if (collection === 'counts') return d.org || whOrg[d.wh] || 'orki';
  if (collection === 'moves') return whOrg[d.wh] || whOrg[d.to] || d.org || 'orki';
  return 'orki';
}

export function canRead(user, collection, d, whOrg) {
  if (user.role === 'admin' || user.role === 'viewer') return true;
  if (user.role === 'keeper') return KEEPER_READ.has(collection) && orgOf(collection, d, whOrg) === 'orki';
  return false;
}

export function canReadCollection(user, collection) {
  if (user.role === 'keeper') return KEEPER_READ.has(collection);
  return true;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const allZero = (stock) => Object.values(stock || {}).every((v) => !Number(v));

// before/after are the document data (null when absent). Returns an Arabic reason when refused.
export function writeRefusal(user, collection, before, after, whOrg) {
  if (user.role === 'admin') return null;
  if (user.role === 'viewer') return 'حساب المتابعة للقراية بس.';
  if (user.role !== 'keeper') return 'مش مسموح.';
  const docs = [before, after].filter(Boolean);
  if (docs.some((d) => orgOf(collection, d, whOrg) !== 'orki')) return 'أمين المخزن بيشتغل على مخازن أوركيم بس.';
  if (collection === 'counts') {
    if (before && before.status === 'applied') return 'الجرد ده معتمد، ومينفعش يتعدّل.';
    if (after && after.status === 'applied') return 'اعتماد الجرد للمدير بس.';
    return null;
  }
  if (collection === 'items') {
    if (before && after && (!same(before.stock, after.stock) || !same(before.cost, after.cost))) return 'تعديل الرصيد أو التكلفة للمدير بس.';
    if (!before && after && (!allZero(after.stock) || Number(after.cost))) return 'الصنف الجديد بيتضاف من غير رصيد ولا تكلفة.';
    if (before && !after) return 'حذف الأصناف للمدير بس.';
    return null;
  }
  return 'العملية دي للمدير بس.';
}
