// Reads the reports QuickBooks Desktop prints to PDF. No file, database or page here: text pieces with their places on the
// page go in, checked reports come out. Everything the report itself says about its totals is recalculated, and what doesn't
// agree is an error that stops the approval. Money is kept in piasters (whole numbers).

// ---------- text ----------
const AR = /[\u0600-\u06ff]/, DIG = '٠١٢٣٤٥٦٧٨٩';
export const latin = (s) => String(s).replace(/[٠-٩]/g, (d) => DIG.indexOf(d));
// The pieces come as they are drawn: joined letters are taken apart, and brackets in an Arabic name are drawn mirrored.
const piece = (s) => { const t = s.normalize('NFKC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ''); return AR.test(t) ? t.replace(/[()]/g, (c) => (c === '(' ? ')' : '(')) : t; };
// One spelling for matching: kinds of alef, taa marbuta, final yaa, digits, spaces and signs.
export const key = (s) => latin(s).toLowerCase().replace(/[\u064b-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىئ]/g, 'ي').replace(/ؤ/g, 'و').replace(/[^\p{L}\p{N}%]/gu, '');
const bag = (s) => [...key(s)].sort().join('');
// The number of a sales rep sticks to the name, before or after it: «16 name» and «name16» are one.
export const segKey = (s) => {
  const k = key(s), a = /^(\d{1,3})(\D.*)$/.exec(k), b = a ? null : /^(.*\D)(\d{1,3})$/.exec(k);
  return a ? Number(a[1]) + '|' + a[2] : b ? Number(b[2]) + '|' + b[1] : k;
};
export const pathKey = (path) => path.map(segKey).join(':');
// Arabic cells are read from the right edge to the left.
const rtl = (cs) => [...cs].sort((a, b) => b.x - a.x).map((c) => c.s.trim()).join(' ').replace(/\s*:\s*/g, ':').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s+/g, ' ').trim();
const cutOff = (s) => ({ name: s.replace(/\s*\.\.\.\s*/g, ' ').replace(/\s+/g, ' ').trim(), cut: s.includes('...') });

// ---------- numbers, dates ----------
const NUM = /^-?[\d,]*\.?\d+%?$/;
const cents = (s) => Math.round(Number(s.replace(/[,%]/g, '')) * 100);
const plain = (s) => Number(s.replace(/[,%]/g, ''));
// Whose customer it is: the name after «customers» and the kind of reps («current reps», «tele sales»).
const GROUP = /^(العملاء|مندوبين.*|تل[يى]\s*سيلز)$/;
const bare = (s) => latin(s).replace(/^\s*\d{1,3}\s*|\s*\d{1,3}\s*$/g, '').trim();
const coded = (s) => /^\s*\d{1,3}(?!\d)|(^|\D)\d{1,3}\s*$/.test(latin(s));
export function repOf(path) {
  let i = 0;
  // a group is one of the known words, or a numbered name with numbered names under it
  while (i < path.length - 1 && (GROUP.test(bare(path[i])) || (i < path.length - 2 && coded(path[i]) && coded(path[i + 1])))) i++;
  return { group: path.slice(0, i).map(bare).filter((s) => !/^العملاء$/.test(s)).join(' › '), rep: bare(path[i] || ''), i };
}
export const egp = (c) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const iso = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
const DMY = /^(\d\d)\/(\d\d)\/(\d{4})$/;
const dmy = (s) => { const m = DMY.exec(s); return m && iso(+m[3], +m[2], +m[1]); };
const printedOn = (s) => { const m = /^(\d\d)\/(\d\d)\/(\d\d)$/.exec(s); return m && (iso(2000 + +m[3], +m[1], +m[2]) || iso(2000 + +m[3], +m[2], +m[1])); }; // month first, as QuickBooks prints it
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
// «December 17 - 24, 2026», «January through September 2026», «December 28, 2026 through January 3, 2027», «As of June 30, 2026», «Dec 24, 26»
export function period(s) {
  const T = [...String(s).matchAll(/([A-Za-z]{3,9})\.?|(\d{1,4})|(-|through)/gi)].map((m) => m[0].toLowerCase()).filter((t) => t !== 'as' && t !== 'of');
  const sides = [[], []]; let k = 0;
  for (const t of T) { if (t === '-' || t === 'through') k = 1; else sides[k].push(t); }
  if (!sides[0].length) return null;
  const read = (ts) => { const o = {}; for (const t of ts) { const m = MON[t.slice(0, 3)]; if (/^[a-z]/.test(t)) { if (!m) return null; o.m = m; } else if (t.length === 4) o.y = +t; else if (o.d === undefined && !(o.y === undefined && o.dSeen)) { o.d = +t; o.dSeen = true; } else o.y = 2000 + +t; } return o; };
  const a = read(sides[0]), b = k ? read(sides[1]) : null;
  if (!a || (k && !b)) return null;
  // «Dec 24, 26» and «Jan - Sep 26»: the last number is the year
  const last = b || a;
  if (last.y === undefined && last.d !== undefined && (last === a ? false : last.m !== undefined)) { last.y = 2000 + last.d; delete last.d; }
  const y = last.y ?? a.y; if (!y || !(a.m || last.m)) return null;
  const am = a.m, ay = a.y ?? y, bm = last.m ?? am;
  const from = iso(ay, am, a.d ?? 1), to = b ? iso(y, bm, last.d ?? lastDay(y, bm)) : iso(y, am, a.d ?? lastDay(y, am));
  return from && to && from <= to ? { from, to, day: !b && a.d !== undefined } : null;
}

// ---------- rows ----------
// pages: [[{s, x, y, w}]] -> rows from the top down, each with its pieces from left to right.
export function toRows(items) {
  const rows = [];
  for (const i of items) {
    if (!i.s?.trim()) continue;
    let r = rows.find((q) => Math.abs(q.y - i.y) < 2.5);
    if (!r) rows.push((r = { y: i.y, c: [] }));
    r.c.push({ x: i.x, w: i.w, r: i.x + i.w, s: piece(i.s).trim() });
  }
  rows.sort((a, b) => b.y - a.y); for (const r of rows) r.c.sort((a, b) => a.x - b.x);
  return rows;
}
const textOf = (r) => r.c.map((c) => c.s).join(' ');
const COLS = ['Type', 'Date', 'Num', 'Name', 'Memo', 'Item', 'Qty', 'Sales Price', 'Amount', 'Balance', 'Credit', 'Debit', '% of Sales', 'Avg Price', 'COGS', 'Avg COGS', 'Gross Margin', 'Gross Margin %'];

// The top of a page: company, title, dates, and the row with the names of the columns.
function topOf(rows) {
  const o = { company: '', title: '', printed: null, at: '', span: null, cols: null, body: rows, no: 0 };
  let n = 0;
  for (const r of rows) {
    const t = textOf(r), known = r.c.filter((c) => COLS.includes(c.s));
    if (known.length >= 3 && known.length >= r.c.length - 1) { o.cols = Object.fromEntries(known.map((c) => [c.s, c])); n = rows.indexOf(r) + 1; break; }
    if (n > 7) break;
    const left = r.c[0].s, rest = r.c.slice(1);
    if (/^\d{1,2}:\d\d [AP]M$/.test(left)) { o.at = left; o.company = rtl(rest); } else if (printedOn(left)) { o.printed = printedOn(left); o.title = rest.length ? rtl(rest) : ''; } else {
      const p = period(t.replace(/(Accrual|Cash) Basis/, '')); // a line with the dates
      if (p) { if (!o.span || p.day) { o.span ||= p; if (p.day) o.asOf = p.to; } o.spanText ||= t.replace(/(Accrual|Cash) Basis/, '').trim(); if (p.day) { n = rows.indexOf(r) + 1; o.dateCol = r.c.at(-1); break; } } else if (/^All Transactions$/.test(t)) o.all = true; else if (n > 3) break;
    }
    n = rows.indexOf(r) + 1;
  }
  o.body = rows.slice(n);
  const f = o.body.at(-1), m = f && /^Page (\d+)$/.exec(textOf(f));
  if (m) { o.no = +m[1]; o.body = o.body.slice(0, -1); }
  return o;
}
function kindOf(t) {
  const c = t.cols || {}, ti = t.title;
  if (c.Type && c.Item && c.Amount) return 'sales';
  if (c.Type && c.Credit && !c.Item) return 'pay';
  if (c.COGS && c.Qty && c.Amount) return 'cost';
  if (/Customer Balance Summary/i.test(ti)) return 'bal';
  if (/Vendor Balance Summary/i.test(ti)) return 'vendor';
  if (/Profit & Loss|Balance Sheet|Cash Flows/i.test(ti)) return 'statement';
  return null;
}

// ---------- names in a tree ----------
// Reports print a name above its rows and «Total name» under them. The open names are the path of what is between them.
const isTotal = (s) => /(^|\s)Total(\s|$)/.test(s);
const treeName = (cells) => { let s = AR.test(textOf({ c: cells })) ? rtl(cells) : cells.map((c) => c.s).join(' '); const total = isTotal(s), other = /(^|[\s-])Other(\s|$)/.test(s) && AR.test(s); if (total) s = s.replace(/(^|\s)Total(\s|$)/, ' '); if (other) s = s.replace(/\s*-?\s*Other\s*-?\s*/, ' '); return { ...cutOff(s), total, other }; };
const sameName = (open, t) => { const a = key(open.name), b = key(t.name); return a === b || bag(open.name) === bag(t.name) || (t.cut && b.length > 1 && (a.startsWith(b) || bag(a.slice(0, b.length)) === bag(b))); };

const near = (cols, names) => (cell) => { let best = null, d = 1e9; for (const n of names) { const h = cols[n]; if (!h) continue; const e = Math.abs(h.x + h.w - cell.r); if (e < d) { d = e; best = n; } } return best; };

export class Checks {
  constructor() { this.errors = []; }
  bad(code, msg, more = {}) { if (this.errors.length < 200) this.errors.push({ code, msg, ...more }); }
  same(what, sum, said) { if (sum !== said) this.bad('total', what + ': مجموع السطور ' + egp(sum) + ' والمكتوب في التقرير ' + egp(said) + ' (الفرق ' + egp(Math.abs(sum - said)) + ')'); }
}

const COL_AR = { Qty: 'الكمية', Amount: 'القيمة', COGS: 'التكلفة' };
// Reads a tree. onRow gets every row that isn't a name or a total; add(path, values) counts a row's values for all the open names.
function walk(R, ck, cols, valuesOf, onLeaf, onRow) {
  const open = [], zero = () => Object.fromEntries(cols.map((c) => [c, 0])), all = zero(); let total = null;
  const add = (v) => { for (const n of [...open.map((o) => o.sum), all]) for (const c of cols) n[c] += v[c] || 0; };
  for (const pg of R.pages) for (const row of pg.body) {
    const { names, vals } = valuesOf(row, pg);
    if (onRow && onRow(row, pg, open, add)) continue;
    if (total) { ck.bad('after', 'سطر بعد الإجمالي الأخير مش مفهوم: ' + textOf(row).slice(0, 80)); continue; }
    if (!names.length) { ck.bad('row', 'سطر من غير اسم: ' + textOf(row).slice(0, 80)); continue; }
    const plainText = names.map((c) => c.s).join(' ');
    if (plainText === 'TOTAL') { total = vals; for (const c of cols) if (vals[c] !== undefined) ck.same('الإجمالي الكلي' + (cols.length > 1 ? ' (' + (COL_AR[c] || c) + ')' : ''), all[c], vals[c]); continue; }
    const t = treeName(names);
    if (t.total) {
      const o = open.at(-1);
      if (!o || !sameName(o, t) || !!o.other !== t.other) { ck.bad('tree', 'إجمالي «' + t.name + '» مش راكب على المجموعة المفتوحة' + (o ? ' «' + o.name + '»' : '')); continue; }
      for (const c of cols) if (vals[c] !== undefined) ck.same('إجمالي «' + o.name + '»' + (cols.length > 1 ? ' (' + (COL_AR[c] || c) + ')' : ''), o.sum[c], vals[c]);
      open.pop(); continue;
    }
    if (Object.keys(vals).length) { if (!onLeaf) { ck.bad('row', 'سطر أرقامه مش مفهومة: ' + textOf(row).slice(0, 80)); continue; } add(vals); onLeaf(open.map((o) => o.name), t, vals, row); continue; }
    open.push({ ...t, sum: zero() });
  }
  if (open.length) ck.bad('open', 'التقرير خلص و«' + open.map((o) => o.name).join(' › ') + '» من غير إجمالي. ممكن تكون فيه صفحة ناقصة.');
  if (!total) ck.bad('end', 'التقرير مفيهوش الإجمالي الأخير (TOTAL). ممكن تكون فيه صفحة ناقصة.');
  return { all, total };
}

// ---------- each kind ----------
const ADJ = [[/^خصم\s*نسب/, 'pct'], [/^خصم/, 'disc'], [/^عروض\s*الشحن/, 'shipoffer'], [/^مصروفات\s*شحن/, 'ship'], [/^عينات/, 'sample'], [/^بونص/, 'bonus']];
export const adjOf = (item) => (ADJ.find(([re]) => re.test(String(item).trim())) || [])[1] || null;

function sales(R, ck) {
  const lines = []; let run = null, runOf = null;
  const NUMS = ['Qty', 'Sales Price', 'Amount', 'Balance'];
  const numbers = (row, cols) => { const edge = cols.Qty.r - 3, col = near(cols, NUMS), v = {}; for (const c of row.c) if (c.r >= edge && NUM.test(c.s)) v[col(c)] = c.s; return v; };
  // left edges that repeat in every row of the page: the second way to find where a column starts
  const edges = new Map();
  for (const pg of R.pages) { const D = pg.body.filter((r) => r.c.some((c) => DMY.test(c.s))), n = {}; for (const l of D) for (const x of new Set(l.c.map((c) => Math.round(c.x)))) n[x] = (n[x] || 0) + 1; edges.set(pg, Object.keys(n).map(Number).filter((x) => n[x] === D.length)); }
  const res = walk(R, ck, ['Qty', 'Amount'], (row, pg) => {
    const v = numbers(row, pg.cols), e = pg.cols.Qty.r - 3;
    return { names: row.c.filter((c) => !(c.r >= e && NUM.test(c.s))), vals: Object.fromEntries([['Qty', v.Qty && Math.round(plain(v.Qty) * 100)], ['Amount', v.Amount && cents(v.Amount)]].filter((x) => x[1] !== undefined)) };
  }, null, (row, pg, open, add) => {
    const di = row.c.findIndex((c) => DMY.test(c.s)); if (di < 1) return false;
    const type = row.c.slice(0, di).map((c) => c.s).join(' '), date = dmy(row.c[di].s), v = numbers(row, pg.cols), edge = pg.cols.Qty.r - 3;
    const T = row.c.slice(di + 1).filter((c) => !(c.r >= edge && NUM.test(c.s))), at = lines.length + 1, path = open.map((o) => o.name), other = !!open.at(-1)?.other;
    if (other) path.splice(-1, 1); // «name - Other» is under «name»
    const where = 'سطر ' + at + (path.length ? ' («' + path.at(-1) + '»)' : '');
    if (!/^(Invoice|Credit Memo|Sales Receipt|Statement Charge)$/.test(type)) ck.bad('type', where + ': نوع حركة مش معروف «' + type + '»');
    if (!date) ck.bad('date', where + ': تاريخ مش مظبوط ' + row.c[di].s);
    if (v.Amount === undefined) { ck.bad('num', where + ': من غير قيمة'); return true; }
    let no = ''; if (T.length && pg.cols.Num && /^[0-9A-Za-z][0-9A-Za-z\-/.]*$/.test(T[0].s) && T[0].r < pg.cols.Name.x + 2) no = T.shift().s;
    // the name is the path of the open names, so it says itself where it ends and the item starts
    const want = bag(path.join('')); let j = -1;
    for (let k = 1; k <= T.length; k++) if (bag(T.slice(0, k).map((c) => c.s).join('')) === want) { j = k; break; }
    let sure = j > 0;
    if (!sure) { const xs = edges.get(pg).filter((x) => x > (T[0]?.x ?? 0) + 2 && x <= pg.cols.Item.r); const x = xs.at(-1); j = x === undefined ? T.length : T.findIndex((c) => c.x >= x - 1); if (j < 0) j = T.length; const nm = cutOff(rtl(T.slice(0, j))); sure = nm.cut && key(nm.name).length > 3; }
    if (!sure) ck.bad('name', where + ': اسم العميل في السطر مختلف عن العنوان اللي فوقه');
    const it = cutOff(rtl(T.slice(j)));
    if (it.cut) it.name = it.name.replace(/^[\s/]+/, ''); // what is left of the part that was cut
    const amount = cents(v.Amount), qty = v.Qty === undefined ? null : plain(v.Qty), ps = v['Sales Price'], pct = ps !== undefined && ps.endsWith('%'), price = ps === undefined || pct ? null : plain(ps);
    if (!it.name) ck.bad('item', where + ': من غير صنف');
    if (qty !== null && price !== null) { if (Math.abs(qty * price * 100 - amount) > Math.abs(qty) * 0.5 + 1.01) ck.bad('line', where + ': ' + qty + ' × ' + price + ' مش بتساوي ' + egp(amount)); } else if (price !== null && Math.abs(price * 100 * (type === 'Credit Memo' && price * amount < 0 ? -1 : 1) - amount) > 1.01) ck.bad('line', where + ': السعر ' + price + ' والقيمة ' + egp(amount));
    if (runOf !== open.at(-1)) { runOf = open.at(-1); run = 0; } run += amount;
    if (v.Balance !== undefined && cents(v.Balance) !== run) { ck.bad('run', where + ': الرصيد الجاري في التقرير ' + egp(cents(v.Balance)) + ' والمحسوب ' + egp(run)); run = cents(v.Balance); }
    add({ Qty: Math.round((qty || 0) * 100), Amount: amount });
    lines.push({ type, date, no, path, item: it.name, cut: it.cut, qty, price, pct: pct ? plain(ps) : null, amount, adj: qty === null ? adjOf(it.name) || 'other' : null });
    return true;
  });
  return { lines, total: res.all.Amount };
}
function pay(R, ck) {
  const lines = []; let said = null, sum = 0;
  for (const pg of R.pages) for (const row of pg.body) {
    const edge = pg.cols.Credit.r - 3, di = row.c.findIndex((c) => DMY.test(c.s)), n = row.c.filter((c) => c.r >= edge && NUM.test(c.s));
    if (di < 0) {
      if (!n.length && !lines.length && said === null) continue; // the dates again, above the first row
      if (n.length && said === null) { said = cents(n.at(-1).s); continue; }
      if (n.length && /^TOTAL$/.test(row.c[0].s)) { ck.same('الإجمالي الكلي', sum, cents(n.at(-1).s)); continue; }
      ck.bad('row', 'سطر مش مفهوم: ' + textOf(row).slice(0, 80)); continue;
    }
    const type = row.c.slice(0, di).map((c) => c.s).join(' '), date = dmy(row.c[di].s), where = 'دفعة ' + (lines.length + 1);
    if (said !== null) ck.bad('after', where + ': بعد الإجمالي');
    if (type !== 'Payment') ck.bad('type', where + ': نوع حركة مش معروف «' + type + '»');
    if (!date) ck.bad('date', where + ': تاريخ مش مظبوط');
    if (!n.length) { ck.bad('num', where + ': من غير مبلغ'); continue; }
    const T = row.c.slice(di + 1).filter((c) => !n.includes(c)); let no = '';
    if (T.length && pg.cols.Num && /^[0-9A-Za-z][0-9A-Za-z\-/.]*$/.test(T[0].s) && T[0].r < pg.cols.Name.x + 2 && T.length > 1) no = T.shift().s;
    // all of it is the name, but where the report has notes: then it ends after its first part («customers:»), where the next piece is further away
    let j = pg.cols.Memo ? 1 : T.length; while (j < T.length && (T[j].x - T[j - 1].r < 5 || !T.slice(0, j).some((c) => c.s.includes(':')))) j++;
    const nm = cutOff(rtl(T.slice(0, j))), path = nm.name.split(':').map((s) => s.trim()).filter(Boolean), amount = cents(n.at(-1).s);
    if (path.length < 2) ck.bad('name', where + ': اسم العميل مش كامل «' + nm.name + '»');
    sum += amount; lines.push({ type, date, no, path, cut: nm.cut, memo: rtl(T.slice(j)), amount });
  }
  if (said === null) ck.bad('end', 'التقرير مفيهوش الإجمالي الأخير. ممكن تكون فيه صفحة ناقصة.'); else ck.same('إجمالي الدفعات', sum, said);
  return { lines, total: sum };
}
function balances(R, ck) {
  const lines = [];
  const res = walk(R, ck, ['Balance'], (row, pg) => { const e = pg.dateCol ? pg.dateCol.x : 0, n = row.c.filter((c) => NUM.test(c.s) && c.r > e && c === row.c.at(-1) && row.c.length > 1 && /\.\d\d$/.test(c.s)); return { names: row.c.filter((c) => !n.includes(c)), vals: n.length ? { Balance: cents(n[0].s) } : {} }; },
    (path, t, v) => { lines.push({ path: t.other ? path : [...path, t.name], cut: t.cut, other: t.other, amount: v.Balance }); });
  return { lines, total: res.all.Balance };
}
function cost(R, ck) {
  const lines = [], NC = ['Qty', 'Amount', '% of Sales', 'Avg Price', 'COGS', 'Avg COGS', 'Gross Margin', 'Gross Margin %'];
  const res = walk(R, ck, ['Qty', 'Amount', 'COGS'], (row, pg) => {
    const edge = pg.cols.Qty.r - 3, col = near(pg.cols, NC), v = {}; for (const c of row.c) if (c.r >= edge && NUM.test(c.s)) v[col(c)] = c.s;
    const vals = {}; for (const c of ['Qty', 'Amount', 'COGS']) if (v[c] !== undefined) vals[c] = cents(v[c]); if (Object.keys(v).length && !Object.keys(vals).length) vals.Amount = 0;
    return { names: row.c.filter((c) => !(c.r >= edge && NUM.test(c.s))), vals };
  }, (path, t, vals) => lines.push({ path: t.other ? path : [...path, t.name], cut: t.cut, qty: vals.Qty === undefined ? null : vals.Qty / 100, amount: vals.Amount || 0, cogs: vals.COGS ?? null }));
  return { lines, total: res.all.Amount, cogs: res.all.COGS };
}
// ---------- profit & loss, balance sheet, cash flows ----------
// The accounts are a tree by how far a name is from the left edge. Every «Total», and every line the report works out itself
// (gross profit, net income, cash at the end), is worked out here again.
export const ST = { pnl: 'قايمة الدخل', bs: 'الميزانية', cf: 'التدفقات النقدية' };
const SECT = { Income: 'income', 'Cost of Goods Sold': 'cogs', Expense: 'exp', 'Other Income': 'oinc', 'Other Expense': 'oexp' };
const AMT = /^-?[\d,]*\.\d\d$/, CLOSES = { 'Net Ordinary Income': 'Ordinary Income/Expense', 'Net Other Income': 'Other Income/Expense', 'TOTAL ASSETS': 'ASSETS', 'TOTAL LIABILITIES & EQUITY': 'LIABILITIES & EQUITY' };
export function statement(R, ck) {
  const st = /Balance Sheet/i.test(R.title) ? 'bs' : /Cash Flows/i.test(R.title) ? 'cf' : 'pnl', lines = [], open = [], sum = { income: 0, cogs: 0, exp: 0, oinc: 0, oexp: 0 }, said = {}; let done = false;
  const sect = () => { for (let i = open.length - 1; i >= 0; i--) if (SECT[open[i].name] && open[i].en) return SECT[open[i].name]; return null; };
  const net = () => sum.income - sum.cogs - sum.exp + sum.oinc - sum.oexp;
  const rows = R.pages.flatMap((pg) => pg.body.filter((r, i) => !(i < 2 && !r.c.some((c) => AMT.test(c.s)) && period(textOf(r)))));
  for (const row of rows) {
    const nums = row.c.filter((c) => AMT.test(c.s) && c === row.c.at(-1) && row.c.length > 1), v = nums.length ? cents(nums[0].s) : null, cells = row.c.filter((c) => !nums.includes(c)), raw = textOf({ c: cells }), t = treeName(cells), ar = AR.test(raw);
    if (cells.some((c) => AMT.test(c.s) && c.x > 300)) { ck.bad('cols', 'القايمة فيها أكتر من عمود أرقام. اطبعها بعمود واحد للفترة كلها.'); break; }
    if (done) { ck.bad('after', 'سطر بعد آخر القايمة مش مفهوم: ' + raw.slice(0, 80)); continue; }
    if (st === 'cf') { // sections, and accounts written with their whole path
      const sec = /^(OPERATING|INVESTING|FINANCING) ACTIVITIES$/.exec(raw)?.[1], end = /^Net cash provided by (Operating|Investing|Financing) Activities$/i.exec(raw)?.[1];
      if (sec) { open.push({ name: sec, sum: 0 }); continue; } if (v === null) { if (/^(Adjustments|to net cash)/.test(raw)) continue; ck.bad('row', 'سطر من غير رقم: ' + raw.slice(0, 80)); continue; }
      if (end) { const o = open.pop(); if (!o || o.name !== end.toUpperCase()) ck.bad('tree', 'قسم «' + end + '» مش راكب'); else ck.same('قسم ' + { OPERATING: 'التشغيل', INVESTING: 'الاستثمار', FINANCING: 'التمويل' }[o.name], o.sum, v); said[end.toLowerCase()] = v; continue; }
      if (/^Net cash increase/.test(raw)) { ck.same('صافي زيادة النقدية', (said.operating || 0) + (said.investing || 0) + (said.financing || 0), v); said.change = v; continue; }
      if (/^Cash at beginning/.test(raw)) { said.start = v; continue; } if (/^Cash at end/.test(raw)) { ck.same('النقدية آخر المدة', (said.start || 0) + (said.change || 0), v); said.end = v; done = true; continue; }
      const o = open.at(-1); if (!o) { ck.bad('row', 'سطر بره الأقسام: ' + raw.slice(0, 80)); continue; } o.sum += v;
      if (raw === 'Net Income') { said.net = v; lines.push({ path: [o.name], name: 'Net Income', v }); } else { const p = t.name.split(':').map((x) => x.trim()).filter(Boolean); lines.push({ path: [o.name, ...p.slice(0, -1)], name: p.at(-1), v }); }
      continue;
    }
    if (v === null) { open.push({ name: ar ? t.name : raw, en: !ar, x: row.c[0].x, sum: 0 }); continue; }
    const add = (n) => { for (const o of open) o.sum += n; };
    if (raw === 'Gross Profit') { ck.same('مجمل الربح', sum.income - sum.cogs, v); said.gross = v; continue; }
    if (raw === 'Net Income' && st === 'pnl') { ck.same('صافي الربح', net(), v); said.net = v; done = true; continue; }
    if (CLOSES[raw]) { const o = open.pop(); if (!o || o.name !== CLOSES[raw]) ck.bad('tree', '«' + raw + '» مش راكب على القسم المفتوح'); else if (raw === 'Net Ordinary Income') ck.same('صافي ربح التشغيل', sum.income - sum.cogs - sum.exp, v); else if (raw === 'Net Other Income') ck.same('صافي الإيرادات الأخرى', sum.oinc - sum.oexp, v); else ck.same(raw === 'TOTAL ASSETS' ? 'إجمالي الأصول' : 'إجمالي الالتزامات وحقوق الملكية', o.sum, v); if (raw === 'TOTAL ASSETS') said.assets = v; if (raw === 'TOTAL LIABILITIES & EQUITY') { said.le = v; done = true; } continue; }
    if (t.total) {
      const o = open.at(-1), n = ar ? t.name : raw.replace(/^Total\s+/, ''), abbr = { COGS: 'Cost of Goods Sold' }[n] || n;
      if (!o || (ar ? !sameName(o, t) : o.name !== abbr)) { ck.bad('tree', 'إجمالي «' + t.name + '» مش راكب على المجموعة المفتوحة' + (o ? ' «' + o.name + '»' : '')); continue; }
      ck.same('إجمالي «' + o.name + '»', o.sum, v); if (st === 'pnl' && SECT[o.name] && o.en) said[SECT[o.name]] = v; if (st === 'bs' && o.en) said[o.name] = v; open.pop(); continue;
    }
    add(v); const s = st === 'pnl' ? sect() : null; if (st === 'pnl' && !s) { ck.bad('row', 'حساب بره أقسام القايمة: ' + raw.slice(0, 80)); continue; } if (s) sum[s] += v; if (raw === 'Net Income') said.net = v;
    lines.push({ path: open.map((o) => o.name), name: ar ? t.name : raw, ...(t.other ? { other: true } : {}), ...(s ? { s } : {}), v });
  }
  if (!done) ck.bad('end', 'القايمة مش كاملة. ممكن تكون فيه صفحة ناقصة.'); if (open.length) ck.bad('open', 'القايمة خلصت و«' + open.map((o) => o.name).join(' › ') + '» من غير إجمالي.');
  if (st === 'bs' && said.assets !== said.le) ck.bad('total', 'الأصول ' + egp(said.assets || 0) + ' مش بتساوي الالتزامات وحقوق الملكية ' + egp(said.le || 0));
  return { st, lines, total: st === 'bs' ? said.assets || 0 : st === 'cf' ? said.end || 0 : said.net || 0, said };
}
const READ = { sales, pay, bal: balances, vendor: balances, cost, statement };
export const KINDS = { sales: 'مبيعات', pay: 'تحصيل', bal: 'مديونية العملاء', vendor: 'أرصدة الموردين', cost: 'تكلفة الأصناف', statement: 'قوايم مالية', cmp: 'مقارنة الأصناف بالسنة اللي فاتت', cust: 'مبيعات العملاء بالأصناف', month: 'المندوبين بالشهر', prof: 'ربحية المندوبين', clist: 'قايمة تكاليف' };

// pages of one file -> its reports. A file may hold several, one after the other.
export function readReports(pages) {
  const tops = pages.map((items) => topOf(toRows(items))), out = []; let cur = null;
  tops.forEach((t, i) => {
    const kind = kindOf(t), next = cur && kind === cur.kind && t.no !== 1 && t.no === cur.pages.at(-1).no + 1;
    if (!next) { cur = { kind, title: t.title, company: t.company, printed: t.printed, at: t.at, span: t.span, spanText: t.spanText || '', asOf: t.asOf || null, first: i + 1, pages: [] }; out.push(cur); }
    cur.last = i + 1; cur.pages.push(t);
  });
  return out.map((R) => {
    const ck = new Checks(), o = { kind: R.kind, title: R.title, company: R.company, printed: R.printed, at: R.at, first: R.first, last: R.last };
    if (!R.kind) return { ...o, lines: [], total: 0, errors: [{ code: 'kind', msg: 'نوع التقرير مش معروف' }] };
    if (R.kind === 'bal' || R.kind === 'vendor' || (R.kind === 'statement' && R.asOf)) { o.asOf = R.asOf || R.printed; if (!o.asOf) ck.bad('date', 'تاريخ الأرصدة مش مكتوب'); } else if (!R.span) ck.bad('date', 'فترة التقرير مش مكتوبة'); else {
      // the title may run to the end of the month while the report was printed in the middle of it
      o.from = R.span.from; o.said = R.span.to; o.to = R.kind !== 'statement' && R.printed && R.printed < R.span.to ? R.printed : R.span.to;
    }
    if (R.pages[0].no > 1) ck.bad('first', 'أول صفحة في التقرير رقمها ' + R.pages[0].no + '. فيه صفحة ناقصة قبلها.');
    const r = READ[R.kind](R, ck);
    if (o.from) for (const l of r.lines) if (l.date && (l.date < o.from || l.date > o.said)) ck.bad('span', 'حركة بتاريخ ' + l.date + ' بره فترة التقرير');
    return { ...o, ...r, errors: ck.errors };
  });
}
