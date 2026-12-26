// The one-time Excel files: last year beside this year, the customers of the year with their items, the months of the reps, and
// the profit of the reps. Like the PDF reports, whatever a file says about its own totals is added up again, and what doesn't
// agree stops the approval. Money is in piasters.
import { key, latin, egp, period, statement, Checks as Lines } from './read.js';

const MONTHS = ['يناير', 'فبراير', 'مارس', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'اغسطس', 'سبتمبر', 'اكتوبر', 'نوفمبر', 'ديسمبر'];
const T = (v) => (v == null ? '' : String(v).normalize('NFKC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()), K = (v) => key(T(v));
const isN = (v) => typeof v === 'number' && Number.isFinite(v), P = (v) => (isN(v) ? Math.round(v * 100) : 0), Q = (v) => (isN(v) ? Math.round(v * 1000) / 1000 : 0);
const mon = (s) => { const k = K(s); const i = MONTHS.findIndex((m) => k === m || k === 'ل' + m); return i < 0 ? 0 : i + 1; };
const last = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(), iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
// «يناير – نوفمبر 2026», «1 يناير – 23 ديسمبر 2026», «(يناير – نوفمبر) خارجي 2026» -> the first period with a year after its two months
export function spans(s) {
  const t = latin(T(s)).replace(/[أإآ]/g, 'ا'), M = `(?:ل)?(${MONTHS.join('|')})`, out = [], re = new RegExp(`(?:(?<!\\d)(\\d{1,2})\\s+)?${M}\\s*(?:[–—-]|الى|لحد|حتى)\\s*(?:(\\d{1,2})\\s+)?${M}([^\\d]{0,30})(20\\d\\d)`, 'g');
  for (const m of t.matchAll(re)) { const a = mon(m[2]), b = mon(m[4]), y = +m[6]; if (a <= b) out.push({ from: iso(y, a, +(m[1] || 1)), to: iso(y, b, +(m[3] || last(y, b))) }); }
  return out;
}
class Checks { constructor() { this.errors = []; } bad(code, msg) { if (this.errors.length < 200) this.errors.push({ code, msg }); } same(what, sum, said) { if (sum !== said) this.bad('total', `${what}: مجموع السطور ${egp(sum)} والمكتوب في الملف ${egp(said)} (الفرق ${egp(Math.abs(sum - said))})`); } }
const head = (rows, want) => rows.findIndex((r) => want.every((w) => r.some((c) => K(c) === K(w)))), at = (r, w) => r.findIndex((c) => K(c) === K(w));
const top = (rows, n = 6) => rows.slice(0, n).flat().map(T).filter(Boolean).join(' ');

// ---------- the items of last year beside this year ----------
function compare(sheets, ck) {
  const s = sheets.find((x) => x.rows.slice(0, 12).some((r) => K(r[0]) === K('المنتج') && r.some((c) => /^قيمة 20\d\d$/.test(T(c))))); if (!s) return null;
  const h = s.rows.findIndex((r) => K(r[0]) === K('المنتج')), H = s.rows[h], ys = H.map((c) => /^قيمة (20\d\d)$/.exec(latin(T(c)))?.[1]).filter(Boolean).map(Number).sort(), [ya, yb] = ys;
  const c = (w) => at(H, w), C = { qa: c('كمية ' + ya), a: c('قيمة ' + ya), qb: c('كمية ' + yb), b: c('قيمة ' + yb), grp: c('القسم') }, sp = spans(top(s.rows.slice(0, h)));
  const pb = sp.find((x) => x.to.startsWith(String(yb))), pa = sp.find((x) => x.to.startsWith(String(ya))), lines = []; let total = null;
  for (const r of s.rows.slice(h + 1)) {
    const n = T(r[0]); if (!n) continue;
    if (K(n) === K('الإجمالي')) { total = r; break; }
    lines.push({ name: n, grp: T(r[C.grp]).split('/').map(T).filter((x) => x && !/^(Inventory|Assembly)$/i.test(x)).join(' › ').replace(/^Parts$/, 'متنوع'), qa: Q(r[C.qa]), a: P(r[C.a]), qb: Q(r[C.qb]), b: P(r[C.b]) });
  }
  const sum = (k) => lines.reduce((n, l) => n + l[k], 0);
  if (!pa || !pb) ck.bad('date', 'الفترة مش مكتوبة في أول الملف'); if (!lines.length) ck.bad('row', 'الملف مفيهوش أصناف');
  if (!total) ck.bad('end', 'سطر «الإجمالي» مش موجود'); else { ck.same(`إجمالي ${ya}`, sum('a'), P(total[C.a])); ck.same(`إجمالي ${yb}`, sum('b'), P(total[C.b])); }
  return { kind: 'cmp', title: T(s.rows[0]?.[0]) || s.name, from: pb?.from, to: pb?.to, before: pa || null, lines, total: sum('b'), was: sum('a') };
}

// ---------- the customers of the year, each with his items ----------
const ADJ = [[/^خصم\s*نسب/, 'pct'], [/^خصم/, 'disc'], [/^عروض\s*الشحن/, 'shipoffer'], [/^مصروف(ات)?\s*(ال)?شحن/, 'ship'], [/^عينات/, 'sample'], [/^بونص/, 'bonus']];
function customers(sheets, ck) {
  const ix = sheets.find((s) => head(s.rows.slice(0, 12), ['اسم العميل', 'المندوب', 'إجمالي المبيعات']) >= 0); if (!ix) return null;
  const h = head(ix.rows, ['اسم العميل', 'المندوب', 'إجمالي المبيعات']), H = ix.rows[h], C = { n: at(H, 'م'), name: at(H, 'اسم العميل'), rep: at(H, 'المندوب'), grp: at(H, 'المجموعة'), sum: at(H, 'إجمالي المبيعات') }, sp = spans(top(ix.rows.slice(0, h)))[0];
  const list = ix.rows.slice(h + 1).filter((r) => isN(r[C.n])), end = ix.rows.slice(h + 1).find((r) => !isN(r[C.n]) && r.some((c) => /^(ال)?إجمالي/.test(T(c)))), lines = []; let all = 0;
  // the sheet of a customer carries his number at the end of its name
  const pages = new Map(sheets.filter((s) => s !== ix).map((s) => [/(\d{3,6})$/.exec(latin(T(s.name)))?.[1], s]).filter((x) => x[0]).map(([n, s]) => [+n, s]));
  for (const r of list) {
    const no = r[C.n], name = T(r[C.name]), who = { no, name, rep: T(r[C.rep]), grp: T(r[C.grp]) }, s = pages.get(no), said = P(r[C.sum]); let part = '', sum = 0; const got = { items: 0, adj: 0 }; all += said;
    if (!s) { ck.bad('sheet', `«${name}»: صفحته مش موجودة في الملف`); continue; }
    if (!s.rows.slice(0, 6).some((x) => x.some((c) => K(c) === K(name)))) { ck.bad('sheet', `«${name}»: الصفحة رقم ${no} باسم عميل تاني`); continue; }
    for (const x of s.rows) {
      const a = T(x[0]), b = T(x[1]), v = P(x[3]);
      if (/^الأصناف/.test(a)) part = 'items'; else if (/^تسويات/.test(a)) part = 'adj'; else if (/^إجمالي حسب الكلاس/.test(a)) { part = ''; break; } // that part says the same total again
      else if (part && /^إجمالي/.test(b)) { ck.same(`«${name}» ${b}`, got[part], v); part = ''; }
      else if (part && isN(x[0]) && b) { got[part] += v; sum += v; if (part === 'items') lines.push({ ...who, item: b, qty: Q(x[2]), v }); else lines.push({ ...who, adj: (ADJ.find(([re]) => re.test(b)) || [])[1] || 'other', item: b, v }); }
    }
    ck.same(`«${name}»`, sum, said);
  }
  if (!sp) ck.bad('date', 'الفترة مش مكتوبة في أول الملف'); if (!list.length) ck.bad('row', 'الملف مفيهوش عملاء');
  if (!end) ck.bad('end', 'سطر الإجمالي مش موجود في صفحة العملاء'); else ck.same('إجمالي العملاء', all, P(end[C.sum]));
  return { kind: 'cust', title: 'مبيعات العملاء بالأصناف', from: sp?.from, to: sp?.to, lines, total: all, customers: list.length };
}

// ---------- sales and collection of every rep, month by month ----------
function months(sheets, ck) {
  const of = sheets.filter((s) => s.rows.some((r) => r.filter((c) => mon(c)).length >= 2) && s.rows.some((r) => r.filter((c) => K(c) === K('تحصيل')).length >= 2 && r.some((c) => K(c) === K('مبيعات')))); if (!of.length) return null;
  const lines = []; let from, to, total = 0;
  for (const s of of) {
    const hm = s.rows.findIndex((r) => r.filter((c) => mon(c)).length >= 2), hk = s.rows.findIndex((r) => r.filter((c) => K(c) === K('تحصيل')).length >= 2), text = top(s.rows.slice(0, hm)), y = +(/20\d\d/.exec(latin(text))?.[0] || 0), tele = /ت[يى]?ل[يى]\s*[سز][يى]لز/.test(text + ' ' + s.name), names = s.rows[hm], kinds = s.rows[hk], cols = [];
    let m = 0, sumCol = false; for (let c = 0; c < Math.max(names.length, kinds.length); c++) { if (mon(names[c])) { m = mon(names[c]); sumCol = false; } else if (/^[اإ]جمالي/.test(T(names[c]))) sumCol = true; const k = K(kinds[c]) === K('تحصيل') ? 'pay' : K(kinds[c]) === K('مبيعات') ? 'sales' : null; if (k && (m || sumCol)) cols.push({ c, m: sumCol ? 0 : m, k }); }
    const ms = cols.map((x) => x.m).filter(Boolean), nameCol = names.findIndex((c) => K(c) === K('الاسم'));
    if (!y || !ms.length || nameCol < 0) { ck.bad('date', `صفحة «${s.name}»: السنة أو الشهور مش واضحة`); continue; }
    const f = iso(y, Math.min(...ms), 1), t = iso(y, Math.max(...ms), last(y, Math.max(...ms))); from = !from || f < from ? f : from; to = !to || t > to ? t : to;
    const all = cols.map(() => 0); let foot = null;
    for (const r of s.rows.slice(hk + 1)) {
      if (r.some((c) => /^[اإ]?ل?[اإ]جمالي/.test(T(c)))) { foot = r; break; }
      const name = T(r[nameCol]); if (!name) continue;
      const path = T(r[0]).split(':').map(T), full = path.length > 2 ? path[1].replace(/^\d+\s*/, '') : name, per = { pay: 0, sales: 0 }; // the class path has the full name
      cols.forEach((x, i) => { const v = P(r[x.c]); all[i] += v; if (x.m) { per[x.k] += v; lines.push({ rep: full, tele, y, m: x.m, k: x.k, v }); if (x.k === 'sales') total += v; } else if (isN(r[x.c])) ck.same(`«${full}» إجمالي ${x.k === 'pay' ? 'التحصيل' : 'المبيعات'}`, per[x.k], v); });
    }
    if (!foot) ck.bad('end', `صفحة «${s.name}»: سطر الإجمالي مش موجود`); else cols.forEach((x, i) => ck.same(`صفحة «${s.name}» ${x.m ? MONTHS[x.m - 1] : 'الإجمالي'} ${x.k === 'pay' ? 'تحصيل' : 'مبيعات'}`, all[i], P(foot[x.c])));
  }
  return { kind: 'month', title: 'مبيعات وتحصيل المندوبين بالشهر', from, to, lines, total };
}

// ---------- the profit of the reps ----------
const ROW = [[/^إجمالي (ال)?مبيعات/, 'sales'], [/^إجمالي تكلفة المبيعات \(/, 'cogs'], [/^مجمل الربح/, 'gross'], [/^إجمالي المصاريف \(/, 'exp'], [/^صافي الإيرادات الأخرى/, 'other'], [/^صافي الربح \(/, 'net']], COMM = /^عمولات رجال البيع/, PAY = /^مرتبات (رجال البيع|ادار)/;
function profit(sheets, ck) {
  const s = sheets.find((x) => x.rows.some((r) => K(r[0]) === K('البند')) && x.rows.some((r) => /^صافي الربح \(/.test(T(r[0])))); if (!s) return null;
  const h = s.rows.findIndex((r) => K(r[0]) === K('البند')), H = s.rows[h], sp = sheets.flatMap((x) => spans(top(x.rows, 3)))[0], one = K(H[1]) === K('المبلغ');
  const title = sheets.map((x) => T(x.rows[0]?.[0])).find((t) => /^ربحية/.test(t)) || '', who = one ? [{ name: /^ربحية\s+(.+?)\s*[—–-]/.exec(title)?.[1] || '', c: 1 }] : H.map((c, i) => ({ name: T(c), c: i })).slice(1).filter((x) => x.name && !/^الإجمالي/.test(x.name)), foot = one ? -1 : H.findIndex((c) => /^الإجمالي/.test(T(c)));
  const lines = who.map((w) => ({ rep: w.name, sales: 0, cogs: 0, gross: 0, exp: 0, other: 0, net: 0, comm: 0, wage: 0 })), seen = new Set();
  for (const r of s.rows.slice(h + 1)) {
    const n = T(r[0]), k = (ROW.find(([re]) => re.test(n)) || [])[1] || (COMM.test(n) ? 'comm' : PAY.test(n) ? 'wage' : null); if (!k || (k === 'cogs' && seen.has(k))) continue; seen.add(k);
    who.forEach((w, i) => { lines[i][k] += P(r[w.c]); }); if (foot > 0 && isN(r[foot])) ck.same(n, who.reduce((m, w) => m + P(r[w.c]), 0), P(r[foot]));
  }
  for (const k of ['sales', 'cogs', 'gross', 'exp', 'net']) if (!seen.has(k)) ck.bad('row', 'سطر ناقص في الملف: ' + { sales: 'إجمالي المبيعات', cogs: 'إجمالي تكلفة المبيعات', gross: 'مجمل الربح', exp: 'إجمالي المصاريف', net: 'صافي الربح' }[k]);
  for (const l of lines) { if (!l.rep) ck.bad('name', 'اسم المندوب مش مكتوب في الملف'); if (Math.abs(l.sales - l.cogs - l.gross) > 2) ck.bad('total', `«${l.rep}»: المبيعات − التكلفة مش بتساوي مجمل الربح`); if (Math.abs(l.gross - l.exp + l.other - l.net) > 2) ck.bad('total', `«${l.rep}»: مجمل الربح − المصاريف مش بيساوي صافي الربح`); }
  if (!sp) ck.bad('date', 'الفترة مش مكتوبة في أول الملف');
  return { kind: 'prof', title: title || 'ربحية المندوبين', from: sp?.from, to: sp?.to, lines, total: lines.reduce((n, l) => n + l.sales, 0) };
}

// ---------- the company's statements from QuickBooks, a column for every month (or quarter, or year) ----------
// Every column is a statement of its own, and is added up like the printed one. The columns of a whole that is only the others
// together («TOTAL»), and of changes and percentages, are left out.
const FIRST = { 'Ordinary Income/Expense': 'pnl', ASSETS: 'bs', 'OPERATING ACTIVITIES': 'cf' }, TITLE = { pnl: 'Profit & Loss', bs: 'Balance Sheet', cf: 'Statement of Cash Flows' };
function colSpan(v) {
  const s = latin(T(v)), m = /^([A-Za-z]{3,9})\.? ?'?(\d\d|20\d\d)$/.exec(s); if (/^20\d\d$/.test(s)) return { from: s + '-01-01', to: s + '-12-31' }; if (!/^[A-Za-z]{3}/.test(s) || /[%$]/.test(s)) return null;
  return period(m ? `${m[1]} ${m[2].length === 2 ? '20' + m[2] : m[2]}` : s); // «Jan 22» is a month here, not a day
}
function books(sheets) {
  for (const s of sheets) {
    const f = s.rows.findIndex((r) => r.some((c) => FIRST[T(c)])); if (f < 0 || f > 15) continue;
    const st = FIRST[T(s.rows[f].find((c) => FIRST[T(c)]))], nums = new Set(); for (const r of s.rows.slice(f)) r.forEach((c, i) => { if (isN(c)) nums.add(i); });
    const h = s.rows.slice(0, f).findLastIndex((r) => r.some((c, i) => nums.has(i) && colSpan(c))), H = h < 0 ? [] : s.rows[h], seen = new Set(), cols = H.map((c, i) => ({ i, p: nums.has(i) ? colSpan(c) : null })).filter((x) => x.p && !seen.has(x.p.from + x.p.to) && seen.add(x.p.from + x.p.to));
    if (!cols.length) { const ck = new Checks(); ck.bad('date', 'القايمة مش مكتوب فوق أرقامها أنهي شهر أو سنة'); return [{ kind: 'statement', st, title: TITLE[st], company: '', printed: null, at: '', first: 1, last: 1, asOf: null, lines: [], total: 0, said: {}, errors: ck.errors }]; }
    const left = Math.min(...nums), company = s.rows.slice(0, Math.max(0, h)).flat().map(T).find((t) => t && !/Profit|Balance|Cash Flow|Basis|^\d|[AP]M$/i.test(t) && !period(t)) || '', rows = s.rows.slice(f).map((r) => { const i = r.findIndex((c, k) => k < left && typeof c === 'string' && T(c)); return i < 0 ? null : { x: i * 10, s: T(r[i]), r, some: r.some((c, k) => k >= left && isN(c)) }; }).filter(Boolean);
    return cols.map(({ i, p }) => {
      const ck = new Lines(), body = rows.map((o) => ({ c: [{ s: o.s, x: o.x, r: o.x + 5, w: 5 }, ...(o.some ? [{ s: (Math.round((isN(o.r[i]) ? o.r[i] : 0) * 100) / 100 || 0).toFixed(2), x: 900, r: 950, w: 50 }] : [])] })), r = statement({ title: TITLE[st], pages: [{ body }] }, ck);
      return { kind: 'statement', cols: true, title: TITLE[st], company, printed: null, at: '', first: 1, last: 1, ...(st === 'bs' ? { asOf: p.to } : { from: p.from, to: p.to }), ...r, lines: r.lines.filter((l) => l.v), errors: ck.errors };
    }).filter((r) => r.lines.length || r.errors.length);
  }
  return null;
}

// ---------- a list of costs: a name and a cost in every row (the size may be in a column of its own) ----------
const COL = { name: /^(ال)?(صنف|منتج)$|^اسم(ال)?(صنف|منتج)$|^الاصناف$|^المنتجات$|^(item|product)(name)?$/, cost: /^(ال)?تكلفه(ال)?(جديده|وحده|عبوه|قطعه|حاليه|صنف|منتج)?$|^سعرالتكلفه$|^(unit)?cost$/, fresh: /^(ال)?تكلفه(ال)?جديده$/, size: /^(ال)?(حجم|مقاس|عبوه)$|^حجمالعبوه$|^size$/, id: /^المعرف$/ };
function costList(sheets, ck) {
  for (const s of sheets) {
    const find = (r, re) => r.findIndex((c) => typeof c === 'string' && re.test(K(c))), h = s.rows.slice(0, 15).findIndex((r) => find(r, COL.name) >= 0 && find(r, COL.cost) >= 0); if (h < 0) continue;
    const H = s.rows[h], n = find(H, COL.name), f = find(H, COL.fresh), c = f >= 0 ? f : find(H, COL.cost), z = find(H, COL.size), d = find(H, COL.id), lines = [];
    s.rows.slice(h + 1).forEach((r, i) => {
      const name = T(r[n]), raw = r[c], t = latin(T(raw)).replace(/٫/g, '.').replace(/[,٬\s]|جنيه|ج\.?م?$/g, ''); if (!name || !t) return; const v = isN(raw) ? raw : /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
      if (!(v > 0 && v <= 1e7)) { if (v !== 0) ck.bad('cost', `«${name}»: التكلفة مكتوبة «${T(raw)}»`); return; } // a zero is a cost not known yet
      lines.push({ name, size: z < 0 ? '' : T(r[z]), id: d < 0 ? '' : T(r[d]), v: Math.round(v * 1000) / 1000 });
    });
    if (lines.length || ck.errors.length) return { kind: 'clist', title: 'قايمة تكاليف', lines, total: 0 };
  }
  return null;
}

export function readSheets(sheets) {
  const st = books(sheets); if (st) return st;
  for (const read of [customers, compare, months, profit, costList]) { const ck = new Checks(), r = read(sheets, ck); if (r) return [{ company: '', printed: null, at: '', first: 1, last: 1, ...r, errors: ck.errors }]; }
  return [];
}
