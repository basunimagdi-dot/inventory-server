// «التحليل المالي»: the reports of Orkim. Tables of their own (fin_*), away from the app's records, which are sent to the screens.
// Every line of every approved report is kept; «live» says which ones count, so the same invoice in two files counts once,
// and cancelling a file brings back what it had replaced.
import crypto from 'node:crypto';
import { pool } from '../db.js';
import { inTx, logRow, newId } from '../tx.js';
import { OpError } from '../ops.js';
import { pdfPages } from './pdf.js';
import { cairo, ck as costKey, compare as costChanges } from './timeline.js';
import { pairUp } from './match.js';
import { readReports, repOf, key, segKey, egp, KINDS, ST } from './read.js';
import { sheetsOf } from './book.js';
import { readSheets } from './excel.js';
import { readImages } from './ocr.js';
import { jpegSize, photosPdf } from './photo.js';

const bad = (m) => new OpError(400, 'invalid_argument', m);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
export const idOf = (k) => sha(k).slice(0, 20);
export const TABLES = ['fin_files', 'fin_batches', 'fin_customers', 'fin_items', 'fin_sales', 'fin_payments', 'fin_balances', 'fin_costs', 'fin_rows', 'fin_marks'];
// These come once in a while and are read whole: one table for all of them, a line of the report in «data».
export const ROWS = ['vendor', 'cmp', 'cust', 'month', 'prof', 'statement', 'clist'];

