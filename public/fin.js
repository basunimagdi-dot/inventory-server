// «التحليل المالي»: the screens. All the numbers come ready from the server; nothing is calculated here but widths and signs.
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const F = (n) => { const v = Math.round((Number(n) || 0) * 100) / 100 || 0; return v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }); };
  const N0 = (n) => `<bdi dir="ltr" class="fnum">${Math.round(Number(n) || 0).toLocaleString('en-US')}</bdi>`; // on the big cards: whole pounds
  const N = (n, c = '') => `<bdi dir="ltr" class="fnum ${c}">${F(n)}</bdi>`, pct = (v, d = 0) => `<bdi dir="ltr" class="fnum">${(v * 100).toFixed(d)}%</bdi>`;
  const MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const D = (d, y) => { if (!d) return ''; const [Y, m, n] = d.split('-').map(Number); return `${n} ${MON[m - 1]}${y ? ' ' + Y : ''}`; };
  const span = (p, y = true) => (p.from === p.to ? D(p.from, y) : p.from.slice(0, 7) === p.to.slice(0, 7) ? `من ${Number(p.from.slice(8))} لـ${D(p.to, y)}` : `من ${D(p.from, p.from.slice(0, 4) !== p.to.slice(0, 4))} لـ${D(p.to, y)}`);
  const count = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : `<bdi dir="ltr">${n}</bdi> ${n % 100 >= 3 && n % 100 <= 10 ? few : many}`);
  const invoices = (n) => count(n, 'فاتورة واحدة', 'فاتورتين', 'فواتير', 'فاتورة'), pays = (n) => count(n, 'دفعة واحدة', 'دفعتين', 'دفعات', 'دفعة'), reps = (n) => count(n, 'مندوب واحد', 'مندوبين', 'مندوبين', 'مندوب');
  const norm = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).toLowerCase().replace(/[\u064b-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  const KIND = { sales: 'المبيعات', pay: 'التحصيل', bal: 'مديونية العملاء', vendor: 'أرصدة الموردين', cost: 'تكلفة الأصناف', statement: 'قوايم مالية' };
  const css = `
.fin td a,.fin p a{color:var(--a)}
.fin{--s1:light-dark(#257de0,#338ced);--s2:light-dark(#f47230,#e76624);--okb:light-dark(#e4f4ea,#1b3a29);--amb:light-dark(#fdf3df,#3a3018);--amt:light-dark(#8a5600,#f2c14e);font-size:15px;line-height:1.6}
.fin h2{font-size:20px;margin:0}.fin h3{font-size:16px;margin:0 0 2px}.fin .fsub{color:var(--mut);font-size:14px;margin:0 0 12px}.fin p{margin:0 0 8px}
.ftabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid var(--line2);margin-bottom:14px}
.ftabs button{flex:none;border:0;border-radius:0;background:none;color:var(--mut);padding:0 12px;min-height:46px;border-bottom:3px solid transparent;font-weight:600;font-size:15px}
.ftabs button[aria-selected=true]{color:var(--ink);border-color:light-dark(#714B67,#c79bbb)}
.fhead{display:flex;align-items:end;justify-content:space-between;gap:10px 16px;flex-wrap:wrap;margin-bottom:12px}.fhead .fsub{margin:0}.fhead select{min-height:42px;width:auto;max-width:100%}
.fcard{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:var(--sh)}
.fk{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-bottom:14px}
.fk>*{display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:0;text-align:start;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;box-shadow:var(--sh);color:var(--txt);font-weight:400;white-space:normal;min-height:0;font-size:14px;line-height:1.5}
.fk button:hover{border-color:var(--a)}.fk b{display:block;font-size:22px;color:var(--ink);line-height:1.4;font-weight:700}.fk small{display:block;color:var(--mut);font-size:13px}
.fnum{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums;white-space:nowrap}.fneg{color:var(--r)}
.fin .up{color:var(--ok);font-weight:600}.fin .fdn{color:var(--r);font-weight:600}.fin small.am,.fin .am{color:var(--amt)}
.ftag{display:inline-block;border-radius:20px;padding:1px 10px;font-size:13px;font-weight:600;background:var(--soft);color:var(--txt);white-space:nowrap}.ftag.ok{background:var(--okb);color:var(--ok)}.ftag.am{background:var(--amb);color:var(--amt)}.ftag.r{background:var(--rm);color:var(--r)}
.ftb{width:100%;border-collapse:collapse;font-size:14px}.ftb th{color:var(--mut);font-weight:600;text-align:start;font-size:13px;background:none}.ftb th,.ftb td{padding:9px 6px;border-bottom:1px solid var(--line);vertical-align:top;text-align:start}.ftb tr:last-child td{border-bottom:0}
.ftb td:first-child{color:var(--ink);font-weight:600}.ftb td small{display:block;color:var(--mut);font-weight:400;font-size:13px}.ftb tr[data-go]{cursor:pointer}.ftb tr[data-go]:hover td{background:var(--soft)}
.fin tfoot td,.ftb .ftot td{font-weight:700;color:var(--ink);border-top:2px solid var(--line2)}
.flg{display:flex;gap:16px;font-size:14px;margin:4px 0 8px;flex-wrap:wrap}.flg i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-inline-end:6px;vertical-align:-1px}
.fg{display:grid;grid-template-columns:130px 1fr;gap:4px 10px;align-items:center;padding:7px 4px;width:100%;border:0;background:none;color:var(--txt);font-weight:400;font-size:14px;text-align:start;white-space:normal;border-radius:8px;min-height:0}.fg:hover{background:var(--soft)}
.fg .bars{display:grid;gap:2px}.fb{display:flex;align-items:center;gap:8px;font-size:13px;min-height:18px}.fb i{height:14px;border-radius:4px 0 0 4px;flex:none;min-width:2px}
.fduo{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:14px}.fduo>.fcard{margin:0}
.fodd{border-top:1px solid var(--line);padding:10px 0}.fodd:first-of-type{border-top:0}.fodd b{color:var(--ink)}.fodd p{margin:0}
.fbtns{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.fbtns button[aria-pressed=true]{background:var(--okb);color:var(--ok);border-color:currentColor;font-weight:700}
.fbig{background:light-dark(#714B67,#8a5f7f);color:#fff;border-radius:10px;min-height:46px;padding:6px 22px;font-weight:700}.fbig:disabled{opacity:.5}
.fdrop{display:flex;flex-direction:column;align-items:center;gap:4px;border:2px dashed var(--line2);border-radius:14px;padding:22px 14px;text-align:center;cursor:pointer;background:var(--soft)}.fdrop.on,.fdrop:hover{border-color:var(--a)}.fdrop b{color:var(--a);font-size:16px}.fdrop input{position:absolute;opacity:0;width:1px;height:1px}.fdrop:focus-within{outline:2px solid var(--a)}
.ftool{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.ftool input{flex:2 1 180px}.ftool select{flex:1 1 140px}
.fdlg{width:min(720px,calc(100vw - 20px));max-height:88dvh;border:0;border-radius:16px;padding:0;background:var(--card);color:var(--txt)}.fdlg::backdrop{background:#0008}.fdlg .in{display:block;padding:0 16px 18px}
.fdlg header{position:sticky;top:0;background:var(--card);display:flex;justify-content:space-between;align-items:start;gap:10px;padding:14px 16px 10px;border-bottom:1px solid var(--line);z-index:1;margin-bottom:10px}
.fdoc{border:1px solid var(--line);border-radius:10px;margin-bottom:8px}.fdoc summary{display:flex;justify-content:space-between;gap:10px;padding:10px 12px;cursor:pointer;list-style:none;align-items:start}.fdoc summary::-webkit-details-marker{display:none}.fdoc summary small{display:block;color:var(--mut);font-size:13px}.fdoc summary b{color:var(--ink)}.fdoc .ftb{margin:0 12px 8px;width:calc(100% - 24px)}.fdoc tr.off td{opacity:.55}
@media(max-width:900px){.fk{grid-template-columns:1fr 1fr}.fk>:first-child{grid-column:1/-1}}
@media(max-width:760px){.fk b{font-size:20px}.fk>*{padding:11px 12px}.fduo{grid-template-columns:1fr}.fg{grid-template-columns:96px 1fr}.fcard{padding:14px 12px}
.ftb.fstk thead{display:none}.ftb.fstk tr{display:grid;grid-template-columns:1fr 1fr;gap:4px 14px;padding:12px 0;border-bottom:1px solid var(--line)}.ftb.fstk tr:last-child{border:0}.ftb.fstk td{border:0;padding:0}.ftb.fstk td:first-child{grid-column:1/-1;font-size:15px}.ftb.fstk td[data-l]::before{content:attr(data-l);display:block;color:var(--mut);font-size:13px;font-weight:400}}`;

  // ---------- talking to the server ----------
  const ME = () => window.__ME || {};
  class Said extends Error {}
  async function call(url, body, type) {
    const head = { ...(ME().key ? { 'X-Account': ME().key } : {}), ...(body === undefined ? {} : { 'X-App': '1', 'Content-Type': type || 'application/json' }) };
    let r; try { r = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: head, body: body === undefined ? undefined : type ? body : JSON.stringify(body), cache: 'no-store' }); } catch { throw new Error('net'); }
    if (r.status === 401) { location.href = '/login'; throw new Said('سجّل دخول الأول.'); }
    let j = null; try { j = await r.json(); } catch { /* a page of the web server, not ours */ }
    if (!r.ok) { if (r.status >= 500 && !j?.message) throw new Error('net'); throw new Said(j?.message || (r.status === 413 ? 'الملف كبير قوي.' : 'حصلت مشكلة. جرّب تاني.')); }
    if (!j) throw new Error('net');
    return j;
  }
  // The same action again after a lost reply carries the same number, so it is never done twice.
  const open = new Map(), nid = () => [...crypto.getRandomValues(new Uint8Array(15))].map((b) => b.toString(16).padStart(2, '0')).join('');
  async function act(op, data) {
    const k = op + JSON.stringify(data), opId = open.get(k) || nid(); open.set(k, opId);
    for (let i = 0; ; i++) {
      try { const r = await call('/api/finance/op', { op, opId, data }); open.delete(k); return r; } catch (e) {
        if (e instanceof Said) { open.delete(k); throw e; }
        if (i >= 2) throw new Said('مفيش رد من السيرفر. اتأكد من النت ودوس تاني، ومش هتتعمل مرتين.');
        await new Promise((ok) => setTimeout(ok, 1500));
      }
    }
  }
  const why = (e) => (e instanceof Said ? e.message : 'مفيش اتصال بالسيرفر. اتأكد من النت وجرّب تاني.');

  // ---------- state ----------
  let root = null, api = { toast: (m) => alert(m), ask: async (t) => confirm(t) }, S = null, V = null, R = [], tab = 'week', at = null, busy = false, turn = 0;
  const TABS = [['week', 'الأسبوع'], ['coll', 'التحصيل'], ['sales', 'المبيعات'], ['up', 'رفع التقارير']];
  const list = { q: '', rep: '', all: false, items: false, buyers: false, spread: false };

  async function show(el, tools) {
    root = el; api = { ...api, ...tools };
    if (!$('#finCss')) { const s = document.createElement('style'); s.id = 'finCss'; s.textContent = css; document.head.append(s); }
    if (S) draw();
    await load();
  }
  async function load() {
    const t = ++turn;
    try {
      const s = await call('/api/finance/state'), drafts = s.files.filter((f) => f.state === 'draft').map((f) => f.id), p = at && s.periods.find((x) => x.from === at.from && x.to === at.to);
      const [v, r] = await Promise.all([s.reports ? call('/api/finance/view' + (p ? `?from=${p.from}&to=${p.to}` : '')) : null, drafts.length ? call('/api/finance/review?ids=' + drafts.join(',')) : []]);
      if (t !== turn) return; // a newer reading is on its way
      S = s; V = v?.empty ? null : v; R = r; if (!V && tab !== 'up') tab = 'up'; draw();
    } catch (e) { if (t === turn && !S) root.innerHTML = `<div class="empty">${esc(why(e))}<br><button data-re style="margin-top:10px">جرّب تاني</button></div>`; else if (t === turn) api.toast(why(e)); }
  }
  const head = (h, sub, pick = true) => `<div class="fhead"><div><h2>${h}</h2><p class="fsub">${sub}</p></div>${pick && V && S.periods.length > 1 ? `<label><span class="fsub">الفترة</span> <select data-period>${S.periods.map((p) => `<option value="${p.from}|${p.to}"${p.from === V.period.from && p.to === V.period.to ? ' selected' : ''}>${span(p)}</option>`).join('')}</select></label>` : ''}</div>`;
  function draw() {
    const y = root.dataset.tab === tab ? null : 0; root.dataset.tab = tab;
    const f = document.activeElement?.dataset?.keep, pos = f && document.activeElement.selectionStart;
    root.innerHTML = `<div class="fin"><div class="ftabs" role="tablist">${TABS.map(([k, n]) => `<button role="tab" data-t="${k}" aria-selected="${k === tab}">${n}${k === 'up' && R.length ? ` <span class="ftag am">${R.length}</span>` : ''}</button>`).join('')}</div>${{ week, coll, sales, up }[tab]()}</div>`;
    if (f) { const i = $(`[data-keep="${f}"]`, root); if (i) { i.focus(); if (pos != null) try { i.setSelectionRange(pos, pos); } catch { /* a list */ } } }
    if (y === 0) scrollTo(0, 0);
  }
  const row = (cells, go = '') => `<tr${go}>${cells.map((c, i) => (Array.isArray(c) ? `<td data-l="${c[0]}">${c[1]}</td>` : `<td>${c}</td>`)).join('')}</tr>`;
  const go = (by, id, title) => ` data-go="${by}" data-id="${esc(id)}" data-title="${esc(title)}" tabindex="0" role="button"`;
  const table = (heads, rows, foot = '', stack = true) => `<table class="ftb${stack ? ' fstk' : ''}"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}${foot}</tbody></table>`;
  const more = (k, n) => (n > 0 || list[k] ? `<div class="fbtns"><button data-more="${k}">${list[k] ? 'اعرض أقل' : 'اعرض الكل'}</button></div>` : '');
  const move = (c, good = true) => (c == null ? '' : Math.abs(c) < 0.005 ? '<small>زي الأسبوع اللي قبله</small>' : `<small><span class="${c > 0 === good ? 'up' : 'fdn'}">${c > 0 ? '▲' : '▼'} ${pct(Math.abs(c))}</span> عن الفترة اللي قبلها</small>`);
  const namesOf = (l) => l.map((r) => esc(r.name ?? r)).join('، ');
  const missing = (m, w) => (m?.length ? `<small class="am">ناقص ${w} ${m.length > 2 ? reps(m.length) : namesOf(m)}</small>` : '');

  // ---------- screens ----------
  function week() {
    const v = V, s = v.sales, c = v.pay, d = v.debt, old = d?.days.filter((x) => x.day !== d.whole) || [];
    const kp = [];
    if (s) kp.push(`<button${go('all', 'sales', 'كل فواتير الفترة')}><span>المبيعات</span><b>${N0(s.total)}</b><small>${invoices(s.docs)}${s.returnDocs ? ' (منهم ' + s.returnDocs + ' مرتجع)' : ''}</small>${move(s.change)}${missing(s.missing, 'مبيعات')}</button>`);
    if (c) kp.push(`<button${go('all', 'pay', 'كل دفعات الفترة')}><span>التحصيل</span><b>${N0(c.total)}</b><small>${pays(c.count)}</small>${move(c.change)}${missing(c.missing, 'تحصيل')}</button>`);
    if (v.ratio) kp.push(`<div><span>التحصيل ÷ المبيعات</span><b>${pct(v.ratio.value)}</b><small>${v.ratio.partial ? `لـ${reps(v.ratio.reps)} ليهم التقريرين` : v.ratio.value >= 1 ? 'التحصيل أعلى من البيع' : 'التحصيل أقل من البيع'}</small></div>`);
    if (d) kp.push(`<button data-t="coll"><span>المديونية</span><b>${N0(d.owed)}</b><small>اللي لينا عند العملاء</small>${old.length ? `<small class="am">منها أرصدة من ${old.map((x) => D(x.day)).join(' و')}</small>` : ''}</button>`);
    if (s) kp.push(`<button${go('adj', '*', 'الخصومات')}><span>الخصومات</span><b>${N0(-s.discount)}</b><small>${s.discountPct == null ? '' : pct(s.discountPct, 1) + ' من البيع قبل الخصم'}</small></button>`);
    const notes = []; if (c?.missing.length) notes.push(`<p><span class="ftag am">تقارير ناقصة</span> مفيش تقرير تحصيل لـ${namesOf(c.missing)}. لو حصّلوا حاجة، ارفع تقريرهم وهيتضاف لوحده.</p>`);
    if (s?.missing.length) notes.push(`<p><span class="ftag am">تقارير ناقصة</span> مفيش تقرير مبيعات لـ${namesOf(s.missing)}.</p>`);
    for (const o of old) notes.push(`<p><span class="ftag am">رصيد قديم</span> ${namesOf(o.reps)}: آخر رصيد ليهم ${N(o.total)} يوم ${D(o.day)}.</p>`);
    if (c?.skipped) notes.push(`<p>تقرير التحصيل نفسه إجماليه ${N(c.reported)}، منهم ${N(c.skipped)} اتحسبوا في الفترة اللي قبلها.</p>`);
    if (s?.skipped) notes.push(`<p>تقرير المبيعات نفسه إجماليه ${N(s.reported)}، منهم ${N(s.skipped)} اتحسبوا في ملف سابق.</p>`);
    const max = Math.max(1, ...v.reps.flatMap((r) => [r.sales || 0, r.pay || 0])), bar = (x, k, none) => `<div class="fb">${x == null ? `<span class="fsub" style="margin:0">${none}</span>` : `<i style="width:${Math.max(0, x) / max * 72}%;background:var(--s${k})"></i>${N(x)}`}</div>`;
    return head('الأسبوع في نظرة', span(v.period)) + `<div class="fk">${kp.join('')}</div>${notes.length ? `<div class="fcard">${notes.join('')}</div>` : ''}${check()}` +
      (v.reps.some((r) => r.sales != null || r.pay != null) ? `<div class="fcard"><h3>كل مندوب: باع كام وحصّل كام</h3><p class="fsub">بالجنيه. دوس على المندوب تشوف فواتيره ودفعاته.</p><div class="flg"><span><i style="background:var(--s1)"></i>مبيعات</span><span><i style="background:var(--s2)"></i>تحصيل</span></div>${v.reps.filter((r) => r.sales != null || r.pay != null).map((r) => `<button class="fg"${go('rep', r.id, r.name)}><span>${esc(r.name)}</span><div class="bars">${v.sales ? bar(r.sales, 1, 'مفيش بيع') : ''}${v.pay ? bar(r.pay, 2, r.noPay ? 'تقرير التحصيل ناقص' : 'مفيش تحصيل') : ''}</div></button>`).join('')}</div>` : '');
  }
  // what he owed + bought - paid = what he owes: where it doesn't, a paper is missing from the reports
  function check() {
    const c = V.check; if (!c) return '';
    const owes = (n) => (Math.abs(n) < 0.005 ? 'يبقى رصيده صفر' : n > 0 ? `يبقى عليه ${N(n)}` : `يبقى ليه عندنا ${N(-n)}`);
    const say = (o) => {
      const facts = `${o.open < 0 ? 'كان ليه عندنا' : 'كان عليه'} ${N(Math.abs(o.open))}، واشترى بـ${N(o.sold)}، ودفع ${N(o.paid)}. المفروض ${owes(o.open + o.sold - o.paid)}، والتقرير كاتب ${o.close ? 'إن ' + owes(o.close).replace('يبقى ', '') : 'إن رصيده صفر'}.`;
      return `<div class="fodd"><p><b>${esc(o.name)}</b> <span class="ftag">${esc(o.rep)}</span></p><p>${facts}</p><p class="am">${o.diff < 0 ? `غالبًا فيه فاتورة بـ${N(-o.diff)} مش موجودة في تقرير المبيعات.` : `غالبًا فيه دفعة أو مرتجع بـ${N(o.diff)} مش موجود في التقارير.`}</p></div>`;
    };
    return `<div class="fcard"><h3>${c.odd.length ? 'راجع مع الحسابات' : 'الأرصدة راكبة'}</h3><p class="fsub">رصيد أول الفترة + المبيعات − التحصيل = رصيد آخرها. ${c.odd.length ? `راكبة بالقرش عند <bdi dir="ltr">${c.customers - c.odd.length}</bdi> عميل من <bdi dir="ltr">${c.customers}</bdi>، ما عدا:` : `راكبة بالقرش عند الـ<bdi dir="ltr">${c.customers}</bdi> عميل كلهم.`}</p>${c.odd.slice(0, 12).map(say).join('')}${c.odd.length > 12 ? `<p class="fsub">و${c.odd.length - 12} عميل كمان.</p>` : ''}</div>`;
  }
  function coll() {
    const v = V, d = v.debt; if (!d) return head('التحصيل', span(v.period)) + '<div class="fcard">لسه مفيش تقرير مديونية للفترة دي.</div>';
    const old = new Map(d.days.filter((x) => x.day !== d.whole).map((x) => [x.day, x]));
    const has = v.customers.filter((k) => k.bal != null && k.bal !== 0), q = norm(list.q).trim(), hit = has.filter((k) => k.bal > 0 && (!list.rep || k.rep === list.rep) && (!q || norm(k.name + ' ' + k.rep).includes(q))), shown = list.all || q ? hit : hit.slice(0, 10), credit = has.filter((k) => k.bal < 0).sort((a, b) => a.bal - b.bal), rs = [...new Set(has.map((k) => k.rep))];
    const diff = (k) => { if (k.prev == null || k.prev === k.bal) return k.prev == null ? '—' : 'زي ما هو'; const x = k.bal - k.prev; return `<span class="${x > 0 ? 'fdn' : 'up'}">${x > 0 ? '▲ زاد' : '▼ نزل'} ${N(Math.abs(x))}</span>`; };
    const line = (k) => row([`${esc(k.name)}<small>${esc(k.rep)}${k.accounts.length > 1 ? ' · ' + k.accounts.length + ' حسابات متجمعة' : ''}${old.has(k.day) ? ` · <span class="am">رصيد ${D(k.day)}</span>` : ''}</small>`, ['عليه', N(k.bal)], ['عن المرة اللي فاتت', diff(k)], ['دفع في الفترة', k.paid ? N(k.paid) : 'مفيش'], ['آخر دفعة', k.last ? `${N(k.last.amount)}<small>${D(k.last.date)}</small>` : 'مفيش في التقارير']], go('customer', k.id, k.name));
    const repRows = v.reps.filter((r) => r.bal != null).sort((a, b) => b.bal - a.bal);
    return head('التحصيل', `الأرصدة في ${D(d.whole, true)}`) +
      `<div class="fk"><div><span>لينا عند العملاء</span><b>${N0(d.owed)}</b><small>مجموع الأرصدة اللي عليهم</small></div><div><span>ليهم عندنا</span><b>${N0(-d.credit)}</b><small>أرصدة بالسالب، ومش مخصومة من ديون غيرهم</small></div><div><span>صافي التقرير</span><b>${N0(d.net)}</b><small>${d.days.map((x) => `${N(x.total)} يوم ${D(x.day)}`).join('<br>')}</small></div></div>` +
      (old.size ? `<div class="fcard"><p style="margin:0"><span class="ftag am">رصيد قديم</span> ${[...old.values()].map((x) => `${namesOf(x.reps)} (${D(x.day)})`).join('، ')}: تقاريرهم مش في آخر مديونية، فالأرقام دي آخر رصيد معروف ليهم.</p></div>` : '') +
      `<div class="fcard"><h3>نكلم مين الأول؟</h3><p class="fsub">الأكبر رصيد الأول. دوس على العميل تشوف فواتيره ودفعاته.</p><div class="ftool"><input type="search" data-keep="q" placeholder="ابحث باسم العميل" value="${esc(list.q)}" aria-label="ابحث باسم العميل"><select data-keep="rep" aria-label="المندوب"><option value="">كل المندوبين</option>${rs.map((r) => `<option${r === list.rep ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select></div>${shown.length ? table(['العميل', 'عليه', 'عن المرة اللي فاتت', 'دفع في الفترة', 'آخر دفعة'], shown.map(line)) : '<p>مفيش عميل بالاسم ده عليه رصيد.</p>'}${q ? '' : more('all', hit.length - 10)}</div>` +
      `<div class="fduo"><div class="fcard"><h3>ليهم رصيد عندنا</h3><p class="fsub">دافعين مقدم أو ليهم مرتجع: ${N(-d.credit)}</p>${credit.length ? table(['العميل', 'ليه'], credit.map((k) => row([`${esc(k.name)}<small>${esc(k.rep)}</small>`, N(-k.bal)], go('customer', k.id, k.name))), '', false) : '<p>مفيش.</p>'}</div>` +
      `<div class="fcard"><h3>أرصدة كل مندوب</h3><p class="fsub">صافي أرصدة عملائه</p>${table(['المندوب', 'الصافي', 'حصّل في الفترة'], repRows.map((r) => row([`${esc(r.name)}${old.has(r.day) ? `<small class="am">رصيد ${D(r.day)}</small>` : ''}`, N(r.bal), r.pay == null ? '—' : N(r.pay)], go('rep', r.id, r.name))), `<tr class="ftot"><td>الإجمالي</td><td>${N(d.net)}</td><td>${N(repRows.reduce((n, r) => n + (r.pay || 0), 0))}</td></tr>`, false)}</div></div>`;
  }
  function sales() {
    const v = V, s = v.sales; if (!s) return head('المبيعات', span(v.period)) + '<div class="fcard">لسه مفيش تقرير مبيعات للفترة دي.</div>';
    const max = Math.max(1, ...v.cats.map((c) => c.amount)), buyers = v.customers.filter((k) => k.sold).sort((a, b) => b.sold - a.sold), cut = (k, l, n) => (list[k] ? l : l.slice(0, n));
    const e = (x) => `${N(x.price)}<small>${esc(x.customer)}</small>`;
    return head('المبيعات', span(v.period)) +
      `<div class="fcard"><h3>بعنا إيه؟</h3><p class="fsub">بالجنيه، قبل الخصم وبعد المرتجع. دوس على القسم تشوف فواتيره.</p>${v.cats.map((c) => `<button class="fg"${go('cat', c.id, c.name)}><span>${esc(c.name)}</span><div class="fb"><i style="width:${Math.max(0, c.amount) / max * 72}%;background:var(--s1)"></i>${N(c.amount)}</div></button>`).join('')}` +
      table(['', ''], [row(['مجموع الأصناف', N(s.goods)]), ...v.adjust.map((a) => row([`${esc(a.name)}<small>${invoices(a.docs)}</small>`, N(a.amount)], go('adj', a.id, a.name)))], `<tr class="ftot"><td>المبيعات زي التقرير</td><td>${N(s.total)}</td></tr>`, false) + '</div>' +
      `<div class="fduo"><div class="fcard"><h3>أكتر عملاء اشتروا</h3><p class="fsub">بعد الخصم والمرتجع</p>${table(['العميل', 'اشترى بـ'], cut('buyers', buyers, 10).map((k) => row([`${esc(k.name)}<small>${esc(k.rep)}</small>`, N(k.sold)], go('customer', k.id, k.name))), '', false)}${more('buyers', buyers.length - 10)}</div>` +
      `<div class="fcard"><h3>أكتر أصناف اتباعت</h3><p class="fsub">قبل الخصم</p>${table(['الصنف', 'الكمية', 'القيمة'], cut('items', v.items, 10).map((i) => row([`${esc(i.name)}${i.cut ? '… <span class="ftag am">اسم مقصوص</span>' : ''}<small>${esc(i.grp)}</small>`, N(i.qty), N(i.amount)], go('item', i.id, i.name))), '', false)}${more('items', v.items.length - 10)}</div></div>` +
      (v.spread.length ? `<div class="fcard"><h3>نفس الصنف بأسعار مختلفة</h3><p class="fsub">فرق أكتر من 25% في نفس الفترة، والتلي سيلز لوحده عشان المقارنة تبقى عادلة</p>${table(['الصنف', 'أقل سعر', 'أعلى سعر'], cut('spread', v.spread, 8).map((x) => row([`${esc(x.name)}<small>${x.tele ? 'تلي سيلز' : 'مندوبين'}</small>`, ['أقل سعر', e(x.lo)], ['أعلى سعر', e(x.hi)]], go('item', x.id, x.name))))}${more('spread', v.spread.length - 8)}</div>` : '') +
      (s.returnDocs ? `<div class="fcard"><h3>المرتجعات</h3><p>${count(s.returnDocs, 'مرتجع واحد', 'مرتجعين', 'مرتجعات', 'مرتجع')} بـ${N(-s.returns)}، ومخصومين من الأرقام اللي فوق.</p><div class="fbtns"><button${go('returns', '', 'المرتجعات')}>اعرضهم</button></div></div>` : '');
  }

  // ---------- uploading ----------
  let sending = [];
  function up() {
    const stop = R.some((r) => r.stop.length), ask = R.some((r) => r.ask.some((a) => !a.choice)), done = S.files.filter((f) => f.state !== 'draft');
    const kinds = (r) => [...r.reports.reduce((m, x, i) => m.set(x.kind, [...(m.get(x.kind) || []), { ...x, i }]), new Map())];
    const line = (r) => kinds(r).map(([k, rs]) => { const bad = rs.some((x) => x.errors.length), when = [...new Set(rs.map((x) => (x.from ? span(x, false) : D(x.asOf))))].join('، '); return row([`${KIND[k] || 'تقرير مش معروف'}<small>${esc(when)}${rs.length > 1 ? ' · ' + count(rs.length, 'تقرير', 'تقريرين', 'تقارير', 'تقرير') : ''}</small>`, ['السطور', N(rs.reduce((n, x) => n + x.lines, 0))], ['الإجمالي', N(rs.reduce((n, x) => n + x.total, 0))], ['المراجعة', bad ? '<span class="ftag r">✗ مش راكب</span>' : '<span class="ftag ok">✓ مطابق للتقرير</span>']]); }).join('');
    const note = (n) => `<p><span class="ftag am">! للعلم</span> ${esc(n.msg)}${n.rows?.length ? `<br><small class="fsub">${n.rows.map((x) => `${x.no ? 'رقم ' + esc(x.no) + ' · ' : ''}${D(x.date)} · ${esc(x.customer)} · ${F(x.amount)}`).join('<br>')}</small>` : ''}</p>`;
    const q = (r, a) => { const w = a.type === 'Payment' ? 'إيصال' : a.type === 'Credit Memo' ? 'مرتجع' : 'فاتورة', b = (c, t) => `<button data-choice="${c}" data-b="${r.id}" data-k="${esc(a.key)}" aria-pressed="${a.choice === c}">${t}</button>`; return `<div class="fodd"><p><span class="ftag r">محتاج إجابتك</span> ${w} رقم <b>${esc(a.no)}</b> (${esc(a.customer)}) موجود قبل كده بشكل مختلف: كان ${N(a.old.total)} يوم ${D(a.old.date)}، وبقى ${N(a.now.total)} يوم ${D(a.now.date)}.</p><div class="fbtns">${b('new', 'خد الجديد')}${b('old', 'سيب القديم')}${b('both', 'الاتنين صح')}</div></div>`; };
    return head('رفع تقارير الأسبوع', 'ترفع، تراجع، تعتمد. مفيش حاجة بتتغير قبل ما تعتمد.', false) +
      `<div class="fcard"><h3>1. ارفع ملفات الـPDF كلها مرة واحدة</h3><p class="fsub">البرنامج بيعرف لوحده أنهي مبيعات وأنهي تحصيل وأنهي مديونية.</p><label class="fdrop"><b>اختار الملفات</b><span>PDF من QuickBooks، ملف أو أكتر</span><input type="file" id="finFiles" accept="application/pdf,.pdf" multiple${busy ? ' disabled' : ''}></label>${sending.length ? `<div style="margin-top:10px" role="status">${sending.map((x) => `<p>${x.state === 'ok' ? '<span class="ftag ok">✓ اتقرا</span>' : x.state === 'bad' ? '<span class="ftag r">✗ ماترفعش</span>' : x.state === 'now' ? '<span class="ftag">بيتقري…</span>' : '<span class="ftag">مستني</span>'} ${esc(x.name)}${x.msg ? `<br><small class="${x.state === 'bad' ? 'fneg' : 'fsub'}">${esc(x.msg)}</small>` : ''}</p>`).join('')}</div>` : ''}</div>` +
      (R.length ? `<div class="fcard"><h3>2. راجع الملخص</h3>${R.map((r) => `<div style="margin-top:12px"><p class="fsub" style="margin:0">${esc(r.name)} · <a href="/api/finance/file/${r.id}" target="_blank" rel="noopener">افتح الملف</a></p><table class="ftb fstk"><thead><tr><th>التقرير</th><th>السطور</th><th>الإجمالي</th><th>المراجعة</th></tr></thead><tbody>${line(r)}</tbody></table>${r.stop.slice(0, 8).map((x) => `<p><span class="ftag r">✗ مش راكب</span> ${esc(x.title)} (صفحة ${x.pages[0]}${x.pages[1] > x.pages[0] ? '–' + x.pages[1] : ''}): ${esc(x.msg)}</p>`).join('')}${r.ask.map((a) => q(r, a)).join('')}${r.note.map(note).join('')}<div class="fbtns"><button data-drop="${r.id}">امسح الملف ده</button></div></div>`).join('')}</div>` +
        `<div class="fcard"><h3>3. اعتمد</h3><p>${stop ? 'فيه ملف أرقامه مش راكبة. امسحه واطبع التقرير من QuickBooks تاني، وبعدها اعتمد الباقي.' : ask ? 'جاوب على السؤال اللي فوق الأول.' : 'الأرقام هتظهر في الشاشات على طول. ولو اكتشفت غلطة بعدها، فيه زرار «إلغاء الرفع».'}</p><button class="fbig" data-approve${stop || ask || busy ? ' disabled' : ''}>اعتمد ${R.length > 1 ? 'التقارير' : 'التقرير'}</button></div>` : '') +
      (S.names.length ? `<div class="fcard"><h3>أسماء مقصوصة في التقارير</h3><p class="fsub">تأكدها مرة واحدة والبرنامج يفتكرها.</p>${S.names.map((n) => `<div class="fodd"><p><b>${esc(n.name)}…</b> <span class="ftag">${esc(n.rep)}</span> هو مين؟</p><div class="fbtns">${n.like.map((l) => `<button data-name="${n.id}" data-to="${l.id}">${esc(l.name)}</button>`).join('')}<button data-name="${n.id}">عميل تاني لوحده</button></div></div>`).join('')}</div>` : '') +
      (done.length ? `<div class="fcard"><h3>الملفات اللي اترفعت</h3>${table(['الملف', 'فيه إيه', 'الحالة', ''], done.map((f) => row([`<a href="/api/finance/file/${f.id}" target="_blank" rel="noopener">${esc(f.name)}</a>`, ['فيه إيه', f.kinds.map((k) => `${KIND[k.kind] || ''} ${k.from === k.to ? D(k.to) : span(k, false)}<small>${N(k.total)}</small>`).join('')], ['الحالة', f.state === 'approved' ? '<span class="ftag ok">معتمد</span>' : '<span class="ftag">ملغي</span>'], f.state === 'approved' ? `<button data-cancel="${f.id}" data-n="${esc(f.name)}">إلغاء الرفع</button>` : ''])))}</div>` : '');
  }
  async function send(files) {
    if (busy || !files.length) return;
    busy = true; sending = files.map((f) => ({ name: f.name, state: 'wait' })); draw();
    for (const [i, f] of files.entries()) {
      const x = sending[i]; x.state = 'now'; draw();
      try {
        if (f.size > 20 * 1048576) throw new Said('الملف أكبر من 20 ميجا.');
        let r; for (let n = 0; ; n++) try { r = await call('/api/finance/upload?name=' + encodeURIComponent(f.name), f, 'application/pdf'); break; } catch (e) { if (e instanceof Said || n >= 2) throw e; await new Promise((ok) => setTimeout(ok, 1500)); }
        x.state = 'ok'; x.msg = r.again === 'approved' ? 'الملف ده اترفع واتعمد قبل كده، فمش هيتحسب تاني.' : r.again ? 'الملف ده مرفوع ومستني اعتمادك.' : '';
      } catch (e) { x.state = 'bad'; x.msg = why(e); }
      draw();
    }
    busy = false; await load();
  }
  async function doing(fn, said) { if (busy) return; busy = true; try { await fn(); if (said) api.toast(said); } catch (e) { api.toast(why(e)); } finally { busy = false; await load(); } }

  // ---------- what is behind a number ----------
  let dlg = null, dt = 0;
  async function behind(by, id, title) {
    if (!dlg) { dlg = document.createElement('dialog'); dlg.className = 'fdlg fin'; document.body.append(dlg); dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-x]')) dlg.close(); }); }
    const t = ++dt, p = V.period, all = by === 'all', k = by === 'customer' && V.customers.find((x) => x.id === id), top = (sub) => `<header><div><h3>${esc(title)}</h3><p class="fsub" style="margin:0">${sub}</p></div><button data-x>إغلاق</button></header>`, sub = by === 'customer' ? `${esc(k?.rep || '')} · كل اللي في التقارير لحد ${D(p.to)}` : span(p);
    dlg.innerHTML = top(sub) + '<div class="in"><p role="status">بيحمّل…</p></div>'; if (!dlg.open) dlg.showModal();
    try {
      const ids = by === 'adj' && id === '*' ? ['disc', 'pct'] : [id], got = await Promise.all(ids.map((i) => call(`/api/finance/lines?from=${p.from}&to=${p.to}&by=${by}&id=${encodeURIComponent(all ? '' : i)}${all ? '&only=' + id : ''}${by === 'customer' ? '&all=1' : ''}`)));
      if (t !== dt) return;
      const r = got[0]; for (const g of got.slice(1)) { r.total += g.total; for (const i of g.invoices) { const o = r.invoices.find((x) => x.no === i.no && x.type === i.type); if (!o) r.invoices.push(i); else { o.part += i.part; o.lines.forEach((l, n) => { l.hit ||= i.lines[n]?.hit; }); } } r.count = r.invoices.length; }
      const inv = r.invoices.map((i) => `<details class="fdoc"><summary><div><b>${i.type === 'Credit Memo' ? 'مرتجع' : 'فاتورة'} ${esc(i.no)}</b><small>${D(i.date)} · ${esc(i.customer)}${by === 'rep' ? '' : ' · ' + esc(i.rep)}</small></div><div>${N(i.part ?? i.total)}${i.part !== undefined && i.part !== i.total ? `<small>من ${N(i.total)}</small>` : ''}</div></summary>${table(['الصنف', 'الكمية', 'السعر', 'القيمة'], i.lines.map((l) => row([esc(l.item), l.qty == null ? '' : N(l.qty), l.pct != null ? `<bdi dir="ltr">${l.pct}%</bdi>` : l.price == null || l.qty == null ? '' : N(l.price), N(l.amount)]).replace('<tr', l.hit ? '<tr' : '<tr class="off"')), '', false)}</details>`).join('');
      const pay = r.payments.length ? table(['العميل', 'التاريخ', 'المبلغ'], r.payments.map((x) => row([`${esc(x.customer)}<small>${[x.no && 'إيصال ' + esc(x.no), by === 'rep' ? '' : esc(x.rep), esc(x.memo)].filter(Boolean).join(' · ')}</small>`, D(x.date), N(x.amount)])), `<tr class="ftot"><td>إجمالي الدفعات</td><td></td><td>${N(r.paid)}</td></tr>`, false) : '';
      const mine = k ? `<div class="fk" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))"><div><span>${k.bal < 0 ? 'ليه عندنا' : 'عليه'}</span><b>${k.bal == null ? '0' : N(Math.abs(k.bal))}</b><small>${k.day ? 'رصيد ' + D(k.day) : 'مش مكتوب في المديونية'}</small></div><div style="grid-column:auto"><span>اشترى في الفترة</span><b>${N(k.sold)}</b></div><div><span>دفع في الفترة</span><b>${N(k.paid)}</b></div></div>${k.accounts.length > 1 ? `<div class="fcard"><h3>الحسابات المتجمعة</h3>${table(['الحساب', 'الرصيد'], k.accounts.map((a) => row([esc(a.name) + (a.sub ? '' : '<small>الحساب الأساسي</small>'), N(a.amount)])), '', false)}</div>` : ''}` : '';
      dlg.innerHTML = top(sub) + `<div class="in">${mine}${r.count ? `<h3 style="margin:10px 0 6px">${invoices(r.count)} · ${N(r.total)}</h3>${inv}${r.count > r.invoices.length ? '<p class="fsub">دي أول 300 فاتورة.</p>' : ''}` : ''}${pay ? `<h3 style="margin:14px 0 6px">${pays(r.payments.length)}</h3>${pay}` : ''}${!r.count && !pay ? '<p>مفيش فواتير ولا دفعات في التقارير المرفوعة.</p>' : ''}</div>`;
    } catch (e) { if (t === dt) dlg.innerHTML = top(sub) + `<div class="in"><p>${esc(why(e))}</p></div>`; }
  }

  // ---------- events ----------
  document.addEventListener('click', async (e) => {
    if (!root || !root.contains(e.target)) return;
    const b = e.target.closest('[data-re],[data-t],[data-go],[data-more],[data-approve],[data-cancel],[data-drop],[data-choice],[data-name]'); if (!b || b.disabled) return; const d = b.dataset;
    if ('re' in d) load();
    else if (d.t) { if (d.t !== 'up' && !V) return api.toast('ارفع تقارير الأسبوع الأول.'); tab = d.t; draw(); }
    else if (d.go) behind(d.go, d.id, d.title);
    else if (d.more) { list[d.more] = !list[d.more]; draw(); }
    else if ('approve' in d) { const ids = R.map((r) => r.id); await doing(async () => { b.disabled = true; await act('approve', { ids }); sending = []; at = null; tab = 'week'; }, 'اتعمدت. الأرقام ظهرت في الشاشات.'); }
    else if (d.cancel) { if (await api.ask(`إلغاء رفع «${d.n}»؟`, 'أرقامه هتتشال من الشاشات وترجع زي ما كانت قبله. الملف نفسه بيفضل محفوظ، وتقدر ترفعه تاني.')) await doing(() => act('cancel', { id: d.cancel }), 'اتلغى، والأرقام رجعت زي ما كانت قبله.'); }
    else if (d.drop) await doing(async () => { await act('drop', { id: d.drop }); sending = []; }, 'اتمسح.');
    else if (d.choice) await doing(() => act('choose', { id: d.b, key: d.k, choice: d.choice }));
    else if (d.name) await doing(() => act('name', { id: d.name, to: d.to || null }), 'اتحفظ.');
  });
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && root?.contains(e.target) && e.target.matches('tr[data-go]')) { e.preventDefault(); e.target.click(); } });
  document.addEventListener('change', (e) => {
    if (!root?.contains(e.target)) return;
    if (e.target.id === 'finFiles') send([...e.target.files]);
    else if (e.target.matches('[data-period]')) { const [from, to] = e.target.value.split('|'); at = { from, to }; load(); }
    else if (e.target.dataset.keep === 'rep') { list.rep = e.target.value; draw(); }
  });
  document.addEventListener('input', (e) => { if (root?.contains(e.target) && e.target.dataset.keep === 'q') { list.q = e.target.value; draw(); } });
  for (const t of ['dragover', 'dragleave', 'drop']) document.addEventListener(t, (e) => { const z = root?.contains(e.target) && e.target.closest?.('.fdrop'); if (!z) return; e.preventDefault(); z.classList.toggle('on', t === 'dragover'); if (t === 'drop') send([...e.dataTransfer.files]); });
  window.Fin = { show };
})();
