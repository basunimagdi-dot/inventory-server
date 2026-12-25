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
  const KIND = { sales: 'المبيعات', pay: 'التحصيل', bal: 'مديونية العملاء', vendor: 'أرصدة الموردين', cost: 'تكلفة الأصناف', statement: 'قوايم مالية', cmp: 'مقارنة الأصناف بالسنة اللي فاتت', cust: 'مبيعات العملاء بالأصناف', month: 'المندوبين بالشهر', prof: 'ربحية المندوبين' }, STN = { pnl: 'قايمة الدخل', bs: 'الميزانية', cf: 'التدفقات النقدية' };
  const M = (n) => (n == null ? '—' : `<bdi dir="ltr" class="fnum${n < 0 ? ' fneg' : ''}">${(n / 1e6).toFixed(2)}</bdi> م`), big = (n) => (n == null ? '—' : Math.abs(n) >= 1e6 ? `<bdi dir="ltr" class="fnum">${(n / 1e6).toFixed(2)}</bdi> مليون` : N0(n)); // م = a million
  const era = (a, b) => (!a ? '' : a.slice(5) === '01-01' && b.slice(5) === '12-31' ? a.slice(0, 4) : a.slice(8) === '01' && new Date(Date.parse(b) + 864e5).getUTCDate() === 1 ? `${MON[+a.slice(5, 7) - 1]}–${MON[+b.slice(5, 7) - 1]} ${b.slice(0, 4)}` : span({ from: a, to: b })), rate = (v) => (v == null ? '—' : pct(v, Math.abs(v) < 0.1 ? 1 : 0));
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
.fbtns{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.fpick{display:block;margin-top:14px;font-weight:600}.fpick input{margin-top:6px;font-weight:400}.fbtns button[aria-pressed=true]{background:var(--okb);color:var(--ok);border-color:currentColor;font-weight:700}
.fbig{background:light-dark(#714B67,#8a5f7f);color:#fff;border-radius:10px;min-height:46px;padding:6px 22px;font-weight:700}.fbig:disabled{opacity:.5}
.fdrop{display:flex;flex-direction:column;align-items:center;gap:4px;border:2px dashed var(--line2);border-radius:14px;padding:22px 14px;text-align:center;cursor:pointer;background:var(--soft)}.fdrop.on,.fdrop:hover{border-color:var(--a)}.fdrop b{color:var(--a);font-size:16px}.fdrop input{position:absolute;opacity:0;width:1px;height:1px}.fdrop:focus-within{outline:2px solid var(--a)}
.ftool{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.ftool input{flex:2 1 180px}.ftool select{flex:1 1 140px}
.fdlg{width:min(720px,calc(100vw - 20px));max-height:88dvh;border:0;border-radius:16px;padding:0;background:var(--card);color:var(--txt)}.fdlg::backdrop{background:#0008}.fdlg .in{display:block;padding:0 16px 18px}
.fdlg header{position:sticky;top:0;background:var(--card);display:flex;justify-content:space-between;align-items:start;gap:10px;padding:14px 16px 10px;border-bottom:1px solid var(--line);z-index:1;margin-bottom:10px}
.fdoc{border:1px solid var(--line);border-radius:10px;margin-bottom:8px}.fdoc summary{display:flex;justify-content:space-between;gap:10px;padding:10px 12px;cursor:pointer;list-style:none;align-items:start}.fdoc summary::-webkit-details-marker{display:none}.fdoc summary small{display:block;color:var(--mut);font-size:13px}.fdoc summary b{color:var(--ink)}.fdoc .ftb{margin:0 12px 8px;width:calc(100% - 24px)}.fdoc tr.off td{opacity:.55}
.dec{border-top:1px solid var(--line);padding:12px 0}.dec:first-of-type{border-top:0}.dec h3{display:flex;gap:8px;align-items:baseline}.dec h3 i{font-style:normal;color:var(--mut)}.dec p{margin:2px 0 0}.dec summary{cursor:pointer;color:var(--mut);font-size:14px;padding:6px 0}.dec details p{color:var(--mut)}
.fdv{--L:120px;display:grid;grid-template-columns:var(--L) calc(74px + (100% - var(--L) - 156px)*var(--r)) 1fr;align-items:center;padding:4px 0;font-size:14px}.fdv>div{display:flex;align-items:center;gap:6px;min-height:22px;font-size:13px}.fdv .dn{justify-content:flex-end}.fdv .up2{border-inline-start:1px solid var(--mut)}
.fdv i{height:14px;flex:none;min-width:2px}.fdv .up2 i{background:var(--s1);border-radius:4px 0 0 4px}.fdv .dn i{background:var(--neg);border-radius:0 4px 4px 0}.fin{--neg:light-dark(#c9354a,#e4606f)}
.fseg{display:inline-flex;flex-wrap:wrap;gap:4px;background:var(--soft);border-radius:10px;padding:3px}.fseg button{border:0;background:none;color:var(--mut);min-height:38px;padding:4px 14px;border-radius:8px;font-weight:600}.fseg button[aria-pressed=true]{background:var(--card);color:var(--ink);box-shadow:var(--sh)}
.fline svg{display:block;width:100%;height:auto;overflow:visible}.fline text{fill:var(--mut);font-size:12.5px;font-family:inherit}.ftip{position:fixed;z-index:99;background:light-dark(#2b2430,#f3eef2);color:light-dark(#fff,#241d24);border-radius:8px;padding:7px 11px;font-size:13px;line-height:1.6;white-space:pre-line;pointer-events:none;max-width:240px}
.fcard>details>summary{cursor:pointer;color:var(--a);font-weight:600;padding:8px 0}.fscr{overflow-x:auto}.fco td:not(:first-child),.fco th:not(:first-child){white-space:nowrap}.fin input[data-num]{width:90px}.fhr{border:0;border-top:1px solid var(--line);margin:12px 0}
.fpho{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:16px;margin:10px 0}.fpic{max-height:78vh;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--soft);position:sticky;top:8px;align-self:start}.fpic img{display:block;width:100%;height:auto}
.fln{display:grid;grid-template-columns:minmax(0,1fr) 124px 40px 40px;gap:6px;padding:4px;border-radius:10px;margin-bottom:2px}.fln.am{background:var(--amb)}.fln input,.fday input{min-height:42px;width:100%}.fln button{padding:0;min-height:42px}.fmon{font-variant-numeric:tabular-nums;text-align:left}.fin input.bad{border-color:var(--r);color:var(--r)}
.fday{display:grid;grid-template-columns:auto minmax(0,190px);gap:10px;align-items:center;margin:8px 0;font-weight:600}.fchk{display:flex;gap:8px;align-items:center;margin:8px 0;min-height:32px}.fchk input{width:20px;height:20px;min-height:0;flex:none}
@media(max-width:900px){.fpho{grid-template-columns:minmax(0,1fr)}.fpic{max-height:46vh;position:static}.fk{grid-template-columns:1fr 1fr}.fk>:first-child{grid-column:1/-1}}
@media(max-width:760px){.fln{grid-template-columns:minmax(0,1fr) 40px 40px}.fln [data-pe=name]{grid-column:1/-1}.fln{border-bottom:1px solid var(--line);border-radius:0;padding:8px 4px}.fk b{font-size:20px}.fk>*{padding:11px 12px}.fduo{grid-template-columns:1fr}.fg{grid-template-columns:96px 1fr}.fdv{--L:92px}.fcard{padding:14px 12px}
.ftb.fstk thead{display:none}.ftb.fstk tr{display:grid;grid-template-columns:1fr 1fr;gap:4px 14px;padding:12px 0;border-bottom:1px solid var(--line)}.ftb.f3.fstk tr{grid-template-columns:1fr 1fr 1fr;gap:4px 10px}.ftb.fstk td.fno{display:none}.ftabs button{padding:0 9px;font-size:14.5px}.ftb.fstk tr:last-child{border:0}.ftb.fstk td{border:0;padding:0}.ftb.fstk td:first-child{grid-column:1/-1;font-size:15px}.ftb.fstk td[data-l]::before{content:attr(data-l);display:block;color:var(--mut);font-size:13px;font-weight:400}}`;

  // ---------- talking to the server ----------
  const ME = () => window.__ME || {};
  class Said extends Error {}
  async function call(url, body, type) {
    const head = { ...(ME().key ? { 'X-Account': ME().key } : {}), ...(body === undefined ? {} : { 'X-App': '1', 'Content-Type': type || 'application/json' }) };
    let r; try { r = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: head, body: body === undefined ? undefined : type ? body : JSON.stringify(body), cache: 'no-store' }); } catch { throw new Error('net'); }
    if (r.status === 401) { location.href = '/login'; throw new Said('سجّل دخول الأول.'); }
    let j = null; try { j = await r.json(); } catch { /* a page of the web server, not ours */ }
    if (!r.ok) { if (r.status >= 500 && !j?.message) throw new Error('net'); throw Object.assign(new Said(j?.message || (r.status === 413 ? 'الملف كبير قوي.' : 'حصلت مشكلة. جرّب تاني.')), { status: r.status }); }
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
  let root = null, api = { toast: (m) => alert(m), ask: async (t) => confirm(t) }, S = null, V = null, R = [], G = null, Q = null, tab = 'week', at = null, busy = false, turn = 0;
  const TABS = [['week', 'الأسبوع'], ['coll', 'التحصيل'], ['sales', 'المبيعات'], ['grow', 'النمو'], ['prof', 'الأرباح'], ['up', 'رفع التقارير']];
  const list = { q: '', rep: '', all: false, items: false, buyers: false, spread: false, cust: false, goods: false, gone: false, cq: '', iq: '', bq: '', csort: 'top', isort: 'top', src: 'year', tele: false };

  async function show(el, tools) {
    root = el; api = { ...api, ...tools };
    if (!$('#finCss')) { const s = document.createElement('style'); s.id = 'finCss'; s.textContent = css; document.head.append(s); }
    if (S) draw();
    await load();
  }
  async function load() {
    const t = ++turn, on = tab, again = on === 'prof' && Q ? profUrl() : on === 'grow' && G ? '/api/finance/grow' : '';
    try {
      const s = await call('/api/finance/state'), drafts = s.files.filter((f) => f.state === 'draft').map((f) => f.id), p = at && s.periods.find((x) => x.from === at.from && x.to === at.to);
      const [x, v, r] = await Promise.all([again && s.reports ? call(again).catch(() => null) : null, s.reports ? call('/api/finance/view' + (p ? `?from=${p.from}&to=${p.to}` : '')) : null, drafts.length ? call('/api/finance/review?ids=' + drafts.join(',')) : []]);
      if (t !== turn) return; // a newer reading is on its way
      S = s; V = v?.empty ? null : v; R = r; G = on === 'grow' ? x : null; Q = on === 'prof' ? x : null; // the open screen is replaced in one go, so it doesn't jump
      if (!V && !['up', 'grow', 'prof'].includes(tab)) tab = 'up'; if (!S.reports) tab = 'up'; draw(); wording();
    } catch (e) { if (t === turn && !S) root.innerHTML = `<div class="empty">${esc(why(e))}<br><button data-re style="margin-top:10px">جرّب تاني</button></div>`; else if (t === turn) api.toast(why(e)); }
  }
  let asking = false;
  async function wording() {
    if (asking || !V?.decisions?.words.due) return; asking = true; const t = turn; let v = null;
    try { v = await call('/api/finance/words', { from: V.period.from, to: V.period.to }); } catch { /* the fixed sentences are there */ }
    asking = false; if (t !== turn) return wording();
    if (v && !v.empty) V = v; else V.decisions.words.due = 0; if (tab === 'week') draw();
  }
  const head = (h, sub, pick = true) => `<div class="fhead"><div><h2>${h}</h2><p class="fsub">${sub}</p></div>${pick && V && S.periods.length > 1 ? `<label><span class="fsub">الفترة</span> <select data-period>${S.periods.map((p) => `<option value="${p.from}|${p.to}"${p.from === V.period.from && p.to === V.period.to ? ' selected' : ''}>${span(p)}</option>`).join('')}</select></label>` : ''}</div>`;
  function draw() {
    const y = root.dataset.tab === tab ? null : 0; root.dataset.tab = tab;
    const f = document.activeElement?.dataset?.keep, pos = f && document.activeElement.selectionStart;
    root.innerHTML = `<div class="fin"><div class="ftabs" role="tablist">${TABS.map(([k, n]) => `<button role="tab" data-t="${k}" aria-selected="${k === tab}">${n}${k === 'up' && R.length ? ` <span class="ftag am">${R.length}</span>` : ''}</button>`).join('')}</div>${{ week, coll, sales, grow, prof, up }[tab]()}</div>`;
    if (f) { const i = $(`[data-keep="${f}"]`, root); if (i) { i.focus(); if (pos != null) try { i.setSelectionRange(pos, pos); } catch { /* a list */ } } }
    if (y === 0) { scrollTo(0, 0); $('.ftabs [aria-selected=true]', root)?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
    if (tab === 'grow' && G) chart(); if ((tab === 'grow' && !G) || (tab === 'prof' && !Q)) bring(tab);
  }
  // growth and profit are read when they are opened
  const profUrl = () => '/api/finance/profit' + (list.src === 'week' && V ? `?src=week&from=${V.period.from}&to=${V.period.to}` : ''); let bt = 0;
  async function bring(what) { const t = turn, n = ++bt; try { const r = await call(what === 'grow' ? '/api/finance/grow' : profUrl()); if (t !== turn || n !== bt) return; if (what === 'grow') G = r; else Q = r; if (tab === what) draw(); } catch (e) { if (t !== turn || n !== bt || tab !== what) return; const w = $('[data-wait]', root); if (w) w.innerHTML = `${esc(why(e))}<br><button data-re style="margin-top:10px">جرّب تاني</button>`; } }
  const wait = '<div class="fcard" data-wait role="status">بيحسب…</div>', none = (t, d) => `<div class="fcard"><h3>${t}</h3><p style="margin:0">${d}</p><div class="fbtns"><button data-t="up">ارفع الملف</button></div></div>`;
  // bars to both sides of zero. rows: [name, value, attributes]
  const both = (rows, fmt) => { const up = Math.max(1e-9, ...rows.map((r) => r[1])), dn = Math.max(0, ...rows.map((r) => -r[1])); return rows.map(([n, v, a]) => `<div class="fdv" style="--r:${dn / (dn + up)}"${a || ''}><span>${esc(n)}</span><div class="dn">${v < 0 ? `${fmt(v)}<i style="width:calc((100% - 72px)*${-v / dn})"></i>` : ''}</div><div class="up2">${v >= 0 ? `<i style="width:calc((100% - 78px)*${v / up})"></i>${fmt(v)}` : ''}</div></div>`).join(''); };
  const row = (cells, go = '') => `<tr${go}>${cells.map((c, i) => (Array.isArray(c) ? `<td data-l="${c[0]}"${c[2] ? ` class="${c[2]}"` : ''}>${c[1]}</td>` : `<td>${c}</td>`)).join('')}</tr>`;
  const go = (by, id, title) => ` data-go="${by}" data-id="${esc(id)}" data-title="${esc(title)}" tabindex="0" role="button"`;
  const table = (heads, rows, foot = '', stack = true) => `<table class="ftb${stack ? ' fstk' + (heads.length === 4 ? ' f3' : '') : ''}">${heads.some(Boolean) ? `<thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.join('')}${foot}</tbody></table>`;
  const more = (k, n) => (n > 0 || list[k] ? `<div class="fbtns"><button data-more="${k}">${list[k] ? 'اعرض أقل' : 'اعرض الكل'}</button></div>` : '');
  const move = (c, good = true) => (c == null ? '' : Math.abs(c) < 0.005 ? '<small>زي الأسبوع اللي قبله</small>' : `<small><span class="${c > 0 === good ? 'up' : 'fdn'}">${c > 0 ? '▲' : '▼'} ${pct(Math.abs(c))}</span> عن الفترة اللي قبلها</small>`);
  const namesOf = (l) => l.map((r) => esc(r.name ?? r)).join('، ');
  const TAG = { mixed: ' <span class="ftag">مقايضة</span>', prepaid: ' <span class="ftag">بيدفع مقدم</span>' };
  const missing = (m, w) => (m?.length ? `<small class="am">ناقص ${w} ${m.length > 2 ? reps(m.length) : namesOf(m)}</small>` : '');

  // ---------- screens ----------
  function week() {
    const v = V, s = v.sales, c = v.pay, d = v.debt, old = d?.days.filter((x) => x.day !== d.whole) || [];
    const kp = [];
    if (s) kp.push(`<button${go('all', 'sales', 'كل فواتير الفترة')}><span>المبيعات</span><b>${N0(s.total)}</b><small>${invoices(s.docs)}${s.returnDocs ? ' (منهم ' + s.returnDocs + ' مرتجع)' : ''}</small>${s.barter ? `<small>منها ${N0(s.barter)} مقايضة</small>` : ''}${move(s.change)}${missing(s.missing, 'مبيعات')}</button>`);
    if (c) kp.push(`<button${go('all', 'pay', 'كل دفعات الفترة')}><span>التحصيل</span><b>${N0(c.total)}</b><small>${pays(c.count)}</small>${move(c.change)}${missing(c.missing, 'تحصيل')}</button>`);
    if (v.ratio) kp.push(`<div><span>التحصيل ÷ المبيعات</span><b>${pct(v.ratio.value)}</b><small>${v.ratio.partial ? `لـ${reps(v.ratio.reps)} ليهم التقريرين` : v.ratio.value >= 1 ? 'التحصيل أعلى من البيع' : 'التحصيل أقل من البيع'}</small></div>`);
    if (d) kp.push(`<button data-t="coll"><span>المديونية</span><b>${N0(d.owed)}</b><small>اللي لينا عند العملاء</small>${old.length ? `<small class="am">منها أرصدة من ${old.map((x) => D(x.day)).join(' و')}</small>` : ''}</button>`);
    if (s) kp.push(`<button${go('adj', '*', 'الخصومات')}><span>الخصومات</span><b>${N0(-s.discount)}</b><small>${s.discountPct == null ? '' : pct(s.discountPct, 1) + ' من البيع قبل الخصم'}</small></button>`);
    const notes = []; if (c?.missing.length) notes.push(`<p><span class="ftag am">تقارير ناقصة</span> مفيش تقرير تحصيل لـ${namesOf(c.missing)}. لو حصّلوا حاجة، ارفع تقريرهم وهيتضاف لوحده.</p>`);
    if (s?.missing.length) notes.push(`<p><span class="ftag am">تقارير ناقصة</span> مفيش تقرير مبيعات لـ${namesOf(s.missing)}.</p>`);
    for (const o of old) notes.push(`<p><span class="ftag am">رصيد قديم</span> ${namesOf(o.reps)}: آخر رصيد ليهم ${N(o.total)} يوم ${D(o.day)}.</p>`);
    if (c?.skipped) notes.push(`<p>تقرير التحصيل نفسه إجماليه ${N(c.reported)}، منهم ${N(c.skipped)} اتحسبوا في الفترة اللي قبلها.</p>`);
    if (s?.skipped) notes.push(`<p>تقرير المبيعات نفسه إجماليه ${N(s.reported)}، منهم ${N(s.skipped)} اتحسبوا في ملف سابق.</p>`);
    if (s?.unsure.docs) notes.push(`<p><span class="ftag">غير محدد</span> ${invoices(s.unsure.docs)} بـ${N(s.unsure.total)} لعملاء مقايضة، ومش مكتوب هي بيع ولا مقايضة. افتح العميل وعلّم الفاتورة.</p>`);
    const max = Math.max(1, ...v.reps.flatMap((r) => [r.sales || 0, r.pay || 0])), bar = (x, k, none) => `<div class="fb">${x == null ? `<span class="fsub" style="margin:0">${none}</span>` : `<i style="width:${Math.max(0, x) / max * 72}%;background:var(--s${k})"></i>${N(x)}`}</div>`;
    return head('الأسبوع في نظرة', span(v.period)) + `<div class="fk">${kp.join('')}</div>${decisions()}${notes.length ? `<div class="fcard">${notes.join('')}</div>` : ''}${check()}` +
      (v.reps.some((r) => r.sales != null || r.pay != null) ? `<div class="fcard"><h3>كل مندوب: باع كام وحصّل كام</h3><p class="fsub">بالجنيه. دوس على المندوب تشوف فواتيره ودفعاته.</p><div class="flg"><span><i style="background:var(--s1)"></i>مبيعات</span><span><i style="background:var(--s2)"></i>تحصيل</span></div>${v.reps.filter((r) => r.sales != null || r.pay != null).map((r) => `<button class="fg"${go('rep', r.id, r.name)}><span>${esc(r.name)}</span><div class="bars">${v.sales ? bar(r.sales, 1, 'مفيش بيع') : ''}${v.pay ? bar(r.pay, 2, r.noPay ? 'تقرير التحصيل ناقص' : 'مفيش تحصيل') : ''}</div></button>`).join('')}</div>` : '');
  }
  const ACT = { done: 'نفذته', later: 'أجلته', no: 'مش مناسب' }, unit = (v, u) => (v == null ? '—' : u === 'pct' ? rate(v) : N0(v));
  function decisions() {
    const d = V.decisions; if (!d || (!d.list.length && !d.then.length)) return '';
    return `<div class="fcard"><h3>قرارات الأسبوع</h3><p class="fsub">3 بالكتير، الأكبر أثر الأول، وكل قرار معاه الرقم اللي اتبنى عليه</p>${d.list.map((x, i) => `<div class="dec"><h3><i>${i + 1}</i><span>${esc(x.title)}</span></h3>${x.said ? `<p>${esc(x.said)}</p><details><summary>صياغة Claude. شوف جملة البرنامج</summary><p>${esc(x.text)}</p></details>` : `<p>${esc(x.text)}</p>`}<div class="fbtns">${Object.entries(ACT).map(([k, n]) => `<button data-act="${k}" data-id="${esc(x.id)}" aria-pressed="${x.status === k}">${n}</button>`).join('')}${x.go ? `<button data-go="${x.go[0]}" data-id="${esc(x.go[1])}" data-title="${esc(x.go[2])}">التفاصيل</button>` : ''}</div></div>`).join('')}` +
      (d.then.length ? `<hr class="fhr"><h3>اللي قررناه قبل كده</h3>${d.then.map((x) => `<p>${esc(x.title)} <span class="ftag">${ACT[x.status]}</span><br>${x.now == null ? `<small class="fsub">كان ${unit(x.was, x.unit)}، ومفيش رقم جديد ليه الفترة دي.</small>` : `كان ${unit(x.was, x.unit)}، وبقى ${unit(x.now, x.unit)} <span class="${x.move > 0 ? 'up' : x.move < 0 ? 'fdn' : ''}">${x.move > 0 ? '✓ اتحسن' : x.move < 0 ? '✗ زاد سوء' : 'زي ما هو'}</span>`}</p>`).join('')}` : '') +
      `${d.words.due ? '<p class="fsub" role="status">Claude بيكتب صياغة القرارات…</p>' : d.words.why ? `<p class="fsub">${esc(d.words.why)} القرارات ظاهرة بجملة البرنامج.</p>` : ''}<div class="fbtns"><button data-limits>حدود القرارات</button></div></div>`;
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
    const B = v.both, tag = (k) => (k.kind === 'mixed' ? TAG.mixed : k.old ? ' <span class="ftag am">دين قديم</span>' : '');
    const line = (k) => row([`${esc(k.name)}${tag(k)}<small>${esc(k.rep)}${k.accounts.length > 1 ? ' · ' + k.accounts.length + ' حسابات متجمعة' : ''}${old.has(k.day) ? ` · <span class="am">رصيد ${D(k.day)}</span>` : ''}</small>`, ['عليه', N(k.bal) + (k.net > 0 ? `<small>الصافي: ليه ${N(k.net)}</small>` : k.his ? `<small>الصافي: عليه ${N(-k.net)}</small>` : '')], ...(B.day ? [['ليه عندنا', k.his ? N(k.his) : '—', k.his ? '' : 'fno']] : []), ['عن المرة اللي فاتت', diff(k)], ['دفع في الفترة', k.paid ? N(k.paid) : 'مفيش'], ['آخر دفعة', k.last ? `${N(k.last.amount)}<small>${D(k.last.date)}</small>` : 'مفيش في التقارير']], go('customer', k.id, k.name));
    const repRows = v.reps.filter((r) => r.bal != null).sort((a, b) => b.bal - a.bal);
    return head('التحصيل', `الأرصدة في ${D(d.whole, true)}`) +
      `<div class="fk"><div><span>لينا عند العملاء</span><b>${N0(d.owed)}</b><small>مجموع الأرصدة اللي عليهم</small></div><div><span>ليهم عندنا</span><b>${N0(-d.credit)}</b><small>أرصدة بالسالب، ومش مخصومة من ديون غيرهم</small></div><div><span>صافي التقرير</span><b>${N0(d.net)}</b><small>${d.days.map((x) => `${N(x.total)} يوم ${D(x.day)}`).join('<br>')}</small></div></div>` +
      (old.size ? `<div class="fcard"><p style="margin:0"><span class="ftag am">رصيد قديم</span> ${[...old.values()].map((x) => `${namesOf(x.reps)} (${D(x.day)})`).join('، ')}: تقاريرهم مش في آخر مديونية، فالأرقام دي آخر رصيد معروف ليهم.</p></div>` : '') +
      `<div class="fcard"><h3>نكلم مين الأول؟</h3><p class="fsub">الأكبر رصيد الأول. دوس على العميل تشوف فواتيره ودفعاته.${S.last.cust ? ' «دين قديم» يعني عليه أكتر من كل اللي اشتراه السنة دي.' : ''}</p><div class="ftool"><input type="search" data-keep="q" placeholder="ابحث باسم العميل" value="${esc(list.q)}" aria-label="ابحث باسم العميل"><select data-keep="rep" aria-label="المندوب"><option value="">كل المندوبين</option>${rs.map((r) => `<option${r === list.rep ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select></div>${shown.length ? table(['العميل', 'عليه', ...(B.day ? ['ليه عندنا'] : []), 'عن المرة اللي فاتت', 'دفع في الفترة', 'آخر دفعة'], shown.map(line)) : '<p>مفيش عميل بالاسم ده عليه رصيد.</p>'}${q ? '' : more('all', hit.length - 10)}</div>` +
      vendorAsk() + `<div class="fduo"><div class="fcard"><h3>بضاعة علينا لازم تتسلم</h3><p class="fsub">عملاء دافعين مقدم أو ليهم مرتجع: ${N(-d.credit)}</p>${credit.length ? table(['العميل', 'ليه'], credit.map((k) => row([`${esc(k.name)}${TAG[k.kind] || ''}<small>${esc(k.rep)}</small>`, N(-k.bal)], go('customer', k.id, k.name))), '', false) : '<p>مفيش.</p>'}</div>` +
      (B.day ? `<div class="fcard"><h3>فلوس مش هتيجي كاش</h3><p class="fsub">من المديونية</p><p><b style="font-size:22px;color:var(--ink)">${N0(B.covered)}</b></p><p>عملاء عليهم فلوس، وليهم عندنا فلوس قصادها. ده عرض بس، والبرنامج مابيعملش أي تسوية.</p><p class="fsub">أرصدة العملاء ${D(d.whole)}، وأرصدة الموردين ${D(B.day)}.</p>${B.list.length ? table(['الطرف', 'عليه', 'ليه', 'الصافي'], B.list.map((t) => row([`${esc(t.name)}${TAG[t.kind] || ''}`, ['عليه', N(t.owes)], ['ليه', N(t.his)], ['الصافي', t.net > 0 ? 'ليه ' + N(t.net) : t.net < 0 ? 'عليه ' + N(-t.net) : 'صفر']], go('customer', t.id, t.name)))) : '<p>لسه مفيش مورد مربوط بعميل.</p>'}</div>` : '') +
      `<div class="fcard"><h3>أرصدة كل مندوب</h3><p class="fsub">صافي أرصدة عملائه</p>${table(['المندوب', 'الصافي', 'حصّل في الفترة'], repRows.map((r) => row([`${esc(r.name)}${old.has(r.day) ? `<small class="am">رصيد ${D(r.day)}</small>` : ''}`, N(r.bal), r.pay == null ? '—' : N(r.pay)], go('rep', r.id, r.name))), `<tr class="ftot"><td>الإجمالي</td><td>${N(d.net)}</td><td>${N(repRows.reduce((n, r) => n + (r.pay || 0), 0))}</td></tr>`, false)}</div></div>`;
  }
  function vendorAsk() {
    const a = V.both.ask; if (!a.length) return '';
    return `<div class="fcard"><h3>مورد وعميل في نفس الوقت؟</h3><p class="fsub">أسماء في الموردين شبه أسماء عملاء. أكّد مرة واحدة والبرنامج يفتكر.</p>${a.slice(0, 8).map((x) => `<div class="fodd"><p><b>${esc(x.name)}</b> ليه عندنا ${N(x.v)}. هو مين من العملاء؟</p><div class="fbtns">${x.like.map((l) => `<button data-vendor="${esc(x.name)}" data-to="${l.id}">${esc(l.name)} <small>(${esc(l.rep)})</small></button>`).join('')}<button data-vendor="${esc(x.name)}" data-to="">مورد بس</button></div></div>`).join('')}</div>`;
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

  // ---------- growth ----------
  function grow() {
    if (!G) return head('النمو', '', false) + wait;
    const c = G.cmp, m = G.months, w = G.weeks, out = [], diff = (n) => `<bdi dir="ltr" class="fnum">${n > 0 ? '+' : ''}${(n / 1e6).toFixed(1)}</bdi>`, short = (n) => N0(n), ch = (r) => (r == null ? '<span class="ftag">جديد</span>' : `<span class="${r >= 0 ? 'up' : 'fdn'}">${r >= 0 ? '▲' : '▼'} ${pct(Math.abs(r))}</span>`);
    if (c) {
      const same = c.a.from.slice(4) === c.b.from.slice(4) && c.a.to.slice(4) === c.b.to.slice(4), ya = same ? c.a.to.slice(0, 4) : era(c.a.from, c.a.to), yb = same ? c.b.to.slice(0, 4) : era(c.b.from, c.b.to), far = c.cats.filter((x) => Math.abs(x.b - x.a) >= 5e5), show = (far.length ? far : c.cats.slice(0, 8)).sort((x, y) => (y.b - y.a) - (x.b - x.a)), sum = (l, k) => l.reduce((n, x) => n + x[k], 0);
      out.push(`<div class="fcard"><h3>المبيعات ${c.total.rate >= 0 ? 'زادت' : 'نزلت'} ${pct(Math.abs(c.total.rate))}${show.some((x) => (x.b - x.a) * c.total.rate < 0) ? '، بس مش في كل الأقسام' : ''}</h3><p class="fsub">من ${big(c.total.a)} لـ${big(c.total.b)}${c.days[0] === c.days[1] ? '' : '، بمتوسط اليوم لأن الفترتين مش نفس الطول'}. الفرق بالمليون جنيه${far.length ? '، للأقسام اللي فرقها نص مليون أو أكتر' : ''}، قبل الخصم وشاملة المقايضة.</p>${both(show.map((x) => [x.name, x.b - x.a]), diff)}<details><summary>كل الأقسام في جدول</summary>${table(['القسم', ya, yb, 'التغيير'], c.cats.map((x) => row([esc(x.name), [ya, short(x.a)], [yb, short(x.b)], ['التغيير', ch(x.rate)]])))}</details></div>`);
      if (c.mix) out.push(`<div class="fcard"><h3>المبيعات زادت، والمكسب؟</h3><p class="fsub">تقدير لو كل صنف فضل بنفس مكسبه في تقرير التكلفة (${era(G.cost.from, G.cost.to)}). يعني الفرق كله من تغيير اللي بنبيعه، قبل الخصم.</p>${table(['', ''], [row([`مكسب الخامات ${ya}`, big(c.mix.gain.a)]), row(['فرق بيع الخارجي<small>مقايضة، ومايتحكمش عليه لوحده</small>', `<span class="${c.mix.out < 0 ? 'fdn' : 'up'}">${big(c.mix.out)}</span>`]), row(['فرق باقي الأصناف', `<span class="${c.mix.rest < 0 ? 'fdn' : 'up'}">${big(c.mix.rest)}</span>`])], `<tr class="ftot"><td>مكسب الخامات ${yb}</td><td>${big(c.mix.gain.b)}</td></tr>`, false)}<p class="fsub" style="margin:8px 0 0">بيغطي ${pct(c.mix.cover)} من المبيعات. الباقي أصناف مالهاش تكلفة في التقرير.</p></div>`);
      if (c.thin != null) out.push(`<div class="fcard"><h3>المبيعات زادت، والمكسب؟</h3>${thin(c.thin)}</div>`);
      if (c.gone.length) out.push(`<div class="fcard"><h3>أصناف مربحة بتختفي</h3><p class="fsub">${count(c.gone.length, 'صنف واحد', 'صنفين', 'أصناف', 'صنف')} من منتجاتنا، مكسبهم على التكلفة 33% أو أكتر، ونزلوا أكتر من 40%: من ${big(sum(c.gone, 'a'))} لـ${big(sum(c.gone, 'b'))}. المكسب اللي ضاع حوالي <b>${big(sum(c.gone, 'lost'))}</b>. السؤال: نقص مخزون، ولا المندوبين بطّلوا يعرضوهم؟</p>${table(['الصنف', ya, yb, 'مكسب ضاع'], (list.gone ? c.gone : c.gone.slice(0, 5)).map((x) => row([`${esc(x.name)}<small>${esc(x.grp)}</small>`, [ya, short(x.a)], [yb, short(x.b)], ['مكسب ضاع', short(x.lost)]], go('cost', x.id, x.name))))}${more('gone', c.gone.length - 5)}${c.bareGone.length ? `<p class="fsub" style="margin:10px 0 0">وكمان نزلوا، بس مكسبهم مش معروف لأن مالهمش تكلفة في التقرير: ${c.bareGone.map((x) => `${esc(x.name)} (كان ${short(x.a)})`).join('، ')}.</p>` : ''}</div>`);
      const two = (t, d, l) => `<div class="fcard"><h3>${t}</h3><p class="fsub">${d}</p>${table(['الصنف', ya, yb], l.slice(0, 8).map((x) => row([`${esc(x.name)}<small>${ch(x.rate)}</small>`, short(x.a), short(x.b)])), '', false)}</div>`;
      out.push(`<div class="fduo">${two('أصناف بتكبر', 'أكتر 8 أصناف مبيعاتها زادت', c.up)}${two('أصناف بتصغر', 'أكتر 8 أصناف مبيعاتها نزلت', c.down)}</div>`);
    } else out.push(none('السنة دي قدام اللي فاتت', 'محتاجة ملف الـExcel «مقارنة مبيعات الأصناف 2025 مقابل 2026». بيترفع مرة واحدة.'));
    if (m) { const x = m.list.find((l) => l.tele === list.tele) || m.list[0]; out.push(`<div class="fcard"><h3>المبيعات والتحصيل شهر بشهر</h3><p class="fsub">${reps(x.reps.length)} ${x.tele ? 'تلي سيلز' : 'خارجي'}: ${namesOf(x.reps)}. مش كل المندوبين في الملف، فده مش إجمالي الشركة.</p>${m.list.length > 1 ? `<div class="fseg">${m.list.map((l) => `<button data-set="tele" data-v="${l.tele ? 1 : ''}" aria-pressed="${l === x}">${l.tele ? 'التلي سيلز' : 'المندوبين الخارجي'}</button>`).join('')}</div>` : ''}<div class="flg" style="margin-top:10px"><span><i style="background:var(--s1)"></i>مبيعات</span><span><i style="background:var(--s2)"></i>تحصيل</span></div><p class="fsub" style="margin:0">بالمليون جنيه، وأول شهر على اليمين</p><div class="fline"></div><details><summary>الأرقام في جدول</summary>${table(['الشهر', 'مبيعات', 'تحصيل'], x.months.map((r) => row([MON[r.m - 1], N0(r.sales), N0(r.pay)])), `<tr class="ftot"><td>الإجمالي</td><td>${N0(x.months.reduce((n, r) => n + r.sales, 0))}</td><td>${N0(x.months.reduce((n, r) => n + r.pay, 0))}</td></tr>`, false)}</details></div>`); }
    else out.push(none('شهر بشهر', 'محتاج ملف الـExcel بتاع مبيعات وتحصيل المندوبين بالشهر.'));
    if (w.list.length) {
      const max = Math.max(1, ...w.list.map((x) => x.sales / x.days)), who = (t, d, l) => (l == null ? '' : `<div class="fcard"><h3>${t}</h3><p class="fsub">${d}</p>${l.length ? table(['العميل', 'اشترى بـ'], l.slice(0, 10).map((x) => row([`${esc(x.name)}<small>${esc(x.rep)}</small>`, N(x.total)], go('customer', x.id, x.name))), '', false) : '<p style="margin:0">مفيش.</p>'}</div>`);
      out.push(`<div class="fcard"><h3>أسبوع بأسبوع</h3><p class="fsub">متوسط مبيعات اليوم بالجنيه، علشان طول الفترات بيختلف${w.list.some((x) => x.barter) ? '، ومن غير المقايضة المتعلّمة' : ''}.</p>${w.list.slice(-10).map((x) => `<div class="fg" style="cursor:default"><span>${span(x, false)}</span><div class="fb"><i style="width:${Math.max(0, x.sales / x.days) / max * 68}%;background:var(--s1)"></i>${N0(x.sales / x.days)}</div></div>`).join('')}${w.avg ? `<p style="margin:8px 0 0">آخر أسبوع ${N0(w.avg.now)} في اليوم، ومتوسط الأربعة اللي قبله ${N0(w.avg.value)}.</p>` : `<p class="fsub" style="margin:8px 0 0">لسه بنجمّع بيانات: المقارنة بمتوسط 4 أسابيع محتاجة 5 أسابيع، وعندنا ${w.list.length}. والعملاء اللي وقفوا محتاجين 8.</p>`}</div>`);
      if (w.fresh || w.stopped) out.push(`<div class="fduo">${who('عملاء جداد', 'أول مرة يشتروا في آخر 4 أسابيع', w.fresh)}${who('عملاء وقفوا', 'كانوا بيشتروا بانتظام، ومفيش فواتير آخر 4 أسابيع', w.stopped)}</div>`);
    }
    return head('النمو', c ? `${era(c.b.from, c.b.to)} قدام ${era(c.a.from, c.a.to)}` : '', false) + out.join('');
  }
  function chart() {
    const el = $('.fline', root); if (!el || !G?.months) return; const d = (G.months.list.find((l) => l.tele === list.tele) || G.months.list[0]).months, n = d.length, w = Math.max(300, Math.min(1000, el.clientWidth || 700)), h = 230, top = Math.max(1e5, ...d.flatMap((r) => [r.sales, r.pay])), st = [0.25, 0.5, 1, 2, 5, 10, 20].map((x) => x * 1e6).find((x) => top / x <= 4.5) || 5e7, end = Math.ceil(top / st) * st, pad = n > 1 ? (w - 70) / (n - 1) : 0;
    const x = (i) => w - 26 - i * pad, y = (v) => h - 34 - v / end * (h - 54), path = (k) => d.map((r, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(r[k]).toFixed(1)).join(''), grid = []; for (let v = 0; v <= end + 1; v += st) grid.push(v);
    el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="مبيعات وتحصيل ${n} شهر">${grid.map((v) => `<line x1="40" x2="${w - 8}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="20" y="${y(v) + 4}" text-anchor="middle" direction="ltr">${v / 1e6}</text>`).join('')}${d.map((r, i) => (w < 560 && i % 2 ? '' : `<text x="${x(i)}" y="${h - 8}" text-anchor="middle">${MON[r.m - 1]}</text>`)).join('')}${[['sales', 1], ['pay', 2]].map(([k, c]) => `<path d="${path(k)}" fill="none" stroke="var(--s${c})" stroke-width="2" stroke-linejoin="round"/>${d.map((r, i) => `<circle cx="${x(i)}" cy="${y(r[k])}" r="4" fill="var(--s${c})" stroke="var(--card)" stroke-width="2"/>`).join('')}`).join('')}${d.map((r, i) => `<rect x="${x(i) - (pad || w) / 2}" y="0" width="${pad || w}" height="${h - 24}" fill="transparent" tabindex="0" data-tip="${MON[r.m - 1]} ${r.y}\nمبيعات ${Math.round(r.sales).toLocaleString('en-US')}\nتحصيل ${Math.round(r.pay).toLocaleString('en-US')}"/>`).join('')}</svg>`;
  }

  // ---------- profit ----------
  const SORT = { own: 'منتجاتنا', for: 'تصنيع للغير', out: 'خارجي', raw: 'خامات' };
  // most of the sales have no cost: the gain is not said, and he is told why
  const thin = (cover) => `<p><span class="ftag am">! تكلفة ناقصة</span> تقرير التكلفة بيغطي ${pct(cover || 0)} بس من المبيعات، فرقم المكسب مش هيبقى صح. اتأكد إن تقرير التكلفة مرفوع لنفس السنة وفيه كل الأصناف، وارفعه من «رفع التقارير».</p>`;
  function prof() {
    if (!Q) return head('الأرباح', '', false) + wait;
    const q = Q, out = [], seg = (k, l) => `<div class="fseg">${l.map(([v, n]) => `<button data-set="${k}" data-v="${v}" aria-pressed="${list[k] === v}">${n}</button>`).join('')}</div>`, find = (k, ph) => `<input type="search" data-keep="${k}" placeholder="${ph}" aria-label="${ph}" value="${esc(list[k])}">`, has = (k, t) => !norm(list[k]).trim() || norm(t).includes(norm(list[k]).trim());
    const cost = q.cost && era(q.cost.from, q.cost.to), low = (r) => (r == null ? '' : r < 0 ? 'fdn' : r * 100 < q.limits.weak ? 'am' : '');
    if (!q.cost) out.push(none('بنكسب من مين ومن إيه؟', 'محتاجة تقرير التكلفة من QuickBooks: Sales by Item Summary، PDF، ومعاه عمود الـCOGS.'));
    if (q.customers) {
      const T = q.total, l = q.customers.filter((k) => has('cq', k.name + ' ' + k.rep) && (list.csort !== 'low' || (k.gain != null && k.net > 5e4))), s = list.csort === 'low' ? [...l].sort((a, b) => a.rate - b.rate) : l, n = list.cust || list.cq ? s.slice(0, 200) : s.slice(0, 10);
      out.push(`<div class="fcard"><h3>بنكسب من مين؟</h3><p class="fsub">${q.src === 'year' ? `مبيعات ${span(q.year)}` : `فواتير ${span(V.period)}`}، بعد الخصم، بتكلفة ${cost}. الشحن مش محسوب.</p>${T.thin ? thin(T.cover) : table(['', ''], [row(['مكسب الخامات من كل العملاء', `<b>${N0(T.gain)}</b><small>${rate(T.rate)} على التكلفة</small>`])], '', false)}<div class="ftool">${q.year && V?.sales ? seg('src', [['year', 'السنة'], ['week', 'الأسبوع']]) : ''}${seg('csort', [['top', 'الأعلى مكسب'], ['low', 'الأضعف']])}</div><div class="ftool">${find('cq', 'ابحث باسم العميل أو المندوب')}</div>${n.length ? table(['العميل', 'المبيعات', 'المكسب', 'مكسب على التكلفة'], n.map((k) => row([`${esc(k.name)}${TAG[k.kind] || ''}<small>${esc(k.rep)}${k.cover != null && k.cover < 0.9 ? ` · <span class="am">${pct(1 - k.cover)} من مبيعاته من غير تكلفة</span>` : ''}</small>`, ['المبيعات', N0(k.sales)], ['المكسب', k.gain == null ? '<span class="ftag am">تكلفة ناقصة</span>' : N0(k.gain)], ['مكسب على التكلفة', `<span class="${low(k.rate)}">${rate(k.rate)}</span>`]], go('customer', k.id, k.name)))) : '<p>مفيش عميل بالاسم ده.</p>'}${list.cq ? '' : more('cust', s.length - 10)}<p class="fsub" style="margin:8px 0 0">بيغطي ${pct(T.cover || 0)} من المبيعات. خصم الفاتورة متوزع على أصنافها بنسبة القيمة.</p></div>`);
    }
    if (q.items) {
      const l = q.items.filter((i) => has('iq', i.name + ' ' + i.grp)), s = list.isort === 'low' ? l.filter((i) => i.rate != null && i.sort !== 'out' && i.sales > 5e4).sort((a, b) => a.rate - b.rate) : list.isort === 'none' ? l.filter((i) => i.unit == null && i.sales > 0).sort((a, b) => b.sales - a.sales) : l.filter((i) => i.unit != null), n = list.goods || list.iq ? s.slice(0, 200) : s.slice(0, 10);
      out.push(`<div class="fcard"><h3>بنكسب من إيه؟</h3><p class="fsub">متوسط ${cost} للعبوة الواحدة، قبل الخصم. دوس على الصنف تشوف أقصى خصم وحاسبة السعر.</p><div class="ftool">${seg('isort', [['top', 'الأعلى مكسب'], ['low', 'الأضعف'], ['none', 'من غير تكلفة']])}</div><div class="ftool">${find('iq', 'ابحث باسم الصنف')}</div>${n.length ? table(['الصنف', 'سعر البيع', 'التكلفة', 'المكسب', 'مكسب على التكلفة'], n.map((i) => row([`${esc(i.name)}<small>${esc(i.grp || SORT[i.sort] || '')} · اتباع بـ${N0(i.sales)}</small>`, ['سعر البيع', i.price == null ? '—' : N(i.price)], ['التكلفة', i.unit == null ? '<span class="ftag am">تكلفة ناقصة</span>' : N(i.unit)], ['المكسب', i.gain == null ? '—' : N0(i.gain)], ['مكسب على التكلفة', `<span class="${low(i.rate)}">${rate(i.rate)}</span>`]], go('cost', i.id, i.name)))) : '<p>مفيش أصناف هنا.</p>'}${list.iq ? '' : more('goods', s.length - 10)}</div>`);
    }
    if (q.reps) { const r = q.reps, sh = r.list.filter((x) => x.share != null).sort((a, b) => b.share - a.share); out.push(`<div class="fcard"><h3>صافي ربح كل مندوب</h3><p class="fsub">${era(r.from, r.to)}، بالجنيه، بعد مرتباته وعمولاته ومصاريفه. للمندوبين اللي في الملف بس.</p>${both(r.list.map((x) => [x.name, x.net]), (v) => N0(v))}<details><summary>التفاصيل</summary>${table(['المندوب', 'المبيعات', 'المكسب', 'على التكلفة', 'مصاريفه', 'الصافي'], r.list.map((x) => row([esc(x.name), ['المبيعات', N0(x.sales)], ['المكسب', N0(x.gain)], ['على التكلفة', rate(x.rate)], ['مصاريفه', N0(x.exp)], ['الصافي', N0(x.net)]])))}</details>${sh.length ? `<details><summary>عمولة من التحصيل${sh.some((x) => x.odd) ? ' <span class="ftag am">للمراجعة</span>' : ''}</summary><p class="fsub">عمولات المندوب ÷ تحصيله في نفس الفترة. المتوسط ${pct(r.share, 1)}. التحصيل ممكن يكون فيه تسويات مش كاش، فالنسب تقريبية.</p>${table(['المندوب', 'العمولة', 'التحصيل', 'النسبة'], sh.map((x) => row([esc(x.name) + (x.odd ? ' <span class="ftag am">راجعها مع الحسابات</span>' : ''), ['العمولة', N0(x.comm)], ['التحصيل', N0(x.pay)], ['النسبة', pct(x.share, 1)]])))}</details>` : ''}</div>`); }
    else out.push(none('صافي ربح كل مندوب', 'محتاج ملف الـExcel بتاع ربحية المندوبين.'));
    out.push(barter(q.barter), company(q.company));
    return head('الأرباح', 'المكسب هنا بعد الخامات والتعبئة، وقبل العمالة والتشغيل.', false) + out.join('');
  }
  function barter(b) {
    const f = norm(list.bq).trim(), all = f ? [...new Map([...(V?.customers || []), ...(Q.customers || [])].map((k) => [k.id, k])).values()] : [], hit = all.filter((k) => norm(k.name).includes(f)).slice(0, 8);
    const pick = `<label class="fpick">علّم عميل مقايضة<input type="search" data-keep="bq" placeholder="اكتب اسم العميل" value="${esc(list.bq)}"></label>${!f ? '' : hit.length ? `<div class="fbtns">${hit.map((k) => `<button data-mix="${k.id}" aria-pressed="${k.kind === 'mixed'}">${esc(k.name)} <small>(${esc(k.rep)})</small></button>`).join('')}</div>` : '<p class="fsub">مفيش عميل بالاسم ده.</p>'}`;
    if (!b.customers.length) return `<div class="fcard"><h3>بضاعة ببضاعة</h3><p style="margin:0">لسه مفيش عميل متعلّم مقايضة. اكتب اسمه ودوس عليه.</p>${pick}</div>`;
    const s = (n) => `<span class="${n < 0 ? 'fdn' : 'up'}"><bdi dir="ltr">${n > 0 ? '+' : ''}${Math.round(n).toLocaleString('en-US')}</bdi></span>`;
    return `<div class="fcard"><h3>بضاعة ببضاعة <span class="ftag">تقديري</span></h3>${b.thin ? thin(b.cover) : b.now == null ? '<p>محتاجة تقرير التكلفة وملف مبيعات العملاء بالأصناف.</p>' : `<p class="fsub">${span({ from: b.from, to: b.to })}، ${count(b.customers.length, 'عميل واحد', 'عميلين', 'عملاء', 'عميل')}. فواتيرهم مش مكتوب عليها مقايضة، فالحساب على كل اللي أخدوه.</p>${table(['', ''], [row([`مكسب بضاعتنا اللي خرجت<small>خرجت بـ${N0(b.gave.sales)}، ومكسبها ${rate(b.gave.rate)} على التكلفة</small>`, s(b.gave.gain)]), row([`خسارة بيع الخارجي<small>اتباع بـ${N0(b.ext.sales)}، وتكلفته ${N0(b.ext.cost)}${b.ext.none ? `، و${N0(b.ext.none)} من غير تكلفة` : ''}</small>`, s(-b.ext.loss)]), row(['<b>النتيجة دلوقتي</b>', s(b.now)]), ...(b.later == null ? [] : [row([`لو سددنا الباقي بضاعة<small>صافي اللي ليهم عندنا ${N0(b.owed)} (موردين ${D(b.vendorsDay)})</small>`, s(b.later)])])], '', false)}${b.later == null ? '<p class="fsub">علشان نعرف اللي ليهم عندنا، ارفع تقرير الموردين (Vendor Balance Summary).</p>' : ''}${b.least > 0 ? `<p style="margin:8px 0 0">بيع الخارجي بيرجّع ${pct(b.back)} من تكلفته. علشان الصفقة ماتخسرش، بضاعتنا لازم تخرج بمكسب ${pct(b.least)} على التكلفة أو أكتر.</p>` : ''}${b.unknown > 0 ? `<p class="am" style="margin:8px 0 0">سؤال: فيه خارجي بتكلفة ${N0(b.unknown)} مش باين جه من مين.</p>` : ''}`}<details><summary>العملاء</summary>${table(['العميل', 'مبيعات السنة', 'الصافي'], b.customers.map((k) => row([esc(k.name), k.sales == null ? '—' : N0(k.sales), k.net == null ? '—' : k.net > 0 ? 'ليه ' + N0(k.net) : k.net < 0 ? 'عليه ' + N0(-k.net) : 'صفر'], go('customer', k.id, k.name))), '', false)}</details>${pick}</div>`;
  }
  function company(c) {
    if (!c) return none('الشركة كلها', 'محتاجة القوايم المالية من QuickBooks: قايمة الدخل، والميزانية، والتدفقات النقدية، PDF بعمود واحد.');
    const l = c.list.slice(-3), H = l.map((x) => era(x.from, x.to)), r = (n, f) => `<tr><td>${n}</td>${l.map((x) => `<td>${f(x) ?? '—'}</td>`).join('')}</tr>`, grid = (rows) => `<div class="fscr"><table class="ftb fco"><thead><tr><th></th>${H.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`, bs = (f) => (x) => (x.bs ? f(x.bs, x) : null), d = (v) => (v == null ? null : `<bdi dir="ltr" class="fnum">${Math.round(v)}</bdi> يوم`), now = c.list.at(-1), flow = c.list.filter((x) => x.cf).at(-1), hasPart = l.some((x) => x.bs?.partner.length);
    return `<div class="fcard"><h3>الشركة كلها</h3><p class="fsub">من القوايم المالية. م = مليون جنيه.</p>${grid([r('المبيعات', (x) => M(x.sales)), r('المكسب قبل المصاريف', (x) => M(x.gain)), r('مكسب على التكلفة', (x) => rate(x.rate)), r('المصاريف', (x) => M(x.exp)), r('<b>صافي الربح</b>', (x) => `<b>${M(x.net)}</b>`)])}<p class="fsub" style="margin:8px 0 0">من غير مصاريف تشغيل المصنع.</p>${c.lack.length ? `<p style="margin:10px 0 0"><span class="ftag am">للعلم</span> ربح ${H.at(-1)} ممكن يقل بعد التسويات. في ${era(c.prev.from, c.prev.to)} كان فيه: ${c.lack.map((x) => `${esc(x.name)} ${N0(x.v)}`).join('، ')}. ومش موجودين لسه في الفترة دي.</p>` : ''}</div>` +
      `<div class="fcard"><h3>مؤشرات الشركة</h3>${grid([r('المصاريف من كل 100 جنيه بيع', (x) => (x.expRate == null ? null : N(Math.round(x.expRate * 1000) / 10))), r('متوسط المبيعات في الشهر', (x) => M(x.sales / x.months)), r('نقطة التعادل في الشهر<small>أقل بيع مايخسّرش</small>', (x) => M(x.even)), r('أيام التحصيل<small>البيع بيتحصّل بعد كام يوم</small>', bs((b) => d(b.dso))), r('أيام المخزون', bs((b) => d(b.dio))), r('الأصول المتداولة ÷ الالتزامات القريبة', bs((b) => b.current?.toFixed(1))), r('لينا عند العملاء', bs((b) => M(b.owed))), r('المخزون', bs((b) => M(b.stock))), r('علينا للموردين', bs((b) => M(b.payable))), r('الخزن والبنوك', bs((b) => M(b.bank))), ...(hasPart ? [r('منها تحويلات لحساب شريك', bs((b) => M(b.partner.reduce((n, p) => n + p.v, 0)))), r('الخزن والبنوك من غيرها', bs((b) => M(b.free)))] : [])])}<p class="fsub" style="margin:8px 0 0">نقطة التعادل: المصاريف الثابتة ÷ اللي بيفضل من كل جنيه بيع. العمولات بتتحرك مع التحصيل، فالحساب بيفترض إن التحصيل قريب من البيع.</p>` +
      `<details><summary>أنهي مصاريف ثابتة وأنهي بتزيد مع البيع؟${c.sure ? '' : c.fresh ? ` <span class="ftag am">${c.fresh} مش مربوط</span>` : ' <span class="ftag am">محتاج تأكيدك</span>'}</summary><p class="fsub">البرنامج اقترح النوع. غيّر اللي مش مظبوط، وأكّد مرة واحدة.</p>${table(['المصروف', 'النوع'], c.types.map((t) => row([`${esc(t.name)}${t.sure ? '' : ' <span class="ftag am">مش مربوط</span>'}<small>${N0(t.v)} في كل الفترات</small>`, `<select data-acct="${esc(t.k)}" aria-label="نوع ${esc(t.name)}"><option value="fix"${t.type === 'fix' ? ' selected' : ''}>ثابت</option><option value="var"${t.type === 'var' ? ' selected' : ''}>بيزيد مع البيع</option></select>`])), '', false)}<div class="fbtns"><button class="fbig" data-accts>أكّد الأنواع</button></div></details></div>` +
      (flow ? `<div class="fcard"><h3>الفلوس جت منين وراحت فين؟</h3><p class="fsub">${era(flow.from, flow.to)}، بالجنيه. على الشمال فلوس دخلت أو ماتدفعتش لسه، وعلى اليمين فلوس خرجت أو لسه عند الناس.</p>${both(flow.cf.from.map((x) => [x.name, x.v]), (v) => N0(v))}<p style="margin:8px 0 0">${flow.cf.change >= 0 ? 'النقدية زادت' : 'النقدية نقصت'} ${N0(Math.abs(flow.cf.change))} في الفترة.</p></div>` : '');
  }

  // ---------- uploading ----------
  let sending = [];
  // A photo of the suppliers' balances: what was read from it, in a table the owner corrects beside the photo. ED: what he typed and
  // didn't save yet, by draft, so drawing the screen again doesn't lose it.
  const ED = new Map(), lat = (v) => String(v ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/[٬،]/g, ',').replace(/[−–—]/g, '-');
  const pias = (v) => { const t = lat(v).replace(/[\s,]/g, ''); if (!t) return null; if (!/^-?\d*\.?\d{0,2}$/.test(t) || !/\d/.test(t)) return NaN; return Math.round(Number(t) * 100) || 0; }, shown = (p) => (p == null ? '' : F(p / 100));
  const ed = (r) => { const h = r.reports[0]; if (!ED.has(r.id)) ED.set(r.id, { rows: h.photo.rows.map((x) => ({ name: x.name, v: shown(x.v), sure: x.sure })), asOf: h.asOf || '', total: shown(h.photo.total), noTotal: h.photo.noTotal, dirty: false }); return ED.get(r.id); };
  const adds = (e) => { const vs = e.rows.map((x) => pias(x.v)), sum = vs.reduce((n, v) => n + (v || 0), 0), t = pias(e.total); return `مجموع ${count(e.rows.length, 'سطر واحد', 'سطرين', 'سطور', 'سطر')}: <b>${N(sum / 100)}</b> ${vs.some(Number.isNaN) || Number.isNaN(t) ? '<span class="ftag r">فيه رقم مش مظبوط</span>' : t == null ? '' : t === sum ? '<span class="ftag ok">✓ زي الإجمالي</span>' : `<span class="ftag r">✗ الفرق ${N(Math.abs(t - sum) / 100)}</span>`}`; };
  function photoBox(r) {
    const e = ed(r), h = r.reports[0], look = e.rows.filter((x) => !x.sure).length;
    return `<div class="fpho" data-ph="${r.id}"><div class="fpic">${Array.from({ length: h.last }, (_, i) => `<a href="/api/finance/photo/${r.id}/${i}" target="_blank" rel="noopener"><img src="/api/finance/photo/${r.id}/${i}" alt="الصورة ${i + 1}" loading="lazy"></a>`).join('')}</div><div>
      <p>${e.rows.length ? 'قارن الجدول بالصورة وصلّح أي غلطة.' + (look ? ' السطور <span class="ftag am">الصفرا</span> القراية فيها مش أكيدة.' : '') : 'مااتقراش ولا سطر. لو الصورة بخط الإيد، اكتب السطور هنا من الصورة.'}</p>
      <label class="fday">تاريخ الأرصدة <input type="date" data-pe="asOf" value="${esc(e.asOf)}"></label>
      <div class="fgrid">${e.rows.map((x, i) => `<div class="fln${x.sure ? '' : ' am'}"><input type="text" data-pe="name" data-i="${i}" maxlength="150" value="${esc(x.name)}" aria-label="اسم المورد، سطر ${i + 1}" placeholder="اسم المورد"><input type="text" class="fmon" inputmode="decimal" dir="ltr" data-pe="v" data-i="${i}" value="${esc(x.v)}" aria-label="الرصيد، سطر ${i + 1}" placeholder="الرصيد" autocomplete="off"><button data-psign="${i}" aria-label="موجب أو سالب، سطر ${i + 1}">±</button><button data-pdel="${i}" aria-label="امسح سطر ${i + 1}">✕</button></div>`).join('')}</div>
      <div class="fbtns"><button data-padd>+ سطر</button></div>
      <label class="fday">الإجمالي المكتوب في الصورة <input type="text" class="fmon" inputmode="decimal" dir="ltr" data-pe="total" value="${esc(e.total)}" autocomplete="off"${e.noTotal ? ' disabled' : ''}></label><label class="fchk"><input type="checkbox" data-pe="noTotal"${e.noTotal ? ' checked' : ''}> الصورة مفيهاش إجمالي</label>
      <p data-adds role="status">${adds(e)}</p><div class="fbtns"><button class="fbig" data-psave="${r.id}">راجعت الجدول، احفظ</button></div></div></div>`;
  }
  const savePhoto = (id) => { const e = ED.get(id), rows = e.rows.map((x) => ({ name: x.name.trim(), v: pias(x.v) })), total = e.noTotal ? null : pias(e.total); if ([total, ...rows.map((x) => x.v)].some(Number.isNaN)) throw new Said('فيه رقم مش مظبوط في الجدول. راجعه.'); return act('photo', { id, asOf: e.asOf || null, rows, total, noTotal: e.noTotal }).then(() => ED.delete(id)); };
  const isPic = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i.test(f.name);
  // upright, on white, and big enough for the letters to be read: a small screenshot is made larger, a large photo smaller
  async function jpeg(f) {
    let im; try { im = await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { throw new Said('الصورة دي مابتفتحش هنا. خد لها سكرين شوت وارفعه.'); }
    const big = Math.max(im.width, im.height), k = big > 2600 ? 2600 / big : Math.max(1, Math.min(3, 1700 / im.width, 2600 / big)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height); im.close?.();
    const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9)); if (!b) throw new Said('الصورة دي مابتفتحش هنا. خد لها سكرين شوت وارفعه.'); return b;
  }
  function up() {
    const stop = R.some((r) => r.stop.length), pic = R.some((r) => r.reports[0].photo && (r.stop.length || ED.get(r.id)?.dirty)), ask = R.some((r) => r.ask.some((a) => !a.choice)), done = S.files.filter((f) => f.state !== 'draft');
    const kinds = (r) => [...r.reports.reduce((m, x, i) => m.set(x.kind + (x.st || ''), [...(m.get(x.kind + (x.st || '')) || []), { ...x, i }]), new Map())];
    const line = (r) => kinds(r).map(([k, rs]) => { const bad = rs.some((x) => x.errors.length), pic = rs[0].photo, when = [...new Set(rs.map((x) => (x.from ? span(x) : D(x.asOf, true) || 'من غير تاريخ')))].join('، '); return row([`${STN[rs[0].st] || KIND[rs[0].kind] || 'تقرير مش معروف'}<small>${esc(when)}${rs.length > 1 ? ' · ' + count(rs.length, 'تقرير', 'تقريرين', 'تقارير', 'تقرير') : ''}</small>`, ['السطور', N(rs.reduce((n, x) => n + x.lines, 0))], ['الإجمالي', N(rs.reduce((n, x) => n + x.total, 0))], ['المراجعة', pic && r.stop.length ? '<span class="ftag am">! محتاج مراجعتك</span>' : pic?.noTotal ? '<span class="ftag">من غير إجمالي</span>' : bad ? '<span class="ftag r">✗ مش راكب</span>' : '<span class="ftag ok">✓ مطابق للتقرير</span>']]); }).join('');
    const note = (n) => `<p><span class="ftag am">! للعلم</span> ${esc(n.msg)}${n.rows?.length ? `<br><small class="fsub">${n.rows.map((x) => `${x.no ? 'رقم ' + esc(x.no) + ' · ' : ''}${D(x.date)} · ${esc(x.customer)} · ${F(x.amount)}`).join('<br>')}</small>` : ''}</p>`;
    const q = (r, a) => { if (a.q) return `<div class="fodd"><p><span class="ftag r">محتاج إجابتك</span> ${esc(a.q)}</p><div class="fbtns"><button data-choice="new" data-b="${r.id}" data-k="${esc(a.key)}" aria-pressed="${a.choice === 'new'}">${esc(a.yes)}</button></div><p class="fsub">لو لأ، امسح الملف ده.</p></div>`; const w = a.type === 'Payment' ? 'إيصال' : a.type === 'Credit Memo' ? 'مرتجع' : 'فاتورة', b = (c, t) => `<button data-choice="${c}" data-b="${r.id}" data-k="${esc(a.key)}" aria-pressed="${a.choice === c}">${t}</button>`; return `<div class="fodd"><p><span class="ftag r">محتاج إجابتك</span> ${w} رقم <b>${esc(a.no)}</b> (${esc(a.customer)}) موجود قبل كده بشكل مختلف: كان ${N(a.old.total)} يوم ${D(a.old.date)}، وبقى ${N(a.now.total)} يوم ${D(a.now.date)}.</p><div class="fbtns">${b('new', 'خد الجديد')}${b('old', 'سيب القديم')}${b('both', 'الاتنين صح')}</div></div>`; };
    return head('رفع تقارير الأسبوع', 'ترفع، تراجع، تعتمد. مفيش حاجة بتتغير قبل ما تعتمد.', false) +
      `<div class="fcard"><h3>1. ارفع الملفات كلها مرة واحدة</h3><p class="fsub">البرنامج بيعرف لوحده كل ملف فيه إيه: مبيعات، تحصيل، مديونية، تكلفة، موردين، قوايم مالية، أو ملفات السنة الـExcel. أرصدة الموردين ممكن ترفعها صورة، ولو كذا صفحة اختار صورهم مع بعض.</p><label class="fdrop"><b>اختار الملفات</b><span>PDF من QuickBooks أو Excel، أو صورة لأرصدة الموردين</span><input type="file" id="finFiles" accept="image/*,application/pdf,.pdf,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple${busy ? ' disabled' : ''}></label>${sending.length ? `<div style="margin-top:10px" role="status">${sending.map((x) => `<p>${x.state === 'ok' ? '<span class="ftag ok">✓ اتقرا</span>' : x.state === 'bad' ? '<span class="ftag r">✗ ماترفعش</span>' : x.state === 'now' ? '<span class="ftag">بيتقري…</span>' : '<span class="ftag">مستني</span>'} ${esc(x.name)}${x.msg ? `<br><small class="${x.state === 'bad' ? 'fneg' : 'fsub'}">${esc(x.msg)}</small>` : ''}</p>`).join('')}</div>` : ''}</div>` +
      (R.length ? `<div class="fcard"><h3>2. راجع الملخص</h3>${R.map((r) => `<div style="margin-top:12px"><p class="fsub" style="margin:0">${esc(r.name)} · <a href="/api/finance/file/${r.id}" target="_blank" rel="noopener">افتح الملف</a></p><table class="ftb fstk"><thead><tr><th>التقرير</th><th>السطور</th><th>الإجمالي</th><th>المراجعة</th></tr></thead><tbody>${line(r)}</tbody></table>${r.reports[0].photo ? photoBox(r) : ''}${r.stop.slice(0, 8).map((x) => x.photo ? `<p><span class="ftag am">! باقي</span> ${esc(x.msg)}</p>` : `<p><span class="ftag r">✗ مش راكب</span> ${esc(x.title)} (صفحة ${x.pages[0]}${x.pages[1] > x.pages[0] ? '–' + x.pages[1] : ''}): ${esc(x.msg)}</p>`).join('')}${r.ask.map((a) => q(r, a)).join('')}${r.note.map(note).join('')}<div class="fbtns"><button data-drop="${r.id}">امسح الملف ده</button></div></div>`).join('')}</div>` +
        `<div class="fcard"><h3>3. اعتمد</h3><p data-apmsg>${pic ? 'كمّل مراجعة جدول الصورة واحفظه الأول.' : stop ? 'فيه ملف أرقامه مش راكبة. امسحه واطبع التقرير من QuickBooks تاني، وبعدها اعتمد الباقي.' : ask ? 'جاوب على السؤال اللي فوق الأول.' : 'الأرقام هتظهر في الشاشات على طول. ولو اكتشفت غلطة بعدها، فيه زرار «إلغاء الرفع».'}</p><button class="fbig" data-approve${stop || pic || ask || busy ? ' disabled' : ''}>اعتمد ${R.length > 1 ? 'التقارير' : 'التقرير'}</button></div>` : '') +
      (S.names.length ? `<div class="fcard"><h3>أسماء مقصوصة في التقارير</h3><p class="fsub">تأكدها مرة واحدة والبرنامج يفتكرها.</p>${S.names.map((n) => `<div class="fodd"><p><b>${esc(n.name)}…</b> <span class="ftag">${esc(n.rep)}</span> هو مين؟</p><div class="fbtns">${n.like.map((l) => `<button data-name="${n.id}" data-to="${l.id}">${esc(l.name)}</button>`).join('')}<button data-name="${n.id}">عميل تاني لوحده</button></div></div>`).join('')}</div>` : '') +
      (done.length ? `<div class="fcard"><h3>الملفات اللي اترفعت</h3>${table(['الملف', 'فيه إيه', 'الحالة', ''], done.map((f) => row([`<a href="/api/finance/file/${f.id}" target="_blank" rel="noopener">${esc(f.name)}</a>`, ['فيه إيه', f.kinds.map((k) => `${STN[k.st] || KIND[k.kind] || ''} ${k.from === k.to ? D(k.to, true) : span(k)}<small>${N(k.total)}</small>`).join('')], ['الحالة', f.state === 'approved' ? '<span class="ftag ok">معتمد</span>' : '<span class="ftag">ملغي</span>'], f.state === 'approved' ? `<button data-cancel="${f.id}" data-n="${esc(f.name)}">إلغاء الرفع</button>` : ''])))}</div>` : '');
  }
  async function send(files) {
    if (busy || !files.length) return;
    // the photos chosen together are the pages of one list
    const pics = files.filter(isPic), jobs = [...files.filter((f) => !isPic(f)).map((f) => ({ f, name: f.name })), ...(pics.length ? [{ pics, name: pics.length === 1 ? pics[0].name : `${pics[0].name} + ${pics.length - 1}` }] : [])];
    busy = true; sending = jobs.map((x) => ({ name: x.name, state: 'wait' })); draw();
    for (const [i, { f, pics: ps, name }] of jobs.entries()) {
      const x = sending[i]; x.state = 'now'; x.msg = ps ? 'قراية الصورة ممكن تاخد دقيقة.' : ''; draw();
      try {
        let url = '/api/finance/upload?name=' + encodeURIComponent(name), body = f;
        if (ps) { if (ps.length > 6) throw new Said('ارفع 6 صور بالكتير في المرة.'); const bs = []; for (const p of ps) bs.push(await jpeg(p)); body = new Blob(bs); url = `/api/finance/photos?name=${encodeURIComponent(name)}&sizes=${bs.map((b) => b.size)}`; }
        if (body.size > 20 * 1048576) throw new Said(ps ? 'الصور كبيرة قوي. ارفعها على مرتين.' : 'الملف أكبر من 20 ميجا.');
        // the net may drop while a photo is being read: the reading goes on there, and asking again finds it
        let r; for (let n = 0; ; n++) try { r = await call(url, body, 'application/octet-stream'); break; } catch (e) { const wait = ps && e.status === 503 && n < 30; if (!wait && (e instanceof Said || n >= 2)) throw e; await new Promise((ok) => setTimeout(ok, wait ? 4000 : 1500)); }
        x.state = 'ok'; x.msg = r.again === 'approved' ? 'الملف ده اترفع واتعمد قبل كده، فمش هيتحسب تاني.' : r.again ? 'الملف ده مرفوع ومستني اعتمادك.' : ps ? 'راجع الجدول تحت قبل ما تعتمد.' : '';
      } catch (e) { x.state = 'bad'; x.msg = why(e); }
      draw();
    }
    busy = false; await load();
  }
  async function doing(fn, said) { if (busy) return; busy = true; try { await fn(); if (said) api.toast(said); } catch (e) { api.toast(why(e)); } finally { busy = false; await load(); } }

  // ---------- what is behind a number ----------
  let dlg = null, dt = 0;
  const gainBox = (k) => (!k || k.gain == null ? (k ? '<div class="fcard"><h3>مكسبنا</h3><p style="margin:0"><span class="ftag am">تكلفة ناقصة</span> أصنافه مالهاش تكلفة في التقرير، فالمكسب مش معروف.</p></div>' : '') : `<div class="fcard"><h3>مكسبنا منه</h3><p class="fsub">${Q.src === 'year' ? span(Q.year) : span(V.period)}، بتكلفة ${era(Q.cost.from, Q.cost.to)}، قبل العمالة والتشغيل</p>${table(['', ''], [row(['المبيعات بعد الخصم', N0(k.net)]), row(['التكلفة', N0(k.cost)]), row(['المكسب', `<b>${N0(k.gain)}</b>`]), row(['مكسب على التكلفة', rate(k.rate)]), ...(k.off > 0 ? [row(['أقصى خصم قبل ما نوصل للتكلفة', pct(k.off)])] : []), ...(k.cut ? [row(['خصومات أخدها', N0(-k.cut)])] : [])], '', false)}${k.none ? `<p class="fsub" style="margin:6px 0 0">وفيه أصناف بـ${N0(k.none)} من غير تكلفة، مش داخلة في الحساب.</p>` : ''}</div>`);
  const itemBox = (i) => (!i ? '' : i.unit == null ? '<div class="fcard"><p style="margin:0"><span class="ftag am">تكلفة ناقصة</span> الصنف ده مالوش تكلفة في التقرير، فمكسبه مش معروف.</p></div>' : `<div class="fcard"><h3>مكسب العبوة الواحدة</h3><p class="fsub">متوسط ${era(Q.cost.from, Q.cost.to)}، قبل الخصم وقبل العمالة والتشغيل</p>${table(['', ''], [row(['سعر البيع', N(i.price)]), row([`التكلفة${i.was ? `<small>كانت ${N(i.was)} في التقرير اللي قبله</small>` : ''}`, N(i.unit)]), row(['المكسب', N(i.price - i.unit)]), row(['مكسب على التكلفة', rate(i.rate)]), ...(i.off > 0 ? [row(['أقصى خصم قبل ما نوصل للتكلفة', pct(i.off)])] : []), row(['اتباع في الفترة', `${N0(i.sales)}<small>${N(i.qty)} عبوة</small>`])], '', false)}${i.off > 0 ? `<hr class="fhr"><h3>حاسبة السعر</h3><p><label>لو رفعنا السعر <input type="text" data-num autocomplete="off" inputmode="decimal" min="0" value="5" data-calc="${i.off}"> %</label></p><p data-calcout style="margin:0">${calc(5, i.off)}</p>` : ''}</div>`);
  const calc = (s, off) => (s > 0 ? `نقدر نخسر لحد ${pct(s / 100 / (off + s / 100))} من الكمية ونفضل على نفس المكسب.` : 'اكتب نسبة الزيادة.');
  const aiBox = () => {
    const w = V?.decisions?.words; if (!w) return '';
    return `<hr class="fhr"><h3>صياغة Claude <span class="ftag${w.on && w.ready ? '' : ' am'}">${w.on && w.ready ? 'شغّالة' : 'مقفولة'}</span></h3><p style="margin:0">بيكتب كل قرار بكلام أوضح ومعاه أول خطوة تعملها. القرارات والأرقام بيحسبها البرنامج، ولو Claude كتب رقم مش عندنا، كلامه مايظهرش.</p><p class="fsub" style="margin:6px 0 0">بيتبعتله نص قرارات الأسبوع بس، وكل اسم متبدّل بكود. الاستخدام مدفوع من حساب API، ومش داخل في اشتراك Claude.</p>${w.sent.length ? `<details><summary>${w.on ? 'اللي بيتبعت' : 'اللي هيتبعت لو شغّلتها'}</summary>${w.sent.map((x) => `<p>${esc(x.title)}<br><span class="fsub">${esc(x.text)}</span></p>`).join('')}</details>` : ''}${w.ready || w.on ? `<div class="fbtns"><button data-ai="${w.on ? '' : '1'}">${w.on ? 'اقفل الصياغة' : 'شغّل الصياغة'}</button></div>` : '<p style="margin:8px 0 0">علشان تشتغل، لازم مفتاح API على السيرفر.</p>'}`;
  };
  async function limitsBox() {
    if (!dlg) box(); const t = ++dt; dlg.innerHTML = '<header><div><h3>حدود القرارات</h3></div><button data-x>إغلاق</button></header><div class="in"><p role="status">بيحمّل…</p></div>'; if (!dlg.open) dlg.showModal();
    try {
      const l = (await call('/api/finance/profit')).limits; if (t !== dt) return;
      const F_ = [['collect', 'مندوب بيحصّل أقل من', '% من مبيعاته'], ['silent', 'رصيد عميل بيزيد من غير دفعات من', 'يوم'], ['spread', 'فرق سعر نفس الصنف أكتر من', '%'], ['cost', 'تكلفة صنف زادت أكتر من', '%'], ['weak', 'صنف كبير مكسبه على التكلفة أقل من', '%'], ['drop', 'المكسب على التكلفة نزل أكتر من', 'نقطة'], ['grow', 'مصروف زاد أسرع من المبيعات بـ', 'مرة'], ['prepaid', 'دفعة مقدمة من غير تسليم من', 'يوم'], ['commission', 'عمولة مندوب أكتر من الباقيين بـ', 'مرة']];
      dlg.innerHTML = `<header><div><h3>حدود القرارات</h3><p class="fsub" style="margin:0">القرار بيظهر لما الرقم يعدّي الحد</p></div><button data-x>إغلاق</button></header><div class="in"><form data-limitform>${F_.map(([k, a, b]) => `<p><label>${a} <input type="text" data-num autocomplete="off" inputmode="decimal" min="0" name="${k}" value="${l[k]}" required> ${b}</label></p>`).join('')}<button class="fbig">احفظ</button></form>${aiBox()}</div>`;
    } catch (e) { if (t === dt) dlg.innerHTML = `<header><h3>حدود القرارات</h3><button data-x>إغلاق</button></header><div class="in"><p>${esc(why(e))}</p></div>`; }
  }
  function box() {
    dlg = document.createElement('dialog'); dlg.className = 'fdlg fin'; document.body.append(dlg);
    dlg.addEventListener('click', async (e) => {
      if (e.target === dlg || e.target.closest('[data-x]')) return dlg.close();
      const b = e.target.closest('[data-kind],[data-inv],[data-go],[data-ai]'); if (!b || busy) return; const d = b.dataset, again = dlg.dataset.at && JSON.parse(dlg.dataset.at);
      if (d.go) return behind(d.go, d.id, d.title);
      if ('ai' in d) { dlg.close(); return doing(() => act('ai', { on: !!d.ai }), d.ai ? 'اتشغّلت.' : 'اتقفلت.'); }
      e.preventDefault(); await doing(() => (d.kind ? act('kind', { id: d.id, kind: d.kind }) : act('invoice', { key: d.inv, as: d.as || null })), 'اتحفظ.'); if (dlg.open && again) behind(...again);
    });
    dlg.addEventListener('input', (e) => { if (e.target.matches('[data-calc]')) $('[data-calcout]', dlg).innerHTML = calc(api.num(e.target.value), Number(e.target.dataset.calc)); });
    dlg.addEventListener('submit', async (e) => { if (!e.target.matches('[data-limitform]')) return; e.preventDefault(); const set = {}, empty = $$('input', e.target).find((i) => !/[0-9]/.test(i.value) || api.num(i.value) < 0); if (empty) { empty.focus(); return api.toast('اكتب رقم صفر أو أكبر في كل الخانات.'); } for (const i of $$('input', e.target)) set[i.name] = api.num(i.value); dlg.close(); await doing(() => act('limits', { set }), 'اتحفظ.'); });
  }
  async function behind(by, id, title) {
    if (by === 'tab') { tab = id; return draw(); }
    if (!dlg) box(); dlg.dataset.at = JSON.stringify([by, id, title]);
    const t = ++dt, p = V?.period || { from: '2000-01-01', to: '2000-01-01' }, money = ['customer', 'item', 'cost'].includes(by), mine_ = by === 'cost' ? 'item' : by; by = mine_;
    const all = by === 'all', k = by === 'customer' && V?.customers.find((x) => x.id === id), top = (sub) => `<header><div><h3>${esc(title)}</h3><p class="fsub" style="margin:0">${sub}</p></div><button data-x>إغلاق</button></header>`, sub = !V ? '' : by === 'customer' ? `${k?.rep ? esc(k.rep) + ' · ' : ''}كل اللي في التقارير لحد ${D(p.to)}` : span(p);
    dlg.innerHTML = top(sub) + '<div class="in"><p role="status">بيحمّل…</p></div>'; if (!dlg.open) dlg.showModal();
    try {
      const ids = by === 'adj' && id === '*' ? ['disc', 'pct'] : [id], got = await Promise.all(ids.map((i) => call(`/api/finance/lines?from=${p.from}&to=${p.to}&by=${by}&id=${encodeURIComponent(all ? '' : i)}${all ? '&only=' + id : ''}${by === 'customer' ? '&all=1' : ''}`)));
      if (money && !Q) { try { const x = await call(profUrl()); Q ||= x; } catch { /* the invoices are enough */ } }
      if (t !== dt) return;
      const r = got[0], gk = by === 'customer' && Q?.customers?.find((x) => x.id === id), gi = by === 'item' && Q?.items?.find((x) => x.id === id), kind = k?.kind || gk?.kind || 'normal'; for (const g of got.slice(1)) { r.total += g.total; for (const i of g.invoices) { const o = r.invoices.find((x) => x.no === i.no && x.type === i.type); if (!o) r.invoices.push(i); else { o.part += i.part; o.lines.forEach((l, n) => { l.hit ||= i.lines[n]?.hit; }); } } r.count = r.invoices.length; }
      const inv = r.invoices.map((i) => `<details class="fdoc"><summary><div><b>${i.type === 'Credit Memo' ? 'مرتجع' : 'فاتورة'} ${esc(i.no)}</b>${i.swap ? ' <span class="ftag">مقايضة</span>' : i.mixed && !i.says ? ' <span class="ftag am">غير محدد</span>' : ''}<small>${D(i.date)} · ${esc(i.customer)}${by === 'rep' ? '' : ' · ' + esc(i.rep)}</small></div><div>${N(i.part ?? i.total)}${i.part !== undefined && i.part !== i.total ? `<small>من ${N(i.total)}</small>` : ''}</div></summary>${table(['الصنف', 'الكمية', 'السعر', 'القيمة'], i.lines.map((l) => row([esc(l.item), l.qty == null ? '' : N(l.qty), l.pct != null ? `<bdi dir="ltr">${l.pct}%</bdi>` : l.price == null || l.qty == null ? '' : N(l.price), N(l.amount)]).replace('<tr', l.hit ? '<tr' : '<tr class="off"')), '', false)}${i.mixed && i.no ? `<div class="fbtns" style="padding:0 12px 12px"><button data-inv="${esc(i.k)}" data-as="${i.says === 'barter' ? '' : 'barter'}" aria-pressed="${i.says === 'barter'}">مقايضة</button><button data-inv="${esc(i.k)}" data-as="${i.says === 'sale' ? '' : 'sale'}" aria-pressed="${i.says === 'sale'}">بيع عادي</button></div>` : ''}</details>`).join('');
      const pay = r.payments.length ? table(['العميل', 'التاريخ', 'المبلغ'], r.payments.map((x) => row([`${esc(x.customer)}<small>${[x.no && 'إيصال ' + esc(x.no), by === 'rep' ? '' : esc(x.rep), esc(x.memo)].filter(Boolean).join(' · ')}</small>`, D(x.date), N(x.amount)])), `<tr class="ftot"><td>إجمالي الدفعات</td><td></td><td>${N(r.paid)}</td></tr>`, false) : '';
      const who = by === 'customer' ? `<div class="fbtns" style="margin:0 0 12px"><button data-kind="${kind === 'mixed' ? 'normal' : 'mixed'}" data-id="${id}" aria-pressed="${kind === 'mixed'}">عميل مقايضة</button>${kind === 'mixed' ? '<span class="fsub" style="margin:0;align-self:center">دفعاته ممكن تكون تسوية بضاعة مش كاش</span>' : ''}</div>` : '';
      const mine = k ? `<div class="fk" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))"><div><span>${k.bal < 0 ? 'ليه عندنا' : 'عليه'}</span><b>${k.bal == null ? '0' : N(Math.abs(k.bal))}</b><small>${k.day ? 'رصيد ' + D(k.day) : 'مش مكتوب في المديونية'}</small>${k.his ? `<small>وليه عندنا كمورد ${N(k.his)}</small>` : ''}</div><div style="grid-column:auto"><span>اشترى في الفترة</span><b>${N(k.sold)}</b></div><div><span>دفع في الفترة</span><b>${N(k.paid)}</b></div></div>${k.accounts.length > 1 ? `<div class="fcard"><h3>الحسابات المتجمعة</h3>${table(['الحساب', 'الرصيد'], k.accounts.map((a) => row([esc(a.name) + (a.sub ? '' : '<small>الحساب الأساسي</small>'), N(a.amount)])), '', false)}</div>` : ''}` : '';
      dlg.innerHTML = top(sub) + `<div class="in">${who}${mine}${gk ? gainBox(gk) : ''}${gi ? itemBox(gi) : ''}${r.count ? `<h3 style="margin:10px 0 6px">${invoices(r.count)} · ${N(r.total)}</h3>${inv}${r.count > r.invoices.length ? '<p class="fsub">دي أول 300 فاتورة.</p>' : ''}` : ''}${pay ? `<h3 style="margin:14px 0 6px">${pays(r.payments.length)}</h3>${pay}` : ''}${!r.count && !pay ? `<p>مفيش فواتير${by === 'item' ? '' : ' ولا دفعات'} ليه في التقارير الأسبوعية المرفوعة.</p>` : ''}</div>`;
    } catch (e) { if (t === dt) dlg.innerHTML = top(sub) + `<div class="in"><p>${esc(why(e))}</p></div>`; }
  }

  // ---------- events ----------
  document.addEventListener('click', async (e) => {
    if (!root || !root.contains(e.target)) return;
    const b = e.target.closest('[data-re],[data-mix],[data-act],[data-limits],[data-vendor],[data-set],[data-accts],[data-t],[data-go],[data-more],[data-approve],[data-cancel],[data-drop],[data-choice],[data-name],[data-psave],[data-padd],[data-pdel],[data-psign]'); if (!b || b.disabled) return; const d = b.dataset;
    if ('re' in d) load();
    else if (d.mix) await doing(() => act('kind', { id: d.mix, kind: b.getAttribute('aria-pressed') === 'true' ? 'normal' : 'mixed' }), 'اتحفظ.');
    else if (d.act) await doing(() => act('act', { from: V.period.from, to: V.period.to, id: d.id, status: b.getAttribute('aria-pressed') === 'true' ? null : d.act }), 'اتسجل.');
    else if ('limits' in d) limitsBox();
    else if ('vendor' in d) await doing(() => act('vendor', { name: d.vendor, to: d.to }), 'اتحفظ.');
    else if (d.set) { list[d.set] = d.set === 'tele' ? !!d.v : d.v; if (d.set === 'src') { Q = null; } draw(); }
    else if ('accts' in d) { const map = {}; for (const x of $$('[data-acct]', root)) map[x.dataset.acct] = x.value; await doing(() => act('accounts', { map }), 'اتحفظ.'); }
    else if (d.t) { if (!['up', 'grow', 'prof'].includes(d.t) && !V) return api.toast('ارفع تقارير الأسبوع الأول.'); if (!S.reports && d.t !== 'up') return api.toast('ارفع التقارير الأول.'); tab = d.t; draw(); }
    else if (d.go) behind(d.go, d.id, d.title);
    else if (d.more) { list[d.more] = !list[d.more]; draw(); }
    else if ('approve' in d) { const ids = R.map((r) => r.id); await doing(async () => { b.disabled = true; await act('approve', { ids }); sending = []; at = null; tab = R.some((r) => r.reports.some((x) => ['sales', 'pay', 'bal'].includes(x.kind))) ? 'week' : 'up'; }, 'اتعمدت. الأرقام ظهرت في الشاشات.'); }
    else if (d.cancel) { if (await api.ask(`إلغاء رفع «${d.n}»؟`, 'أرقامه هتتشال من الشاشات وترجع زي ما كانت قبله. الملف نفسه بيفضل محفوظ، وتقدر ترفعه تاني.')) await doing(() => act('cancel', { id: d.cancel }), 'اتلغى، والأرقام رجعت زي ما كانت قبله.'); }
    else if (d.drop) await doing(async () => { await act('drop', { id: d.drop }); ED.delete(d.drop); sending = []; }, 'اتمسح.');
    else if (d.psave) await doing(() => savePhoto(d.psave), 'الجدول اتحفظ.');
    else if ('padd' in d || d.pdel || d.psign) {
      const id = b.closest('[data-ph]').dataset.ph, e = ED.get(id); e.dirty = true;
      if ('padd' in d) e.rows.push({ name: '', v: '', sure: true }); else if (d.pdel) e.rows.splice(+d.pdel, 1); else { const x = e.rows[+d.psign], p = pias(x.v); if (p) x.v = shown(-p); }
      draw(); if ('padd' in d) $(`[data-ph="${id}"] [data-pe=name][data-i="${e.rows.length - 1}"]`, root)?.focus();
    }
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
  document.addEventListener('input', (ev) => { // the table of a photo
    const t = ev.target, k = t.dataset?.pe, box = k && root?.contains(t) && t.closest('[data-ph]'), e = box && ED.get(box.dataset.ph); if (!e) return; e.dirty = true;
    if (k === 'v' || k === 'total') { const v = lat(t.value), at = t.selectionStart; if (v !== t.value) { t.value = v; try { t.setSelectionRange(at, at); } catch { /* fine */ } } t.classList.toggle('bad', Number.isNaN(pias(v))); }
    if (k === 'name' || k === 'v') { const x = e.rows[+t.dataset.i]; x[k] = t.value; } else if (k === 'noTotal') { e.noTotal = t.checked; const i = $('[data-pe=total]', box); i.disabled = t.checked; if (t.checked) i.value = e.total = ''; } else e[k] = t.value;
    $('[data-adds]', box).innerHTML = adds(e); const a = $('[data-approve]', root); if (a) { a.disabled = true; $('[data-apmsg]', root).textContent = 'كمّل مراجعة جدول الصورة واحفظه الأول.'; }
  });
  document.addEventListener('focusout', (ev) => { const t = ev.target, k = t.dataset?.pe; if ((k !== 'v' && k !== 'total') || !root?.contains(t)) return; const p = pias(t.value), e = ED.get(t.closest('[data-ph]').dataset.ph); if (Number.isNaN(p) || !e) return; t.value = shown(p); if (k === 'v') e.rows[+t.dataset.i].v = t.value; else e.total = t.value; });
  document.addEventListener('input', (e) => { if (root?.contains(e.target) && ['q', 'cq', 'iq', 'bq'].includes(e.target.dataset.keep)) { list[e.target.dataset.keep] = e.target.value; draw(); } });
  let tip = null; const over = (e) => { const t = root?.contains(e.target) && e.target.closest?.('[data-tip]'); if (!t) { if (tip) tip.hidden = true; return; } if (!tip) { tip = document.createElement('div'); tip.className = 'ftip fin'; document.body.append(tip); } tip.textContent = t.dataset.tip; tip.hidden = false; const r = t.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px'; tip.style.top = Math.max(8, r.top + 6) + 'px'; };
  for (const k of ['pointermove', 'pointerdown', 'focusin']) document.addEventListener(k, over); addEventListener('scroll', () => { if (tip) tip.hidden = true; }, { passive: true }); addEventListener('resize', () => { if (tab === 'grow' && root?.isConnected) chart(); });
  for (const t of ['dragover', 'dragleave', 'drop']) document.addEventListener(t, (e) => { const z = root?.contains(e.target) && e.target.closest?.('.fdrop'); if (!z) return; e.preventDefault(); z.classList.toggle('on', t === 'dragover'); if (t === 'drop') send([...e.dataTransfer.files]); });
  window.Fin = { show };
})();
