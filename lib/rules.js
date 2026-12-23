// Who may read and write what.
//   admin      مدير عام   : everything, both companies, users and backups. The only one who sees
//                            prices and costs, and the only one who works on Golden Wave.
//   wh_manager مدير مخازن : Orkim, all warehouses: stocktakes (and approving them), manual balance
//                            changes, items and warehouses. No prices or costs.
//   keeper     أمين مخزن  : Orkim, only the warehouses in scope.warehouses (none listed = all Orkim):
//                            sees items and balances, uploads and reviews stocktakes, adds items from a
//                            stocktake. Cannot approve or change balances. No prices or costs.
//   viewer     متابع      : reads Orkim quantities, writes nothing. No prices or costs.
// inbox: stocktakes sent through an upload link (no sign-in). Only the server creates them;
//   the general manager, the warehouse manager and the storekeepers of that warehouse turn them
//   into a draft or set them aside.

export const COLLECTIONS = ['warehouses', 'items', 'moves', 'counts', 'invoices', 'purchases', 'parties', 'payments', 'inbox'];
export const ROLES = ['admin', 'wh_manager', 'keeper', 'viewer'];
export const ROLE_NAMES = { admin: 'مدير عام', wh_manager: 'مدير مخازن', keeper: 'أمين مخزن', viewer: 'متابع' };
const GW_ONLY = new Set(['invoices', 'purchases', 'parties', 'payments']);
const STOCK_COLS = new Set(['warehouses', 'items', 'counts', 'moves', 'inbox']);

// Which company a document belongs to. whOrg maps warehouse id -> org.
export function orgOf(collection, d, whOrg) {
  if (!d) return 'orki';
  if (GW_ONLY.has(collection)) return 'gw';
  if (collection === 'items' || collection === 'warehouses') return d.org || 'orki';
  if (collection === 'counts') return d.org || whOrg[d.wh] || 'orki';
  if (collection === 'inbox') return whOrg[d.wh] || 'orki';
  if (collection === 'moves') return whOrg[d.wh] || whOrg[d.to] || d.org || 'orki';
  return 'orki';
}

// The companies a user works in.
export function orgsOf(user) {
  switch (user.role) {
    case 'admin': return ['orki', 'gw'];
    case 'wh_manager': case 'keeper': case 'viewer': return ['orki'];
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
  if (collection === 'counts' || collection === 'inbox') return ws.has(d.wh);
  if (collection === 'moves') return ws.has(d.wh) || ws.has(d.to);
  return false;
}

export function canReadCollection(user, collection) {
  if (user.role === 'admin') return true;
  return STOCK_COLS.has(collection);
}

export function canRead(user, collection, d, whOrg, id) {
  if (user.role === 'admin') return true;
  if (!canReadCollection(user, collection)) return false;
  if (collection === 'inbox' && user.role === 'viewer') return false;
  if (!orgsOf(user).includes(orgOf(collection, d, whOrg))) return false;
  if (user.role === 'keeper') return inKeeperScope(user, collection, d, id);
  return true;
}

// Prices and costs are for the general manager only.
const HIDDEN = ['cost', 'costBefore', 'price'];
export const HIDDEN_FIELDS = new Set([...HIDDEN, 'summary']);
export function redact(user, collection, d) {
  if (user.role === 'admin' || !d) return d;
  if (collection === 'items' || collection === 'moves') {
    const rest = { ...d };
    for (const k of HIDDEN) delete rest[k];
    return rest;
  }
  if (collection === 'counts' && d.summary) {
    const { value, ...summary } = d.summary;
    return { ...d, summary };
  }
  return d;
}

// For anyone but the general manager: ignore prices and costs he sends, and keep the stored ones.
export function protectHidden(user, collection, before, after) {
  if (user.role === 'admin' || !after || (collection !== 'items' && collection !== 'moves')) return after;
  const out = { ...after };
  for (const k of HIDDEN) {
    if (before && k in before) out[k] = before[k];
    else delete out[k];
  }
  return out;
}

const INBOX_EDITABLE = new Set(['status', 'count', 'doneBy', 'doneAt']);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const allZero = (stock) => Object.values(stock || {}).every((v) => !Number(v));

// before/after are the document data (null when absent). Returns an Arabic reason when refused.
export const PREVIEW_REFUSAL = 'ده وضع المعاينة، ومفيش أي حاجة بتتحفظ فيه. ارجع لحسابك علشان تعدّل.';
export function writeRefusal(user, collection, before, after, whOrg, id) {
  if (user.previewing) return PREVIEW_REFUSAL;
  if (user.role === 'admin') return null;
  if (user.role === 'viewer') return 'حساب المتابعة للقراية بس.';
  const docs = [before, after].filter(Boolean);
  if (collection === 'inbox') {
    if (!before || !after) return 'الجرد اللي وصل من اللينك بيتحوّل لمسودة أو يتشال، مش بيتمسح.';
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!INBOX_EDITABLE.has(k) && !same(before[k], after[k])) return 'مش مسموح.';
    }
    if (docs.some((d) => orgOf(collection, d, whOrg) !== 'orki')) return 'ده مش من مخازن أوركيم.';
    if (user.role === 'keeper' && !inKeeperScope(user, collection, before, id)) return 'المخزن ده مش من المخازن المسؤول عنها.';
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
    if (before && after && !same(before.stock, after.stock)) return 'تعديل الرصيد لمدير المخازن أو المدير العام.';
    if (!before && after && !allZero(after.stock)) return 'الصنف الجديد بيتضاف من غير رصيد.';
    if (before && (!after || (after.archived && !before.archived))) return 'حذف الأصناف لمدير المخازن أو المدير العام.';
    return null;
  }
  return 'العملية دي لمدير المخازن أو المدير العام.';
}

// The users that may read photos and run stocktake photo reading.
export const mayUpload = (user) => !user.previewing && ['admin', 'wh_manager', 'keeper'].includes(user.role);
export const mayReadPhotos = (user) => !user.previewing && ['admin', 'wh_manager', 'keeper'].includes(user.role);