export async function migrateFin() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fin_files (id text PRIMARY KEY, name text NOT NULL, bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), created_by text);
    CREATE TABLE IF NOT EXISTS fin_batches (id text PRIMARY KEY, file_id text NOT NULL REFERENCES fin_files(id), name text NOT NULL, state text NOT NULL CHECK (state IN ('draft','approved','cancelled')),
      seq bigint, reports jsonb NOT NULL, choices jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(), created_by text, approved_at timestamptz, approved_by text, cancelled_at timestamptz, cancelled_by text);
    CREATE TABLE IF NOT EXISTS fin_customers (id text PRIMARY KEY, grp text NOT NULL DEFAULT '', rep text NOT NULL, name text NOT NULL, sub text NOT NULL DEFAULT '', main text NOT NULL, cut boolean NOT NULL DEFAULT false, same_as text, settled boolean NOT NULL DEFAULT false, kind text NOT NULL DEFAULT 'normal', created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS fin_items (id text PRIMARY KEY, grp text NOT NULL DEFAULT '', name text NOT NULL, cut boolean NOT NULL DEFAULT false, same_as text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS fin_sales (id text PRIMARY KEY, batch_id text NOT NULL REFERENCES fin_batches(id) ON DELETE CASCADE, part int NOT NULL, line int NOT NULL, live boolean NOT NULL DEFAULT false,
      type text NOT NULL, no text NOT NULL, date date NOT NULL, customer_id text NOT NULL, item_id text NOT NULL, qty numeric(14,3), price numeric(14,4), pct numeric(9,3), amount numeric(14,2) NOT NULL, adj text);
    CREATE TABLE IF NOT EXISTS fin_payments (id text PRIMARY KEY, batch_id text NOT NULL REFERENCES fin_batches(id) ON DELETE CASCADE, part int NOT NULL, line int NOT NULL, live boolean NOT NULL DEFAULT false,
      no text NOT NULL, date date NOT NULL, customer_id text NOT NULL, memo text NOT NULL DEFAULT '', amount numeric(14,2) NOT NULL);
    CREATE TABLE IF NOT EXISTS fin_balances (id text PRIMARY KEY, batch_id text NOT NULL REFERENCES fin_batches(id) ON DELETE CASCADE, part int NOT NULL, line int NOT NULL, live boolean NOT NULL DEFAULT false,
      as_of date NOT NULL, customer_id text NOT NULL, amount numeric(14,2) NOT NULL);
    CREATE TABLE IF NOT EXISTS fin_costs (id text PRIMARY KEY, batch_id text NOT NULL REFERENCES fin_batches(id) ON DELETE CASCADE, part int NOT NULL, line int NOT NULL, live boolean NOT NULL DEFAULT false,
      d_from date NOT NULL, d_to date NOT NULL, item_id text NOT NULL, qty numeric(14,3), amount numeric(14,2) NOT NULL, cogs numeric(14,2));
    CREATE TABLE IF NOT EXISTS fin_rows (id text PRIMARY KEY, batch_id text NOT NULL REFERENCES fin_batches(id) ON DELETE CASCADE, part int NOT NULL, line int NOT NULL, live boolean NOT NULL DEFAULT false,
      kind text NOT NULL, sub text NOT NULL DEFAULT '', d_from date, d_to date NOT NULL, customer_id text, item_id text, data jsonb NOT NULL);
    CREATE TABLE IF NOT EXISTS fin_marks (id text PRIMARY KEY, kind text NOT NULL, data jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now(), by text);
    CREATE INDEX IF NOT EXISTS fin_rows_kind ON fin_rows (kind); CREATE INDEX IF NOT EXISTS fin_rows_batch ON fin_rows (batch_id);
    CREATE INDEX IF NOT EXISTS fin_sales_date ON fin_sales (date); CREATE INDEX IF NOT EXISTS fin_sales_no ON fin_sales (no); CREATE INDEX IF NOT EXISTS fin_sales_batch ON fin_sales (batch_id);
    CREATE INDEX IF NOT EXISTS fin_payments_date ON fin_payments (date); CREATE INDEX IF NOT EXISTS fin_payments_batch ON fin_payments (batch_id);
    CREATE INDEX IF NOT EXISTS fin_balances_day ON fin_balances (as_of); CREATE INDEX IF NOT EXISTS fin_balances_batch ON fin_balances (batch_id);
  `);
  await unroot(pool);
}

// ---------- names ----------
// A customer is his sales rep and his name; the accounts under him (cash, credit...) are kept apart and shown together.
// The groups above the rep are only shown: a rep that moves to another group keeps his customers.
function account(path, cut) {
  const { group, rep, i } = repOf(path), name = path[i + 1] || rep, sub = path.slice(i + 2).join(' › '), mk = segKey(rep) + ':' + key(name);
  const rk = mk.replace(/^\d+\|/, ''); // the rep's number is not written in every report
  return { id: idOf('c:' + rk + ':' + key(sub)), main: idOf('c:' + rk + ':'), grp: group, rep, name, sub, cut: !!cut };
}
// Some reports write the kind of the item (Inventory, Assembly...) above its path, and some don't.
const ROOT = /^(inventory|assembly|parts|non-inventory|service|services|other charges?|discounts?|subtotals?|payments?|groups?|sales tax items?)$/i;
function product(path, cut) { const all = path.map((s) => s.trim()).filter(Boolean), p = all.length > 1 && ROOT.test(all[0]) ? all.slice(1) : all, name = p.at(-1), grp = p.slice(0, -1).join(' › '); return { id: idOf('i:' + p.map(key).join(':')), grp, name, cut: !!cut }; }
const cutPath = (s) => s.split(':');
// An earlier version kept the kind (Inventory...) in the path of the items of a cost report, so they were not the items that are
// sold and nothing had a cost. Each is tied to its item without the kind. Also after a copy from that time is brought back.
async function unroot(c) {
  const old = (await c.query("SELECT id, grp, name, cut FROM fin_items WHERE same_as IS NULL AND grp <> ''")).rows.map((i) => ({ id: i.id, to: ROOT.test(i.grp.split(' › ')[0].trim()) && product([...i.grp.split(' › '), i.name], i.cut) })).filter((x) => x.to && x.to.id !== x.id); if (!old.length) return;
  const products = new Map(old.map((x) => [x.to.id, x.to])); await twins(c, products); await insert(c, 'fin_items', [...products.values()]);
  for (const x of old) await c.query('UPDATE fin_items SET same_as = $2 WHERE id = $1', [x.id, x.to.id]);
}

// Lines of one report as rows for its table.
function rowsOf(R, batchId, part) {
  const accounts = new Map(), products = new Map(), out = [];
  const acc = (l, cut) => { const a = account(l.path, cut); accounts.set(a.id, a); return a.id; };
  const prod = (path, cut) => { const p = product(path, cut); products.set(p.id, p); return p.id; };
  R.lines.forEach((l, line) => {
    const r = { id: `${batchId}-${part}-${line}`, batch_id: batchId, part, line };
    if (R.kind === 'sales') out.push({ ...r, type: l.type, no: l.no, date: l.date, customer_id: acc(l, false), item_id: prod(cutPath(l.item), l.cut), qty: l.qty, price: l.price, pct: l.pct, amount: l.amount / 100, adj: l.adj });
    else if (R.kind === 'pay') out.push({ ...r, no: l.no, date: l.date, customer_id: acc(l, l.cut), memo: l.memo, amount: l.amount / 100 });
    else if (R.kind === 'bal') out.push({ ...r, as_of: R.asOf, customer_id: acc(l, l.cut), amount: l.amount / 100 });
    else if (ROWS.includes(R.kind)) {
      const x = { ...r, kind: R.kind, sub: R.kind === 'statement' ? R.st : R.kind === 'prof' ? key(l.rep) : '', d_from: R.from || null, d_to: R.to || R.asOf, customer_id: null, item_id: null };
      if (R.kind === 'cust') {
        const name = l.name.replace(/^Other\s*-\s*/i, ''), rk = segKey(l.rep).replace(/^\d+\|/, ''), a = { id: idOf('c:' + rk + ':' + key(name) + ':'), grp: l.grp, rep: l.rep, name, sub: '', cut: false }; a.main = a.id; accounts.set(a.id, a);
        out.push({ ...x, customer_id: a.id, item_id: l.adj ? null : prod(cutPath(l.item), false), data: l.adj ? { adj: l.adj, v: l.v } : { qty: l.qty, v: l.v } });
      } else if (R.kind === 'cmp') out.push({ ...x, item_id: prod([...l.grp.split(' › ').filter(Boolean), l.name], false), data: { qa: l.qa, a: l.a, qb: l.qb, b: l.b } });
      else if (R.kind === 'clist') out.push({ ...x, item_id: l.item || null, data: { name: l.name, size: l.size, v: l.v } });
      else if (R.kind === 'vendor') out.push({ ...x, data: { name: l.path.filter(Boolean).join(' › '), v: l.amount } });
      else out.push({ ...x, data: l });
    }
    else if (R.kind === 'cost') out.push({ ...r, d_from: R.from, d_to: R.to, item_id: prod(l.path, l.cut), qty: l.qty, amount: l.amount / 100, cogs: l.cogs === null ? null : l.cogs / 100 });
  });
  return { rows: out, accounts, products };
}
const TABLE = { sales: 'fin_sales', pay: 'fin_payments', bal: 'fin_balances', cost: 'fin_costs', ...Object.fromEntries(ROWS.map((k) => [k, 'fin_rows'])) };
const COLS = {
  fin_customers: { id: 'text', grp: 'text', rep: 'text', name: 'text', sub: 'text', main: 'text', cut: 'boolean' },
  fin_items: { id: 'text', grp: 'text', name: 'text', cut: 'boolean', same_as: 'text' },
  fin_rows: { id: 'text', batch_id: 'text', part: 'int', line: 'int', kind: 'text', sub: 'text', d_from: 'date', d_to: 'date', customer_id: 'text', item_id: 'text', data: 'jsonb' },
  fin_sales: { id: 'text', batch_id: 'text', part: 'int', line: 'int', type: 'text', no: 'text', date: 'date', customer_id: 'text', item_id: 'text', qty: 'numeric', price: 'numeric', pct: 'numeric', amount: 'numeric', adj: 'text' },
  fin_payments: { id: 'text', batch_id: 'text', part: 'int', line: 'int', no: 'text', date: 'date', customer_id: 'text', memo: 'text', amount: 'numeric' },
  fin_balances: { id: 'text', batch_id: 'text', part: 'int', line: 'int', as_of: 'date', customer_id: 'text', amount: 'numeric' },
  fin_costs: { id: 'text', batch_id: 'text', part: 'int', line: 'int', d_from: 'date', d_to: 'date', item_id: 'text', qty: 'numeric', amount: 'numeric', cogs: 'numeric' },
};
async function insert(c, table, rows) {
  const cols = COLS[table], names = Object.keys(cols);
  if (rows.length) await c.query(`INSERT INTO ${table} (${names.join(', ')}) SELECT * FROM unnest(${names.map((n, i) => `$${i + 1}::${cols[n]}[]`).join(', ')}) ON CONFLICT (id) DO NOTHING`, names.map((n) => rows.map((r) => (r[n] && cols[n] === 'jsonb' ? JSON.stringify(r[n]) : r[n] ?? null))));
}

// ---------- what counts ----------
const FIELDS = {
  sales: "s.id, s.batch_id, s.part, s.live, s.type, s.no, s.date::text, s.customer_id, s.item_id, s.qty::float8, s.price::float8, s.amount::float8",
  pay: 's.id, s.batch_id, s.part, s.live, s.no, s.date::text, s.customer_id, s.amount::float8',
  bal: 's.id, s.batch_id, s.part, s.live, s.as_of::text, s.customer_id, s.amount::float8',
  cost: 's.id, s.batch_id, s.part, s.live, s.d_from::text, s.d_to::text',
  ...Object.fromEntries(ROWS.map((k) => [k, 's.id, s.batch_id, s.part, s.live, s.sub, s.d_from::text, s.d_to::text'])),
};
const only = (kind) => (ROWS.includes(kind) ? ` AND s.kind = '${kind}'` : '');
const linked = (list) => { const m = new Map(list.map((x) => [x.id, x])); return (id) => { let x = m.get(id), n = 0; while (x?.same_as && m.has(x.same_as) && n++ < 5) x = m.get(x.same_as); return x; }; };
export async function names(c = pool) {
  const [a, b] = [await c.query('SELECT id, grp, rep, name, sub, main, cut, same_as, settled, kind FROM fin_customers ORDER BY id'), await c.query('SELECT id, grp, name, cut, same_as FROM fin_items ORDER BY id')];
  // The yearly file writes an account of a customer («name cash») as if it were a customer: it goes under the customer it belongs to.
  const under = new Map(); for (const x of a.rows) if (x.sub) { const k = key(x.rep) + '|' + key(x.sub); under.set(k, under.has(k) && under.get(k).main !== x.main ? null : x); }
  const parents = new Set(a.rows.filter((x) => x.sub).map((x) => x.main));
  for (const x of a.rows) { const u = !x.sub && !x.same_as && !parents.has(x.id) && under.get(key(x.rep) + '|' + key(x.name)); if (u) { x.sub = x.name; x.name = u.name; x.main = u.main; } }
  // the customer over his accounts; what was said about him (barter...) holds for all of them
  const mains = new Map(); for (const x of a.rows) { const m = mains.get(x.main) || { id: x.main, name: x.name, rep: x.rep, grp: x.grp, kind: 'normal', swap: false }; if (!x.sub) m.name = x.name; if (x.kind !== 'normal') m.kind = x.kind; if (/مقايض/.test(key(x.sub))) m.swap = true; mains.set(x.main, m); }
  return { mains, customers: a.rows, items: b.rows, customer: linked(a.rows), item: linked(b.rows) };
}
// One document (an invoice, or a receipt with a number) may come in more than one report. Same content: it counts once.
// Different content: the owner chose which one counts, and his choice is kept with the later file.
const docKey = { sales: (r) => (r.no ? r.type + '|' + r.no : ''), pay: (r, who) => (r.no ? 'P|' + r.no + '|' + who(r) : '') };
const looseKey = { sales: (r, who) => [r.type, r.date, who(r), r.item_id, r.amount].join('|'), pay: (r, who) => [r.date, who(r), r.amount].join('|') };
const sign = { sales: (r, who, what) => [r.date, who(r), what(r), r.qty, r.amount].join('|'), pay: (r) => [r.date, r.amount].join('|') };
const group = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };
// order: batch id -> its place in the order of approval. Returns the ids that count, and the documents that differ between files.
export function choose(kind, rows, order, choices, N) {
  const live = new Set(), clash = [], place = (r) => order.get(r.batch_id) * 1000 + r.part, by = (rs) => [...group(rs, place)].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const who = (r) => N.customer(r.customer_id)?.id || r.customer_id, what = (r) => N.item(r.item_id)?.id || r.item_id;
  if (kind === 'bal') { // of one rep on one day, the newest report that has him
    for (const rs of group(rows, (r) => r.as_of + '|' + (N.customer(r.customer_id)?.rep ? key(N.customer(r.customer_id).rep) : '')).values()) for (const r of by(rs).at(-1)) live.add(r.id);
    return { live, clash };
  }
  if (kind === 'cost' || ROWS.includes(kind)) { for (const rs of group(rows, (r) => (r.sub || '') + '|' + r.d_from + '|' + r.d_to).values()) for (const r of by(rs).at(-1)) live.add(r.id); return { live, clash }; }
  const [docs, loose] = [rows.filter((r) => docKey[kind](r, who)), rows.filter((r) => !docKey[kind](r, who))];
  for (const [k, rs] of group(docs, (r) => docKey[kind](r, who))) {
    const text = (list) => list.map((r) => sign[kind](r, who, what)).sort().join('\n'), src = by(rs); let win = [src[0]];
    for (const s of src.slice(1)) {
      if (win.some((w) => text(w) === text(s))) continue;
      const ck = s[0].part + '|' + k, c = choices.get(s[0].batch_id)?.[ck];
      clash.push({ batch: s[0].batch_id, key: ck, choice: c || null, no: s[0].no, type: s[0].type || 'Payment', old: win.flat(), now: s });
      if (c === 'new') win = [s]; else if (c === 'both') win.push(s);
    }
    for (const r of win.flat()) live.add(r.id);
  }
  // no number: the same day, customer and amount. Twice in one file is two payments; the same in two files is one.
  for (const rs of group(loose, (r) => looseKey[kind](r, who)).values()) { let n = 0; for (const s of by(rs)) { for (const r of s.slice(n)) live.add(r.id); n = Math.max(n, s.length); } }
  return { live, clash };
}
// Goes over the lines again after a file is approved or cancelled, or two names are joined.
export async function relive(c) {
  await unroot(c);
  const { rows: B } = await c.query("SELECT id, seq, choices FROM fin_batches WHERE state = 'approved' ORDER BY seq, id"), N = await names(c);
  const order = new Map(B.map((b, i) => [b.id, i + 1])), choices = new Map(B.map((b) => [b.id, b.choices]));
  for (const kind of Object.keys(TABLE)) {
    const { rows } = await c.query(`SELECT ${FIELDS[kind]} FROM ${TABLE[kind]} s JOIN fin_batches b ON b.id = s.batch_id WHERE b.state = 'approved'${only(kind)}`);
    const { live } = choose(kind, rows, order, choices, N);
    await c.query(`UPDATE ${TABLE[kind]} s SET live = (id = ANY($1)) WHERE live IS DISTINCT FROM (id = ANY($1))${only(kind)}`, [[...live]]);
  }
}

// The Excel files write the same item with its letters and digits in another order («1 kg», «kg 1»). It is the same item when only
// one item of its group has the same letters, and this file doesn't have that one too. Two items it may be: it stays by itself.
async function twins(c, products) {
  const { items } = await names(c), have = new Set(items.map((i) => i.id)), bag = (i) => key(i.grp) + '|' + mix(key(i.name)), at = group(items.filter((i) => !i.same_as && !i.cut && !products.has(i.id)), bag), claims = group([...products.values()].filter((p) => !have.has(p.id) && !p.cut), bag);
  for (const [k, ps] of claims) { const like = at.get(k); if (ps.length === 1 && like?.length === 1) ps[0].same_as = like[0].id; }
}

// ---------- uploading ----------
const XLS_ERR = { password: 'الملف مقفول بكلمة سر. احفظه من غير كلمة سر وارفعه تاني.', big: 'ملف الـExcel كبير قوي. قسّمه.', slow: 'الملف أخد وقت طويل ومااتقراش.', broken: 'ملف الـExcel مش سليم. افتحه واحفظه تاني بصيغة xlsx.' };
const PDF_ERR = { password: 'الملف مقفول بكلمة سر. اطبعه PDF من غير كلمة سر.', pages: 'الملف أكبر من 400 صفحة. قسّمه.', slow: 'الملف أخد وقت طويل ومااتقراش. جرّب تقسّمه.', broken: 'الملف ده مش PDF سليم. اطبع التقرير من QuickBooks تاني.' };
let reading = 0;
export async function upload(user, bytes, name) {
  if (Buffer.isBuffer(bytes) && bytes.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) throw bad('ده Excel بالشكل القديم (xls) أو مقفول بكلمة سر. افتحه واحفظه xlsx وارفعه تاني.');
  const excel = Buffer.isBuffer(bytes) && bytes.length > 100 && bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]));
  if (!excel && (!Buffer.isBuffer(bytes) || bytes.length < 100 || !bytes.subarray(0, 1024).includes('%PDF'))) throw bad('الملف ده مش PDF ولا Excel. ارفع التقارير PDF من QuickBooks، أو ملف Excel.');
  const hash = sha(bytes), had = async (c) => (await c.query("SELECT id, state FROM fin_batches WHERE file_id = $1 AND state <> 'cancelled' ORDER BY created_at DESC LIMIT 1", [hash])).rows[0];
  const old = await had(pool);
  if (old) return { id: old.id, again: old.state };
  if (reading >= 2) throw new OpError(503, 'busy', 'فيه ملفات تانية بتتقري دلوقتي. جرّب كمان لحظة.');
  const [M, m] = excel ? [99, 0] : process.versions.node.split('.').map(Number); if (M < 22 || (M === 22 && m < 13)) throw new OpError(503, 'old_node', `السيرفر محتاج نسخة Node أحدث علشان يقرا الـPDF (الموجودة ${process.versions.node}، والمطلوب 22.13). ابعت الرسالة دي للي بيظبط السيرفر.`);
  let reports; reading++;
  try { reports = excel ? readSheets(await sheetsOf(bytes)) : readReports(await pdfPages(bytes)); } catch (e) { const E = excel ? XLS_ERR : PDF_ERR; if (E[e.code]) throw bad(E[e.code]); throw e; } finally { reading--; }
  if (!reports.length || reports.every((r) => !r.lines.length && !r.errors.length)) throw bad(excel ? 'ملف الـExcel ده شكله مش معروف. البرنامج بيقرا: مقارنة الأصناف بالسنة اللي فاتت، ومبيعات العملاء بالأصناف، والمندوبين بالشهر، وربحية المندوبين، وقايمة الدخل والميزانية من QuickBooks، وقايمة تكاليف فيها عمود «الصنف» وعمود «التكلفة».' : 'الملف مفيهوش تقرير يتقري. لو هو صورة، اطبع التقرير نفسه PDF من QuickBooks. ولو صورة لأرصدة الموردين، ارفعها كصورة مش PDF.');
  return inTx(async (tx) => {
    const c = tx.client, now = await had(c); if (now) return { id: now.id, again: now.state };
    for (const R of reports) if (R.kind === 'clist') { R.asOf = cairo(); await knownItems(c, R); }
    const id = newId(), clean = String(name || 'تقرير.pdf').replace(/[\u0000-\u001f\\/]/g, ' ').slice(0, 160);
    await c.query('INSERT INTO fin_files (id, name, bytes, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET bytes = EXCLUDED.bytes WHERE octet_length(fin_files.bytes) = 0', [hash, clean, bytes, user.username]);
    const heads = reports.map((r) => ({ kind: r.kind, title: r.title, company: r.company, printed: r.printed, at: r.at, from: r.from || null, to: r.to || null, asOf: r.asOf || null, first: r.first, last: r.last, lines: r.lines.length, total: r.total / 100, ...(r.cogs === undefined ? {} : { cogs: r.cogs / 100 }), ...(r.st ? { st: r.st, said: r.said } : {}), ...(r.cols ? { cols: true } : {}), ...(r.unknown ? { unknown: r.unknown.slice(0, 300) } : {}), ...(r.before ? { before: r.before, was: r.was / 100 } : {}), ...(r.kind === 'prof' ? { reps: r.lines.map((l) => l.rep) } : {}), errors: r.errors.slice(0, 40) }));
    await c.query("INSERT INTO fin_batches (id, file_id, name, state, reports, created_by) VALUES ($1,$2,$3,'draft',$4,$5)", [id, hash, clean, JSON.stringify(heads), user.username]);
    const accounts = new Map(), products = new Map(), rows = {};
    reports.forEach((R, part) => { if (!TABLE[R.kind] || R.errors.length) return; const x = rowsOf(R, id, part); x.accounts.forEach((v, k) => accounts.set(k, v)); x.products.forEach((v, k) => products.set(k, v)); (rows[R.kind] ||= []).push(...x.rows); });
    await insert(c, 'fin_customers', [...accounts.values()]); await twins(c, products); await insert(c, 'fin_items', [...products.values()]);
    for (const k of Object.keys(rows)) await insert(c, TABLE[k], rows[k]);
    await logRow(c, user.username, { c: 'finance', id, op: 'finance.upload', label: 'رفع تقرير للمراجعة: ' + clean });
    return { id };
  });
}

// A list of costs has names only: each is looked for among the products we have. Only a sure one is taken; the others are said.
async function knownItems(c, R) {
  const N = await names(c), I = N.items.filter((i) => !i.same_as), at = group(I.filter((i) => !i.cut), (i) => key(i.name)), left = [];
  for (const [i, l] of R.lines.entries()) { const own = l.id && N.item(l.id), same = at.get(key(l.name + l.size)) || at.get(key(l.name)); if (own) l.item = own.id; else if (same?.length === 1) l.item = same[0].id; else left.push({ id: i, name: l.name, size: l.size }); }
  if (left.length) for (const [i, id] of pairUp(left, I.filter((i) => !i.cut)).sure) R.lines[i].item = id;
  const by = group(R.lines.filter((l) => l.item), (l) => l.item); for (const ls of by.values()) if (ls.some((l) => l.v !== ls[0].v)) R.errors.push({ code: 'twice', msg: `«${ls[0].name}» مكتوب مرتين بتكلفتين مختلفتين` });
  R.unknown = R.lines.filter((l) => !l.item).map((l) => (l.name + ' ' + l.size).trim()); if (!by.size && !R.errors.length) R.errors.push({ code: 'names', msg: 'مفيش ولا اسم في الملف زي أسماء المنتجات عندنا. نزّل الملف من شاشة «التكاليف»، وعدّل فيه' });
}

// ---------- a photo of the suppliers' balances ----------
// The lines wait in the draft (reports[0].photo) for the owner to go over them. A photo is never enough by itself: the lines must
// add up to the total written on it, and a line the reader was not sure of needs his look.
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }), clean = (v) => String(v).replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/ +/g, ' ').trim();
const vendorHead = (n, p, asOf) => ({ kind: 'vendor', title: 'أرصدة الموردين من صورة', company: '', printed: null, at: null, from: null, to: null, asOf, first: 1, last: n, lines: p.rows.length, total: p.rows.reduce((t, r) => t + (r.v || 0), 0) / 100, errors: [], photo: p });
async function vendorRows(c, id, h) {
  await c.query('DELETE FROM fin_rows WHERE batch_id = $1', [id]); const good = h.photo.rows.filter((r) => r.name && r.v != null); if (!h.asOf || !good.length) return;
  await insert(c, 'fin_rows', rowsOf({ kind: 'vendor', asOf: h.asOf, lines: good.map((r) => ({ path: [r.name], amount: r.v })) }, id, 0).rows);
}
export function photoStops(h) {
  const p = h.photo, out = [], sum = p.rows.reduce((t, r) => t + (r.v || 0), 0), blank = p.rows.filter((r) => !r.name || r.v == null).length, seen = new Set(), twice = p.rows.find((r) => r.name && (seen.has(key(r.name)) || !seen.add(key(r.name)))), look = p.rows.filter((r) => !r.sure).length;
  if (!p.rows.length) return ['مفيش سطور في الجدول. اكتبها من الصورة، أو امسح الملف وارفع صورة أوضح.'];
  if (!h.asOf) out.push('اكتب تاريخ الأرصدة.'); else if (h.asOf > today()) out.push('تاريخ الأرصدة لسه ماجاش. راجعه.');
  if (blank) out.push(blank === 1 ? 'فيه سطر ناقص اسم أو رصيد.' : `فيه ${blank} سطور ناقصة اسم أو رصيد.`);
  if (twice) out.push(`«${twice.name}» مكتوب مرتين. امسح واحد منهم، أو غيّر الاسم لو هما اتنين.`);
  if (p.total == null && !p.noTotal) out.push('اكتب الإجمالي المكتوب في الصورة، أو علّم إن الصورة مفيهاش إجمالي.');
  if (p.total != null && sum !== p.total) out.push(`مجموع السطور ${egp(sum)}، والإجمالي في الصورة ${egp(p.total)}. الفرق ${egp(Math.abs(p.total - sum))}.`);
  if (look && !out.length) out.push(look === 1 ? 'فيه سطر أصفر محتاج مراجعتك. بص عليه واحفظ الجدول.' : `فيه ${look} سطور صفرا محتاجة مراجعتك. بص عليها واحفظ الجدول.`);
  return out;
}
let looking = false;
const PHOTO_ERR = { packages: 'مكتبة قراية الصور مش موجودة على السيرفر. جرّب بعد 5 دقايق، ولو فضلت الرسالة ابعتها للي بيظبط السيرفر.', memory: 'السيرفر مشغول دلوقتي ومفيش ذاكرة كفاية لقراية الصورة. جرّب بعد شوية.', slow: 'الصورة أخدت وقت طويل ومااتقرتش. ارفع عدد صور أقل، أو صورة أوضح.', broken: 'الصورة مش سليمة أو مااتقرتش. صوّرها تاني وارفعها.' };
export async function uploadPhotos(user, bytes, sizes, name) {
  const cut = []; let at = 0; if (Buffer.isBuffer(bytes)) for (const n of sizes) { cut.push(bytes.subarray(at, at + n)); at += n; }
  if (!cut.length || at !== bytes.length) throw bad('الصور ماوصلتش كاملة. جرّب تاني.'); if (cut.length > 6) throw bad('ارفع 6 صور بالكتير في المرة.');
  for (const b of cut) { const d = jpegSize(b); if (!d || ![1, 3].includes(d.n) || d.w < 50 || d.h < 50 || d.w * d.h > 8.5e6) throw bad('الصورة مش سليمة أو كبيرة قوي. صوّرها تاني وارفعها.'); }
  const pdf = photosPdf(cut), hash = sha(pdf), had = async (c) => (await c.query("SELECT id, state, reports FROM fin_batches WHERE file_id = $1 ORDER BY state = 'cancelled', created_at DESC LIMIT 1", [hash])).rows[0], old = await had(pool);
  if (old && old.state !== 'cancelled') return { id: old.id, again: old.state };
  let h = old?.reports[0]; // the same photo after it was cancelled: his table comes back as he left it
  if (!h) {
    if (looking) throw new OpError(503, 'busy', 'فيه صورة تانية بتتقري دلوقتي. جرّب كمان لحظة.');
    looking = true; let r;
    try {
      const seen = (await pool.query("SELECT DISTINCT s.data->>'name' AS n FROM fin_rows s JOIN fin_batches b ON b.id = s.batch_id WHERE s.kind = 'vendor' AND b.state = 'approved'")).rows.map((x) => x.n);
      r = await readImages(cut, { all: [...[...(await names(pool)).mains.values()].map((m) => m.name), ...seen], suppliers: seen });
    } catch (e) { if (PHOTO_ERR[e.code]) throw bad(PHOTO_ERR[e.code]); throw e; } finally { looking = false; }
    if (r.kind === 'other') throw bad(`الصورة مكتوب عليها «${r.title}». الصور لأرصدة الموردين بس، والتقرير ده ارفعه PDF من QuickBooks علشان أرقامه تبقى مظبوطة بالقرش.`);
    h = vendorHead(cut.length, { rows: r.rows.slice(0, 300), total: r.total, noTotal: false }, r.asOf);
  }
  return inTx(async (tx) => {
    const c = tx.client, now = await had(c); if (now && now.state !== 'cancelled') return { id: now.id, again: now.state };
    const id = newId(), label = clean(name || 'صورة').slice(0, 160);
    await c.query('INSERT INTO fin_files (id, name, bytes, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET bytes = EXCLUDED.bytes WHERE octet_length(fin_files.bytes) = 0', [hash, label, pdf, user.username]);
    await c.query("INSERT INTO fin_batches (id, file_id, name, state, reports, created_by) VALUES ($1,$2,$3,'draft',$4,$5)", [id, hash, label, JSON.stringify([h]), user.username]);
    await vendorRows(c, id, h); await logRow(c, user.username, { c: 'finance', id, op: 'finance.upload', label: 'رفع صورة أرصدة موردين للمراجعة: ' + label });
    return { id };
  });
}

// ---------- reviewing ----------
const day = (d) => { const [, m, n] = d.split('-').map(Number); return `${n} ${['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][m - 1]}`; };
const plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const uniq = (a) => [...new Set(a)];
const where = (r) => (r.cols ? { when: { from: r.from, to: r.to || r.asOf } } : { pages: [r.first, r.last] });
// What the owner sees before he approves: errors stop it, questions wait for his answer, the rest is for him to know.
// ids: the drafts looked at together (the files of one week).
export async function review(c, ids) {
  const { rows: B } = await c.query("SELECT id, name, state, seq, reports, choices, created_at FROM fin_batches WHERE state = 'approved' OR id = ANY($1) ORDER BY seq NULLS LAST, created_at, id", [ids]);
  const mine = B.filter((b) => ids.includes(b.id)), done = B.filter((b) => b.state === 'approved' && !ids.includes(b.id)), N = await names(c);
  const order = new Map(B.map((b, i) => [b.id, i + 1])), choices = new Map(B.map((b) => [b.id, b.choices])), out = new Map(mine.map((b) => [b.id, { id: b.id, name: b.name, state: b.state, reports: b.reports, stop: [], ask: [], note: [], skipped: 0, skippedAmount: 0 }]));
  for (const b of mine) b.reports.forEach((r, part) => { for (const e of r.photo ? photoStops(r).map((msg) => ({ msg })) : r.errors) out.get(b.id).stop.push({ part, title: r.title, ...where(r), msg: e.msg, ...(r.photo ? { photo: true } : {}) }); });
  for (const kind of ['sales', 'pay', 'bal', 'cost']) {
    const of = (list) => list.flatMap((b) => b.reports.map((r, part) => ({ ...r, part, batch: b.id })).filter((r) => r.kind === kind));
    const now = of(mine), past = of(done); if (!now.length) continue;
    const { rows } = await c.query(`SELECT ${FIELDS[kind]} FROM ${TABLE[kind]} s JOIN fin_batches b ON b.id = s.batch_id WHERE b.state = 'approved' OR b.id = ANY($1)`, [ids]);
    const { live, clash } = choose(kind, rows, order, choices, N), who = (r) => N.customer(r.customer_id), label = KINDS[kind];
    for (const b of mine) {
      const o = out.get(b.id), here = rows.filter((r) => r.batch_id === b.id); if (!now.some((r) => r.batch === b.id)) continue;
      for (const x of clash.filter((x) => x.batch === b.id)) {
        const total = (rs) => rs.reduce((n, r) => n + r.amount, 0), w = who(x.now[0]);
        o.ask.push({ key: x.key, choice: x.choice, no: x.no, type: x.type, customer: w?.name || '', rep: w?.rep || '', old: { n: x.old.length, total: total(x.old), date: x.old[0].date, customer: who(x.old[0])?.name || '' }, now: { n: x.now.length, total: total(x.now), date: x.now[0].date } });
      }
      if (kind === 'sales' || kind === 'pay') {
        const skip = here.filter((r) => !live.has(r.id)), asked = new Set(o.ask.map((a) => a.no)), dup = skip.filter((r) => !asked.has(r.no) || !r.no);
        o.skipped += dup.length; o.skippedAmount += dup.reduce((n, r) => n + r.amount, 0);
        if (dup.length) o.note.push({ code: 'dup', msg: `${kind === 'pay' ? (dup.length === 1 ? 'دفعة' : dup.length + ' دفعات') : dup.length === 1 ? 'سطر' : dup.length + ' سطر'} بـ${egp(Math.round(dup.reduce((n, r) => n + r.amount, 0) * 100))} ${dup.length === 1 ? 'موجود' + (kind === 'pay' ? 'ة' : '') + ' في ملف سابق، ومش ' + (kind === 'pay' ? 'هتتحسب' : 'هيتحسب') : 'موجودين في ملف سابق، ومش هيتحسبوا'} مرتين.`, rows: dup.slice(0, 12).map((r) => ({ no: r.no, date: r.date, customer: who(r)?.name || '', amount: r.amount })) });
      }
      if (kind === 'bal' || kind === 'cost') { // the same day or period in a newer report: that one counts
        const old = here.filter((r) => !live.has(r.id)); if (old.length) o.note.push({ code: 'newer', msg: kind === 'cost' ? 'تكلفة نفس الفترة موجودة في تقرير تاني أحدث، وهو اللي هيتحسب.' : `أرصدة ${uniq(old.map((r) => who(r)?.rep || '')).join('، ')} لنفس اليوم موجودة في تقرير تاني أحدث، وهو اللي هيتحسب.` });
        const gone = kind === 'bal' && rows.filter((r) => r.batch_id !== b.id && live.has(r.id) === false && here.some((h) => live.has(h.id) && h.as_of === r.as_of && key(who(h)?.rep || '') === key(who(r)?.rep || ''))); if (gone?.length) o.note.push({ code: 'replace', msg: `أرصدة ${uniq(gone.map((r) => who(r)?.rep || '')).join('، ')} يوم ${day(gone[0].as_of)} كانت مرفوعة قبل كده، والجديدة هتاخد مكانها.` });
      }
      if (kind === 'sales') for (const [part, rs] of group(here, (r) => r.part)) { // an invoice of another rep inside this rep's report
        const title = key(b.reports[part].title), reps = [...group(rs, (r) => key(who(r)?.rep || '')).values()].map((l) => [who(l[0])?.rep || '', l]).sort((a, z) => (title.includes(key(z[0])) - title.includes(key(a[0]))) || z[1].length - a[1].length);
        for (const [rep, list] of reps.slice(1)) o.note.push({ code: 'rep', msg: `${uniq(list.map((r) => r.no)).length === 1 ? 'فاتورة ' + list[0].no : uniq(list.map((r) => r.no)).length + ' فواتير'} لعميل ${rep}، ونازلة في تقرير ${reps[0][0]}. هتتحسب لـ${rep}.`, rows: [...group(list, (r) => r.no).values()].map((g) => ({ no: g[0].no, date: g[0].date, customer: who(g[0])?.name || '', amount: g.reduce((n, r) => n + r.amount, 0) })) });
      }
    }
    // the reports of one kind together: what is missing beside the last time
    const last = mine.filter((b) => now.some((r) => r.batch === b.id)).at(-1), note = (code, msg) => out.get(last.id).note.push({ code, msg }), end = (r) => r.to || r.asOf;
    const dates = uniq(now.map((r) => (r.from ? r.from + ' لـ ' + r.to : r.asOf))); if (dates.length > 1) note('dates', `تقارير الـ${label} مش بنفس الفترة: ${dates.join('، ')}.`);
    const firm = uniq(done.flatMap((b) => b.reports.map((r) => r.company)).filter(Boolean)), other = uniq(now.map((r) => r.company).filter((x) => firm.length && !firm.includes(x))); if (other.length) note('company', `اسم الشركة في التقرير «${other[0]}» مختلف عن اللي قبله «${firm[0]}». اتأكد إنه تبع أوركيم.`);
    if (past.length && kind !== 'cost') {
      const before = past.map(end).filter(Boolean).sort().at(-1), from = now.map((r) => r.from).filter(Boolean).sort()[0];
      if (from && from > plus(before, 1)) note('gap', `فيه أيام ناقصة: آخر ${label} عندنا لحد ${day(before)}، والملف ده بيبدأ من ${day(from)}.`);
      const reps = (test) => new Map(rows.filter(test).map((r) => [key(who(r)?.rep || ''), who(r)?.rep || ''])), nowReps = reps((r) => ids.includes(r.batch_id)), prev = new Set(past.filter((r) => end(r) === past.map(end).filter((d) => d < now.map(end).sort().at(-1)).sort().at(-1)).map((r) => r.batch + '|' + r.part));
      const gone = [...reps((r) => prev.has(r.batch_id + '|' + r.part))].filter(([k]) => !nowReps.has(k)).map((x) => x[1]);
      if (gone.length) note('missing', kind === 'bal' ? `مفيش مديونية لـ${gone.join('، ')} في التقرير ده، وكانوا موجودين المرة اللي فاتت. هيفضل آخر رصيد ليهم بتاريخه.` : `مفيش ${label} لـ${gone.join('، ')} في الملف ده، وكانوا موجودين المرة اللي فاتت. لو تقريرهم ناقص، ارفعه لوحده.`);
    }
  }
  // the reports that come once in a while: the newer one of the same period counts; and the three statements must say the same profit
  const same = (a, r) => a.kind === r.kind && (a.st || '') === (r.st || '') && (a.from || '') === (r.from || '') && (a.to || a.asOf) === (r.to || r.asOf) && (r.kind !== 'prof' || (a.reps || []).some((x) => (r.reps || []).map(key).includes(key(x))));
  const heads = (l) => l.flatMap((b) => b.reports.map((r) => ({ ...r, batch: b.id }))), past = heads(done), all = [...past, ...heads(mine)].filter((r) => r.kind === 'statement' && !r.errors.length);
  const last = (st, to, from) => all.filter((r) => r.st === st && (r.to || r.asOf) === to && (!from || r.from === from)).at(-1), money = (p) => egp(p);
  for (const b of mine) for (const [part, r] of b.reports.entries()) {
    const o = out.get(b.id); if (!ROWS.includes(r.kind) || r.errors.length) continue;
    if (r.kind !== 'clist' && past.some((a) => same(a, r))) o.note.push({ code: 'replace', msg: `«${KINDS[r.kind]}» لنفس ${r.asOf ? 'اليوم' : 'الفترة'} مرفوع قبل كده، والجديد هياخد مكانه.` });
    if (r.kind !== 'statement') continue;
    const to = r.to || r.asOf, bs = last('bs', to), pnl = last('pnl', to, r.st === 'cf' ? r.from : to.slice(0, 5) + '01-01'), cf = last('cf', to, r.st === 'pnl' ? r.from : to.slice(0, 5) + '01-01'), mineP = r.said.net;
    for (const x of [bs, pnl, cf]) if (x && x.st !== r.st && x.said.net !== mineP && (x.from || r.from || '').endsWith('-01-01')) {
      const msg = `صافي الربح في ${ST[r.st]} ${money(mineP || 0)}، وفي ${ST[x.st]} ${money(x.said.net || 0)}`;
      // month by month and years back: the books may have been corrected since the other one was printed
      if (r.cols && x.batch !== b.id) o.note.push({ code: 'net', msg: `${msg} لحد ${to}. لو الدفاتر اتعدلت من ساعة ما رفعت القديمة، ده طبيعي.` }); else o.stop.push({ part, title: r.title, ...where(r), msg: msg + ' لنفس الفترة. لازم يبقوا رقم واحد.' });
    }
    if (bs && cf && [bs, cf].some((x) => x.batch === b.id && x.st === r.st) && r.st === (heads(mine).some((x) => x.st === 'cf' && x.to === to) ? 'cf' : 'bs') && cf.said.end !== bs.said['Checking/Savings']) o.note.push({ code: 'cash', msg: `النقدية آخر المدة في التدفقات ${money(cf.said.end)}، وفي الميزانية ${money(bs.said['Checking/Savings'] || 0)}. الفرق ${money(Math.abs(cf.said.end - (bs.said['Checking/Savings'] || 0)))} غالبًا حساب متسجل بره الخزن والبنوك.` });
    const firm = uniq([...past, ...heads(mine)].filter((x) => x.kind !== 'statement').map((x) => x.company).filter(Boolean)); if (!r.company) o.ask.push({ key: 'company', q: 'القايمة دي مش مكتوب عليها اسم الشركة. هي تبع أوركيم؟', yes: 'أيوه، تبع أوركيم', choice: b.choices.company || null }); else if (firm.length && !firm.includes(r.company)) o.ask.push({ key: 'company', q: `القايمة دي مكتوب عليها «${r.company}»، والتقارير التانية «${firm[0]}». هي تبع أوركيم؟`, yes: 'أيوه، تبع أوركيم', choice: b.choices.company || null });
  }
  // the costs: what the file says beside what we go by. Nothing changes before he says so, item by item or all at once
  if (mine.some((b) => b.reports.some((r) => ['cost', 'clist'].includes(r.kind)))) for (const [id, k] of await costChanges(c, (i) => N.item(i) || { id: i, name: '' }, mine.map((b) => b.id))) {
    const o = out.get(id); o.costs = { src: k.src, from: k.from, to: k.to, changed: k.changed, add: k.add, same: k.same.length }; o.sameCosts = k.same;
    if (k.old) o.note.push({ code: 'oldcost', msg: `${k.old === 1 ? 'منتج' : k.old + ' منتج'} عندنا ${k.old === 1 ? 'ليه' : 'ليهم'} تكلفة من تقرير أحدث. التكلفة اللي هنا هتتسجل لفترتها بس، وتكلفة النهارده مش هتتغير.` });
  }
  for (const b of mine) for (const r of b.reports) if (r.unknown?.length) out.get(b.id).note.push({ code: 'unknown', msg: `${r.unknown.length === 1 ? 'اسم' : r.unknown.length + ' اسم'} مش موجود في منتجاتنا، فمش هيتحسب: ${r.unknown.slice(0, 30).join('، ')}${r.unknown.length > 30 ? '…' : ''}.` });
  for (const o of out.values()) { o.ask = o.ask.filter((a, i, l) => l.findIndex((x) => x.key === a.key) === i); o.note = o.note.filter((a, i, l) => l.findIndex((x) => x.msg === a.msg) === i); }
  return [...out.values()];
}
// Names the owner is asked about once: printed cut («...») while there is a full name of the same rep it may be.
// Two full names are two customers in QuickBooks, however near they look, so nothing is asked about them.
const mix = (s) => [...s].sort().join(''), full = (a) => a.sub || a.name;
const starts = (a, b) => { const x = key(a), y = key(b); return x.length > 2 && y.length > x.length && (y.startsWith(x) || mix(y.slice(0, x.length)) === mix(x)); };
export async function openNames(c = pool, N) {
  N ||= await names(c);
  const used = new Set((await c.query("SELECT DISTINCT s.customer_id AS id FROM (SELECT customer_id, batch_id FROM fin_sales UNION SELECT customer_id, batch_id FROM fin_payments UNION SELECT customer_id, batch_id FROM fin_balances) s JOIN fin_batches b ON b.id = s.batch_id WHERE b.state <> 'cancelled'")).rows.map((r) => r.id));
  const all = N.customers.filter((a) => used.has(a.id) && !a.same_as);
  return all.filter((a) => a.cut && !a.settled).map((a) => ({ id: a.id, name: full(a), rep: a.rep, like: all.filter((b) => !b.cut && key(b.rep) === key(a.rep) && starts(full(a), full(b))).slice(0, 6).map((b) => ({ id: b.id, name: full(b) })) })).filter((a) => a.like.length);
}

// ---------- actions ----------
const idList = (v) => { const a = Array.isArray(v) ? uniq(v) : []; if (!a.length || a.length > 40 || a.some((x) => typeof x !== 'string' || !/^[a-z0-9]{10,40}$/.test(x))) throw bad('طلب غير صالح.'); return a; };
export const OPS = {
  async approve({ c, user }, { ids }) {
    ids = idList(ids);
    const { rows } = await c.query('SELECT id, name, state FROM fin_batches WHERE id = ANY($1)', [ids]);
    if (rows.length !== ids.length) throw new OpError(409, 'gone', 'فيه ملف منهم اتمسح. حدّث الصفحة.');
    if (rows.some((r) => r.state !== 'draft')) throw new OpError(409, 'changed', 'فيه ملف منهم اتعمد أو اتلغى قبل كده. حدّث الصفحة.');
    const R = await review(c, ids), stop = R.find((r) => r.stop.length), ask = R.find((r) => r.ask.some((a) => !a.choice));
    if (stop) throw bad(stop.stop[0].photo ? `«${stop.name}»: ${stop.stop[0].msg}` : `«${stop.name}» فيه أرقام مش راكبة، ومينفعش يتعتمد.`);
    if (ask) throw bad(`«${ask.name}» فيه سؤال لسه مستني إجابتك.`);
    const cost = R.find((r) => r.costs?.changed.some((x) => !x.choice)); if (cost) throw bad(`«${cost.name}» فيه تكاليف متغيرة لسه ماقلتش هنغيّرها ولا لأ.`);
    // what moved by less than he is asked about stays as it was, and that is written down, so it stays so later too
    for (const r of R) if (r.sameCosts?.length) await c.query('UPDATE fin_batches SET choices = $2::jsonb || choices WHERE id = $1', [r.id, JSON.stringify(Object.fromEntries(r.sameCosts.map((i) => [costKey(i), 'old'])))]);
    let { n } = (await c.query('SELECT coalesce(max(seq), 0)::int AS n FROM fin_batches')).rows[0];
    for (const r of R) await c.query("UPDATE fin_batches SET state = 'approved', seq = $2, approved_at = now(), approved_by = $3 WHERE id = $1", [r.id, ++n, user.username]);
    await relive(c);
    return { label: 'اعتماد تقارير: ' + rows.map((r) => r.name).join('، ') };
  },
  async cancel({ c, user }, { id }) {
    const [i] = idList([id]), r = (await c.query("UPDATE fin_batches SET state = 'cancelled', cancelled_at = now(), cancelled_by = $2 WHERE id = $1 AND state = 'approved' RETURNING name", [i, user.username])).rows[0];
    if (!r) throw new OpError(409, 'changed', 'الملف ده مش معتمد دلوقتي. حدّث الصفحة.');
    await relive(c);
    return { label: 'إلغاء رفع التقرير: ' + r.name };
  },
  async drop({ c }, { id }) { // a draft that was never approved leaves nothing behind
    const [i] = idList([id]), r = (await c.query("DELETE FROM fin_batches WHERE id = $1 AND state = 'draft' RETURNING name, file_id", [i])).rows[0];
    if (!r) throw new OpError(409, 'changed', 'المسودة دي مبقتش موجودة. حدّث الصفحة.');
    await c.query('DELETE FROM fin_files f WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM fin_batches WHERE file_id = f.id)', [r.file_id]);
    return { label: 'مسح مسودة تقرير: ' + r.name };
  },
  // the changed costs of a draft: take the new one or keep ours, for the items he pressed
  async costpick({ c }, { id, items, choice }) {
    const [i] = idList([id]); if (!['old', 'new'].includes(choice) || !Array.isArray(items) || !items.length || items.length > 5000 || items.some((x) => typeof x !== 'string' || !/^[a-z0-9]{10,40}$/.test(x))) throw bad('طلب غير صالح.');
    const r = (await c.query("UPDATE fin_batches SET choices = choices || $2::jsonb WHERE id = $1 AND state = 'draft' RETURNING name", [i, JSON.stringify(Object.fromEntries(items.map((x) => [costKey(x), choice])))])).rows[0];
    if (!r) throw new OpError(409, 'changed', 'الملف ده مبقاش مسودة. حدّث الصفحة.');
    return { label: '' };
  },
  async choose({ c }, { id, key: k, choice }) {
    const [i] = idList([id]); if (!['old', 'new', 'both'].includes(choice) || typeof k !== 'string' || k.length > 200) throw bad('طلب غير صالح.');
    const r = (await c.query("UPDATE fin_batches SET choices = choices || jsonb_build_object($2::text, $3::text) WHERE id = $1 AND state = 'draft' RETURNING name", [i, k, choice])).rows[0];
    if (!r) throw new OpError(409, 'changed', 'الملف ده مبقاش مسودة. حدّث الصفحة.');
    return { label: '' };
  },
  // the table of a photo after the owner went over it: whole, the way it is on his screen
  async photo({ c }, { id, asOf, rows, total, noTotal }) {
    const [i] = idList([id]), money = (v) => v === null || (Number.isSafeInteger(v) && Math.abs(v) <= 1e13);
    if (!Array.isArray(rows) || rows.length > 300 || rows.some((r) => !r || typeof r.name !== 'string' || r.name.length > 160 || !money(r.v)) || !money(total) || typeof noTotal !== 'boolean' || !(asOf === null || (/^20\d\d-\d\d-\d\d$/.test(asOf) && new Date(asOf + 'T00:00:00Z').toJSON()?.slice(0, 10) === asOf))) throw bad('فيه رقم أو تاريخ مش مظبوط في الجدول. راجعه.');
    const b = (await c.query("SELECT name, reports FROM fin_batches WHERE id = $1 AND state = 'draft' FOR UPDATE", [i])).rows[0]; if (!b?.reports[0]?.photo) throw new OpError(409, 'changed', 'الملف ده مبقاش مسودة. حدّث الصفحة.');
    const h = vendorHead(b.reports[0].last, { rows: rows.map((r) => ({ name: clean(r.name), v: r.v, sure: true })).filter((r) => r.name || r.v != null), total, noTotal: noTotal && total === null }, asOf);
    await c.query('UPDATE fin_batches SET reports = $2 WHERE id = $1', [i, JSON.stringify([h])]); await vendorRows(c, i, h);
    return { label: 'مراجعة جدول الصورة: ' + b.name };
  },
  // a cut name: it is this customer (to), or it is a customer of its own
  async name({ c }, { id, to }) {
    const [i] = idList([id]), N = await names(c), a = N.customers.find((x) => x.id === i), b = to == null ? null : N.customers.find((x) => x.id === to);
    if (!a || (to != null && (!b || b.id === a.id || b.same_as || key(a.rep) !== key(b.rep)))) throw bad('الاسم ده مش موجود. حدّث الصفحة.');
    await c.query('UPDATE fin_customers SET same_as = $2, settled = true WHERE id = $1', [i, b?.id || null]);
    await relive(c);
    return { label: b ? `«${a.sub || a.name}» هو «${b.sub || b.name}»` : `«${a.sub || a.name}» عميل لوحده` };
  },
};
// What the owner says about a customer, an invoice, a supplier, an account; and the limits of the rules. One line for each.
export const marks = async (c = pool, kind) => (await c.query('SELECT id, kind, data, at, by FROM fin_marks WHERE $1::text IS NULL OR kind = $1 ORDER BY at, id', [kind || null])).rows;
export async function mark(c, user, kind, k, data) {
  const id = idOf('m:' + kind + ':' + k); if (data === null) return c.query('DELETE FROM fin_marks WHERE id = $1', [id]);
  await c.query('INSERT INTO fin_marks (id, kind, data, by) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, at = now(), by = EXCLUDED.by', [id, kind, JSON.stringify({ ...data, k }), user.username]);
}
const words = (v, n = 200) => { if (typeof v !== 'string' || !v.trim() || v.length > n) throw bad('طلب غير صالح.'); return v; };
Object.assign(OPS, {
  // a barter customer («mixed»: he also pays cash), or an ordinary one again
  async kind({ c }, { id, kind }) {
    const [i] = idList([id]); if (!['normal', 'mixed', 'prepaid'].includes(kind)) throw bad('طلب غير صالح.');
    const N = await names(c), a = N.mains.get(N.customer(i)?.main || i); if (!a) throw bad('العميل ده مش موجود. حدّث الصفحة.');
    await c.query('UPDATE fin_customers SET kind = $2 WHERE id = ANY($1)', [N.customers.filter((x) => x.main === a.id).map((x) => x.id), kind]);
    return { label: `«${a.name}» ${{ normal: 'بقى عميل عادي', mixed: 'بقى عميل مقايضة', prepaid: 'بقى عميل بيدفع مقدم' }[kind]}` };
  },
  async invoice({ c, user }, { key: k, as }) {
    words(k); if (![null, 'barter', 'sale'].includes(as)) throw bad('طلب غير صالح.'); await mark(c, user, 'inv', k, as && { as });
    return { label: `فاتورة ${k.split('|')[1]}: ${as === 'barter' ? 'مقايضة' : as === 'sale' ? 'بيع عادي' : 'من غير علامة'}` };
  },
  // a supplier who is also a customer (to: the customer), or who is not (to: ''); null forgets the answer
  async vendor({ c, user }, { name, to }) {
    words(name); if (to) { idList([to]); if (!(await names(c)).mains.has(to)) throw bad('العميل ده مش موجود. حدّث الصفحة.'); } else if (to !== '' && to !== null) throw bad('طلب غير صالح.');
    await mark(c, user, 'vendor', key(name), to === null ? null : { name, to }); return { label: `المورد «${name}» ${to ? 'هو عميل عندنا' : to === '' ? 'مورد بس' : 'اتشال ربطه'}` };
  },
  async limits({ c, user }, { set }) {
    if (!set || typeof set !== 'object' || Object.keys(set).length > 30 || Object.entries(set).some(([k, v]) => !/^[a-z]{2,20}$/.test(k) || typeof v !== 'number' || !(v >= 0 && v <= 1e7))) throw bad('اكتب أرقام صحيحة.');
    await mark(c, user, 'limits', 'all', { set }); return { label: 'تعديل حدود قرارات الأسبوع' };
  },
  async accounts({ c, user }, { map }) {
    if (!map || typeof map !== 'object' || Object.keys(map).length > 400 || Object.entries(map).some(([k, v]) => k.length > 300 || !['fix', 'var'].includes(v))) throw bad('طلب غير صالح.');
    const old = (await marks(c, 'acct'))[0]?.data.map || {}; await mark(c, user, 'acct', 'all', { map: { ...old, ...map } }); return { label: 'تأكيد أنواع المصاريف' };
  },
});
// done(collections): told after the save which records of the warehouses changed with it
export async function finOp(user, { op, opId, data }, done = () => {}) {
  if (!Object.hasOwn(OPS, op) || !data || typeof data !== 'object' || Array.isArray(data) || typeof opId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(opId)) throw bad('طلب غير صالح.');
  const hash = sha(JSON.stringify(['finance.' + op, data]));
  let touched = new Set(); const out = await inTx(async (tx) => {
    const c = tx.client, { rows } = await c.query('SELECT username, hash, result FROM ops WHERE id = $1', [opId]);
    if (rows[0]) { if (rows[0].username !== user.username || rows[0].hash !== hash) throw new OpError(409, 'op_reused', 'العملية دي اتقفلت. حدّث الصفحة وجرّب تاني.'); return { ...rows[0].result, repeat: true }; }
    const { label } = await OPS[op]({ c, user, tx }, data), result = { ok: true }, changes = tx.changes(); touched = await tx.flush(user.username);
    if (label) await logRow(c, user.username, { c: 'finance', id: String(data.id || '*').slice(0, 80), op: 'finance.' + op, label, opId, changes: changes.slice(0, 600) });
    await c.query('INSERT INTO ops (id, username, name, hash, result) VALUES ($1,$2,$3,$4,$5)', [opId, user.username, 'finance.' + op, hash, JSON.stringify(result)]);
    return result;
  });
  done(touched); return out;
}
