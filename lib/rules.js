// Who may read and write what.
//   admin      مدير عام      : everything, both companies, users and backups.
//   wh_manager مدير مخازن    : Orkim, all warehouses: stocktakes (and approving them), manual balance
//                               changes, items and costs, warehouses. No Golden Wave.
//   keeper     أمين مخزن     : Orkim, only the warehouses in scope.warehouses (none listed = all Orkim):
//                               sees items and balances (without costs), uploads and reviews stocktakes,
//                               adds items from a stocktake. Cannot approve, change balances or costs.
//   accountant محاسب         : Golden Wave: invoices, purchases, payments, cheques, customers,
//                               suppliers, items, reports. No Orkim.
//   viewer     متابع         : reads the companies in scope.orgs (none listed = both), writes nothing.

export const COLLECTIONS = ['warehouses', 'items', 'moves', 'counts', 'invoices', 'purchases', 'parties', 'payments'];
export const ROLES = ['admin', 'wh_manager', 'keeper', 'accountant', 'viewer'];
export const ROLE_NAMES = { admin: 'مدير عام', wh_manager: 'مدير مخازن', keeper: 'أمين مخزن', accountant: 'محاسب', viewer: 'متابع' };
const GW_ONLY = new Set(['invoices', 'purchases', 'parties', 'payments']);
const STOCK_COLS = new Set(['warehouses', 'items', 'counts', 'moves']);

// Which company a document belongs to. whOrg maps warehouse id -> org.
export function orgOf(collection, d, whOrg) {
  if (!d) return 'orki';
  if (GW_ONLY.has(collection)) return 'gw';
  if (collection === 'items' || collection === 'warehouses') return d.org || 'orki';
  if (collection === 'counts') return d.org || whOrg[d.wh] || 'orki';
  if (collection === 'moves') return whOrg[d.wh] || whOrg[d.to] || d.org || 'orki';
  return 'orki';
}

// The companies a user works in.
export function orgsOf(user) {
  switch (user.role) {
    case 'admin': return ['orki', 'gw'];
    case 'wh_manager': case 'keeper': return ['orki'];
    case 'accountant': return ['gw'];
    case 'viewer': {
      const o = (user.scope?.orgs || []).filter((x) => x === 'orki' || x === 'gw');
      return o.length ? o : ['orki', 'gw'];
    }
    default: return [];
  }
}

// For a storekeeper: the Orkim warehouses he works in (null = all of them).
export function keeperWarehouses(user) {
  const w = user.role === 'keeper' ? user.scope?.warehouses : null;
  return Array.isArray(w) && w.length ? new Set(w) : null;
}

// Is this document inside the storekeeper's warehouses?
function inKeeperScope(user, collection, d, id) {
  const ws = keeperWarehouses(user);
  if (!ws || !d) return true;
  if (collection === 'warehouses') return ws.has(id);
  if (collection === 'items') return ws.has(d.type) || Object.keys(d.stock || {}).some((k) => ws.has(k) && Number(d.stock[k]));
  if (collection === 'counts') return ws.has(d.wh);
  if (collection === 'moves') return ws.has(d.wh) || ws.has(d.to);
  return false;
}

export function canReadCollection(user, collection) {
  if (user.role === 'keeper' || user.role === 'wh_manager') return STOCK_COLS.has(collection);
  return true;
}

export function canRead(user, collection, d, whOrg, id) {
  if (user.role === 'admin') return true;
  if (!canReadCollection(user, collection)) return false;
  if (!orgsOf(user).includes(orgOf(collection, d, whOrg))) return false;
  if (user.role === 'keeper') return inKeeperScope(user, collection, d, id);
  return true;
}

// What a user may not see inside a document he can read (storekeepers don't see costs).
export function redact(user, collection, d) {
  if (user.role !== 'keeper' || !d) return d;
  if (collection === 'items' || collection === 'moves') {
    const { cost, costBefore, price, ...rest } = d;
    return rest;
  }
  if (collection === 'counts' && d.summary) {
    const { value, ...summary } = d.summary;
    return { ...d, summary };
  }
  return d;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const allZero = (stock) => Object.values(stock || {}).every((v) => !Number(v));

// before/after are the document data (null when absent). Returns an Arabic reason when refused.
export function writeRefusal(user, collection, before, after, whOrg, id) {
  if (user.role === 'admin') return null;
  if (user.role === 'viewer') return 'حساب المتابعة للقراية بس.';
  const docs = [before, after].filter(Boolean);
  if (user.role === 'accountant') {
    if (docs.some((d) => orgOf(collection, d, whOrg) !== 'gw')) return 'المحاسب بيشتغل على جولدن ويف بس.';
    return null;
  }
  if (user.role === 'wh_manager') {
    if (!STOCK_COLS.has(collection)) return 'العملية دي مش من شغل المخازن.';
    if (docs.some((d) => orgOf(collection, d, whOrg) !== 'orki')) return 'مدير المخازن بيشتغل على مخازن أوركيم بس.';
    return null;
  }
  if (user.role !== 'keeper') return 'مش مسموح.';
  if (docs.some((d) => orgOf(collection, d, whOrg) !== 'orki')) return 'أمين المخزن بيشتغل على مخازن أوركيم بس.';
  if (docs.some((d) => !inKeeperScope(user, collection, d, id))) return 'المخزن ده مش من المخازن المسؤول عنها.';
  if (collection === 'counts') {
    if (before && before.status === 'applied') return 'الجرد ده معتمد، ومينفعش يتعدّل.';
    if (after && after.status === 'applied') return 'اعتماد الجرد لمدير المخازن أو المدير العام.';
    return null;
  }
  if (collection === 'items') {
    if (before && after && (!same(before.stock, after.stock) || !same(before.cost, after.cost))) return 'تعديل الرصيد أو التكلفة لمدير المخازن أو المدير العام.';
    if (!before && after && (!allZero(after.stock) || Number(after.cost))) return 'الصنف الجديد بيتضاف من غير رصيد ولا تكلفة.';
    if (before && !after) return 'حذف الأصناف لمدير المخازن أو المدير العام.';
    return null;
  }
  return 'العملية دي لمدير المخازن أو المدير العام.';
}

// The users that may read photos and run stocktake photo reading.
export const mayUpload = (user) => ['admin', 'wh_manager', 'keeper', 'accountant'].includes(user.role);
export const mayReadPhotos = (user) => ['admin', 'wh_manager', 'keeper'].includes(user.role);
