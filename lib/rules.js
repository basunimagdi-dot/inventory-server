// Who may read and write what.
//   admin      مدير عام   : everything, both companies, users and backups. The only one who sees
//                            prices and costs, and the only one who works on Golden Wave.
//                            With one company in scope.companies he is the general manager of that company
//                            alone: nothing of the other one, and no users page, backups or log,
//                            because those hold both companies.
//   wh_manager مدير مخازن : Orkim, all warehouses: stocktakes (and approving them), manual balance
//                            changes, items and warehouses. No prices or costs.
//   keeper     أمين مخزن  : Orkim, only the warehouses in scope.warehouses (none listed = all Orkim):
//                            sees items and balances, uploads and reviews stocktakes, adds items from a
//                            stocktake. Cannot approve or change balances. No prices or costs.
//   viewer     متابع      : reads Orkim quantities, writes nothing. No prices or costs.
// inbox: stocktakes sent through an upload link (no sign-in). Only the server creates them;
//   the general manager, the warehouse manager and the storekeepers of that warehouse turn them
//   into a draft or set them aside.

export const COLLECTIONS = ['warehouses', 'items', 'moves', 'counts', 'invoices', 'purchases', 'parties', 'payments', 'inbox', 'settings'];
export const ROLES = ['admin', 'wh_manager', 'keeper', 'viewer'];
export const ROLE_NAMES = { admin: 'مدير عام', wh_manager: 'مدير مخازن', keeper: 'أمين مخزن', viewer: 'متابع' };
const GW_ONLY = new Set(['invoices', 'purchases', 'parties', 'payments', 'settings']);
const STOCK_COLS = new Set(['warehouses', 'items', 'counts', 'moves', 'inbox']);

// Which company a document belongs to. whOrg maps warehouse id -> org.
export function orgOf(collection, d, whOrg) {
  if (!d) return 'orki';
  if (GW_ONLY.has(collection)) return 'gw';
  if (collection === 'items' || collection === 'warehouses') return d.org || 'orki';
  // the warehouse decides, not what is written in the stocktake itself
  if (collection === 'counts') return whOrg[d.wh] || d.org || 'orki';
  if (collection === 'inbox') return whOrg[d.wh] || 'orki';
  if (collection === 'moves') return whOrg[d.wh] || whOrg[d.to] || d.org || 'orki';
  return 'orki';
}

export const ORGS = ['orki', 'gw'];
// The companies a user works in. scope.companies narrows a general manager to one of them; without it he has both.
// (scope.orgs, which some early accounts still carry, never limited a general manager and isn't read.)
// The other roles work on Orkim alone, whatever their scope says, until the owner decides what an employee
// of Golden Wave may do.
export function orgsOf(user) {
  switch (user.role) {
    case 'admin': return Array.isArray(user.scope?.companies) ? ORGS.filter((o) => user.scope.companies.includes(o)) : ORGS;
    case 'wh_manager': case 'keeper': case 'viewer': return ['orki'];
    default: return [];
  }
}
// The general manager of both companies: the only one for users, upload links, backups and the log.
export const isOwner = (user) => user.role === 'admin' && orgsOf(user).length === ORGS.length;
export const notYours = (user) => (orgsOf(user).includes('gw') ? 'حسابك بيشتغل على جولدن ويف بس.' : 'حسابك بيشتغل على مخازن أوركيم بس.');
export const roleName = (user) => (ROLE_NAMES[user.role] || '') + (user.role === 'admin' && !isOwner(user) ? (orgsOf(user)[0] === 'gw' ? ' لجولدن ويف بس' : ' لأوركيم بس') : '');
// «التحليل المالي»: Orkim's, and for now for the owner of the program alone: the first account, the one made when it was
// installed (user.first, see userFromRequest). No other general manager, until the owner decides who else sees it.
// Not while he looks at the app as someone else.
export const mayFinance = (user) => user.first === true && user.role === 'admin' && !user.previewing && orgsOf(user).includes('orki');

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
  if (GW_ONLY.has(collection)) return user.role === 'admin' && orgsOf(user).includes('gw');
  return STOCK_COLS.has(collection);
}

export function canRead(user, collection, d, whOrg, id) {
  if (isOwner(user)) return true;
  if (!canReadCollection(user, collection)) return false;
  // A movement or stocktake of a warehouse that is gone for good, and doesn't say whose it is: it can't be told
  // which company it belongs to, so the general manager of one company doesn't see it.
  if (user.role === 'admin' && (collection === 'moves' || collection === 'counts' || collection === 'inbox') && !(whOrg[d?.wh] || whOrg[d?.to] || d?.org)) return false;
  if (collection === 'inbox' && user.role === 'viewer') return false;
  if (!orgsOf(user).includes(orgOf(collection, d, whOrg))) return false;
  if (user.role === 'keeper') return inKeeperScope(user, collection, d, id);
  return true;
}

// Prices and costs are for the general manager only.
const HIDDEN = ['cost', 'costBefore', 'price', 'costLog'];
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
// before/after are the document data (null when absent). Returns an Arabic reason when refused.
export const PREVIEW_REFUSAL = 'ده وضع المعاينة، ومفيش أي حاجة بتتحفظ فيه. ارجع لحسابك علشان تعدّل.';
// Everything that touches a balance, a cost or money is one of the actions in ops.js. What is left to
// write directly: an item's picture and selling price, and setting aside a stocktake that came by link.
const ITEM_EDITABLE = new Set(['photo', 'price', 'updatedAt']);
export const OLD_PAGE = 'الصفحة المفتوحة عندك نسخة قديمة، فمحصلش حفظ. اعمل تحديث للصفحة وجرّب تاني.';
const onlyChanged = (before, after, allowed) => [...new Set([...Object.keys(before), ...Object.keys(after)])].every((k) => allowed.has(k) || same(before[k], after[k]));
export function writeRefusal(user, collection, before, after, whOrg, id) {
  if (user.previewing) return PREVIEW_REFUSAL;
  if (user.role === 'viewer') return 'حساب المتابعة للقراية بس.';
  if (!['admin', 'wh_manager', 'keeper'].includes(user.role)) return 'مش مسموح.';
  if (collection !== 'items' && collection !== 'inbox') return OLD_PAGE;
  if (!before) return OLD_PAGE;
  if (!after) return collection === 'inbox' ? 'الجرد اللي وصل من اللينك بيتحوّل لمسودة أو يتشال، مش بيتمسح.' : OLD_PAGE;
  if (!onlyChanged(before, after, collection === 'items' ? ITEM_EDITABLE : INBOX_EDITABLE)) return OLD_PAGE;
  if ([before, after].some((d) => !orgsOf(user).includes(orgOf(collection, d, whOrg)))) return notYours(user);
  if (user.role === 'keeper' && !inKeeperScope(user, collection, before, id)) return 'المخزن ده مش من المخازن المسؤول عنها.';
  return null;
}

// The users that may read photos and run stocktake photo reading.
export const mayUpload = (user) => !user.previewing && ['admin', 'wh_manager', 'keeper'].includes(user.role);
export const mayReadPhotos = (user) => !user.previewing && ['admin', 'wh_manager', 'keeper'].includes(user.role);
