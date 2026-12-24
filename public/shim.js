// Replaces Claude's page services (database, downloads, pictures, photo reading)
// with calls to this server, so the same app page runs on its own site.
(function () {
  const ME = window.__ME || { role: 'viewer' };
  const H = { 'Content-Type': 'application/json', 'X-App': '1' };

  // Account roles: each user sees only the companies he works in.
  document.documentElement.classList.add('role-' + ME.role);
  if (ME.role !== 'admin') document.documentElement.classList.add('nocost');
  const ORGS = Array.isArray(ME.orgs) && ME.orgs.length ? ME.orgs : ['orki', 'gw'];
  try { if (!ORGS.includes(localStorage.getItem('org') || 'orki')) localStorage.setItem('org', ORGS[0]); } catch (e) {}

  function apiError(status, body) {
    if (status === 401) { location.href = '/login'; }
    const e = new Error((body && body.message) || 'request failed');
    // The app shows «مش مسموح بالحفظ من الحساب ده» for invalid_argument.
    e.code = status === 403 ? 'invalid_argument' : (body && body.code) || 'unavailable';
    e.status = status; e.body = body || {};
    if (body && body.message && status !== 401) e.msg = body.message;
    if (status === 403 && body && body.message) setTimeout(() => showNote(body.message), 0);
    return e;
  }
  async function post(url, data, opts) {
    const r = await fetch(url, Object.assign({ method: 'POST', headers: H, body: JSON.stringify(data), credentials: 'same-origin' }, opts || {}));
    const body = await r.json().catch(() => null);
    if (!r.ok) throw apiError(r.status, body);
    return body;
  }
  function showNote(msg) {
    const t = document.getElementById('toast');
    if (t) { t.textContent = msg; t.classList.add('on'); clearTimeout(showNote.t); showNote.t = setTimeout(() => t.classList.remove('on'), 4000); }
  }

  // ---------- database (same shape the app already uses) ----------
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const snapDoc = (id, data) => ({ id, exists: data != null, data: () => clone(data) });
  const genId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const subs = new Map(); // collection -> Set of refresh functions

  function docRef(col, id) {
    return {
      id, path: col + '/' + id,
      get: async () => { const r = await post('/api/db/get', { collection: col, id }); return snapDoc(id, r.exists ? r.data : null); },
      set: (data) => post('/api/db/write', { op: 'set', collection: col, id, data }).then(() => {}),
      update: (data) => post('/api/db/write', { op: 'update', collection: col, id, data }).then(() => {}),
      delete: () => post('/api/db/write', { op: 'delete', collection: col, id }).then(() => {}),
    };
  }
  function query(col, where, order, lim, more) {
    const run = async () => {
      const r = await post('/api/db/query', Object.assign({ collection: col, where, orderBy: order, limit: lim }, more));
      const docs = r.docs.map((d) => snapDoc(d.id, d.data));
      return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false }, forEach: (f) => docs.forEach(f) };
    };
    return {
      where: (f, op, v) => query(col, where.concat([[f, op, v]]), order, lim, more),
      orderBy: (f, dir) => query(col, where, [f, dir || 'asc'], lim, more),
      limit: (n) => query(col, where, order, n, more),
      org: (o) => query(col, where, order, lim, Object.assign({}, more, { org: o })),
      recent: (n) => query(col, where, order, lim, Object.assign({}, more, { recent: n })),
      get: run,
      doc: (id) => docRef(col, id || genId()),
      add: async (data) => { const r = await post('/api/db/write', { op: 'add', collection: col, data }); return docRef(col, r.id); },
      onSnapshot: (next, error) => watch([col], run, next, error),
    };
  }
  // Runs a read now, and again whenever one of these collections changes. Returns the function that stops it.
  function watch(cols, run, next, error) {
    let alive = true, busy = false, again = false, timer = null;
    const refresh = async () => {
      if (!alive) return;
      if (busy) { again = true; return; }
      busy = true;
      try { const s = await run(); if (alive) next(s); }
      catch (e) { if (alive && error) error(e); else if (alive) { clearTimeout(timer); timer = setTimeout(refresh, 5000); } }
      finally { busy = false; if (again && alive) { again = false; refresh(); } }
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 120); };
    for (const c of cols) { if (!subs.has(c)) subs.set(c, new Set()); subs.get(c).add(soon); }
    refresh();
    return () => { alive = false; clearTimeout(timer); for (const c of cols) subs.get(c).delete(soon); };
  }
  // Golden Wave's figures over all its invoices and payments: worked out on the server (lib/gw.js).
  const gw = {
    read: (what, data) => post('/api/gw', Object.assign({ what }, data)),
    watch: (what, data, cols, next) => watch(cols, () => gw.read(what, data()), next),
  };
  const db = { collection: (c) => query(c, [], null, 0), doc: (p) => { const [c, id] = String(p).split('/'); return docRef(c, id); } };

  // Live updates from other phones and computers.
  let es = null, wasDown = false;
  function listen() {
    es = new EventSource('/api/events');
    es.onmessage = (ev) => { try { const { c } = JSON.parse(ev.data); (subs.get(c) || []).forEach((f) => f()); } catch (e) {} };
    es.onopen = () => { if (wasDown) { wasDown = false; subs.forEach((set) => set.forEach((f) => f())); } };
    es.onerror = () => { wasDown = true; };
  }
  listen();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) subs.forEach((set) => set.forEach((f) => f())); });

  // ---------- actions (an invoice, a payment, a stocktake...) ----------
  // Every press of «حفظ» gets its own number. If the reply is lost, the same number is sent again, and the
  // server answers with what it already saved instead of saving twice.
  const OFFLINE = 'النت قطع قبل ما الرد يوصل. دوس تاني لما النت يرجع، ومش هتتسجل مرتين.';
  const pending = new Map(); // which form -> {id, json} of a save whose reply never came
  const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
  async function sure(url, data) {
    for (let k = 0; ; k++) {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 30000);
      try { return await post(url, data, { signal: stop.signal }); }
      catch (e) {
        if (e.status && e.status < 500) throw e; // the server answered: refused, and nothing was saved
        if (k < 2) { await nap(k ? 2500 : 800); continue; }
        if (!e.status) { e.code = 'unavailable'; e.msg = OFFLINE; }
        e.unknown = true; throw e;
      } finally { clearTimeout(t); }
    }
  }
  const ops = {
    // key: the form. The same key with other data, after a lost reply, first asks what happened to the earlier save.
    run: async (key, op, data) => {
      const json = JSON.stringify([op, data]);
      let p = pending.get(key);
      if (p && p.json !== json) {
        const was = await sure('/api/op/settle', { opId: p.id });
        pending.delete(key); p = null;
        if (was.done) { const e = new Error('saved before'); e.code = 'saved_before'; e.msg = 'الحفظ اللي فات كان وصل واتسجل فعلاً قبل ما النت يقطع، بالبيانات القديمة. راجع السجل الأول، ولو لسه عاوز تسجّل الجديد دوس حفظ تاني.'; e.result = was.result; throw e; }
      }
      if (!p) { p = { id: genId() + genId(), json }; pending.set(key, p); }
      try { const r = await sure('/api/op', { op, opId: p.id, data }); pending.delete(key); return r; }
      catch (e) { if (!e.unknown) pending.delete(key); throw e; }
    },
    read: (op, data) => post('/api/op', { op, data }),
    // Was there a save from this form whose reply never came? Asks the server, and closes it if it never arrived.
    settle: async (key) => {
      const p = pending.get(key); if (!p) return null;
      const r = await sure('/api/op/settle', { opId: p.id });
      pending.delete(key); return r;
    },
  };

  // ---------- downloads ----------
  const MIME = { html: 'text/html;charset=utf-8', csv: 'text/csv;charset=utf-8', json: 'application/json', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain;charset=utf-8' };
  const downloads = {
    save: async ({ filename, data }) => {
      const ext = String(filename).split('.').pop().toLowerCase();
      const blob = data instanceof Blob ? data : new Blob([data], { type: MIME[ext] || 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      return { status: 'saved' };
    },
  };

  // ---------- pictures ----------
  const assets = {
    upload: async (blob) => {
      const r = await fetch('/api/assets', { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg', 'X-App': '1' }, body: blob, credentials: 'same-origin' });
      const body = await r.json().catch(() => null);
      if (!r.ok) throw apiError(r.status, body);
      return { id: body.id };
    },
  };

  // ---------- reading handwritten stocktake photos ----------
  async function toJpeg(file) {
    // Phone photos are large: shrink to 2000px on the long side before sending.
    const bm = await createImageBitmap(file);
    const s = Math.min(1, 2000 / Math.max(bm.width, bm.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bm.width * s); c.height = Math.round(bm.height * s);
    c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.85);
    return { media_type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
  }
  const sample = {
    limits: async () => { const r = await fetch('/api/sample/limits', { credentials: 'same-origin' }); return r.ok ? r.json() : { images: null }; },
    json: async (prompt, opts) => {
      const images = await Promise.all((opts && opts.images || []).map(toJpeg));
      const r = await post('/api/sample', { prompt, images }, { signal: opts && opts.signal });
      return r.result;
    },
  };

  const services = { db, ops, gw, downloads, assets, sample };
  window.claude = { use: async (name) => services[name] || null };

  // ---------- preview: the general manager sees the app as someone else ----------
  async function stopPreview() {
    await post('/api/preview/stop', {}).catch(() => {});
    try { const o = sessionStorage.getItem('orgBeforePreview'); if (o) localStorage.setItem('org', o); sessionStorage.removeItem('orgBeforePreview'); } catch (e) {}
    location.reload();
  }
  async function openPreviewPicker() {
    let users = [];
    try { const r = await fetch('/api/users', { credentials: 'same-origin' }); if (r.ok) users = (await r.json()).users.filter((u) => u.active && u.role !== 'admin'); } catch (e) {}
    const names = { wh_manager: 'مدير مخازن', keeper: 'أمين مخزن', viewer: 'متابع' };
    const dlg = document.createElement('dialog'); dlg.className = 'pvdlg';
    dlg.innerHTML = '<h3>شوف البرنامج زي...</h3><p>هيتفتح البرنامج عندك بالظبط زي ما الشخص ده شايفه. ومفيش أي حاجة بتتحفظ وانت في المعاينة.</p>' +
      (users.length ? '<b>مستخدم معيّن</b><div class="pvl">' + users.map((u) => '<button type="button" data-u="' + u.id + '"><span></span><small>' + (names[u.role] || u.role) + '</small></button>').join('') + '</div>' : '') +
      '<b>دور عام</b><div class="pvl">' + Object.entries(names).map(([k, v]) => '<button type="button" data-r="' + k + '"><span>' + v + '</span><small>' + (k === 'keeper' ? 'كل مخازن أوركيم' : 'أوركيم') + '</small></button>').join('') + '</div>' +
      '<p class="pverr"></p><div class="pvx"><button type="button" data-x>إلغاء</button></div>';
    dlg.querySelectorAll('[data-u] span').forEach((sp, i) => { sp.textContent = users[i].name || users[i].username; });
    document.body.appendChild(dlg); dlg.showModal();
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-x')) return dlg.close();
      try {
        try { sessionStorage.setItem('orgBeforePreview', localStorage.getItem('org') || 'orki'); } catch (er) {}
        await post('/api/preview', b.dataset.u ? { userId: b.dataset.u } : { role: b.dataset.r });
        location.reload();
      } catch (er) { dlg.querySelector('.pverr').textContent = er.message; }
    });
  }
  function previewBanner() {
    if (!ME.previewing || document.getElementById('pvbar')) return;
    const bar = document.createElement('div'); bar.id = 'pvbar'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>وضع المعاينة: انت شايف البرنامج زي <b></b> (<i></i>). مفيش أي حاجة بتتحفظ.</span><button type="button">رجوع لحسابي</button>';
    bar.querySelector('b').textContent = ME.previewing.name || '';
    bar.querySelector('i').textContent = ME.roleName || '';
    bar.querySelector('button').addEventListener('click', stopPreview);
    document.body.prepend(bar);
    const fit = () => document.documentElement.style.setProperty('--pvH', bar.offsetHeight + 'px');
    fit(); if (window.ResizeObserver) new ResizeObserver(fit).observe(bar);
  }

  // ---------- account menu (name, password, users page, sign out) ----------
  function accountMenu() {
    const bar = document.querySelector('.nbin');
    if (!bar || document.getElementById('acct')) return;
    const d = document.createElement('details');
    d.id = 'acct'; d.className = 'acct';
    d.innerHTML = '<summary aria-label="الحساب"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg></summary>' +
      '<div class="acctm"><b></b><small></small>' + (ME.realRole === 'admin' ? '<a href="/admin">المستخدمين والنسخ الاحتياطي</a>' : '') +
      (ME.realRole === 'admin' && !ME.previewing ? '<button type="button" id="acctPreview">شوف البرنامج زي...</button>' : '') +
      (ME.previewing ? '<button type="button" id="acctPreviewStop">رجوع لحسابي</button>' : '') +
      '<a href="/admin#password">تغيير كلمة السر</a><button type="button" id="acctOut">تسجيل خروج</button></div>';
    d.querySelector('b').textContent = ME.name || ME.username;
    d.querySelector('small').textContent = ME.username + ' · ' + (ME.roleName || '');
    bar.appendChild(d);
    d.querySelector('#acctOut').addEventListener('click', async () => { await post('/api/logout', {}).catch(() => {}); location.href = '/login'; });
    const pv = d.querySelector('#acctPreview'); if (pv) pv.addEventListener('click', () => { d.open = false; openPreviewPicker(); });
    const ps = d.querySelector('#acctPreviewStop'); if (ps) ps.addEventListener('click', stopPreview);
    document.addEventListener('click', (e) => { if (!d.contains(e.target)) d.open = false; });
  }
  const css = document.createElement('style');
  css.textContent = `
    .acct{position:relative;margin-inline-start:4px}.acct summary{list-style:none;cursor:pointer;display:grid;place-items:center;width:38px;height:38px;border-radius:8px;background:#ffffff1f;color:#fff}
    .acct summary::-webkit-details-marker{display:none}
    .acctm{position:absolute;inset-inline-end:0;top:44px;z-index:50;min-width:220px;background:var(--card,#fff);color:var(--txt,#222);border-radius:12px;box-shadow:0 12px 32px #0003;padding:12px;display:grid;gap:6px}
    #pvbar{position:sticky;top:0;z-index:60;display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;min-height:44px;padding:6px 14px;background:#b7791f;color:#fff;font-size:14px;line-height:1.4;text-align:center}
    #pvbar i{font-style:normal;opacity:.9}#pvbar button{background:#fff;color:#7a4f0e;border:0;border-radius:999px;padding:6px 14px;font:inherit;font-weight:700;cursor:pointer}
    html:has(#pvbar) .nb{top:var(--pvH,44px)}
    .pvdlg{border:0;border-radius:16px;padding:18px;width:min(440px,94vw);background:var(--card,#fff);color:var(--txt,#222);box-shadow:0 16px 48px #0004}
    .pvdlg::backdrop{background:#0006}.pvdlg h3{margin:0 0 6px;color:var(--ink,#111)}.pvdlg p{margin:0 0 12px;color:var(--mut,#666);font-size:14px}.pvdlg b{display:block;margin:10px 0 6px;font-size:13px}
    .pvl{display:grid;gap:6px}.pvl button{display:flex;justify-content:space-between;align-items:center;gap:8px;text-align:start;padding:10px 12px;border-radius:10px;border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);color:var(--ink,#111);font:inherit;cursor:pointer}
    .pvl button:hover{background:var(--soft,#f3f4f6)}.pvl small{color:var(--mut,#666)}.pverr{color:#d44c59!important}.pvx{display:flex;justify-content:end}
    .pvx button{padding:8px 16px;border-radius:10px;border:0;background:var(--soft,#f3f4f6);font:inherit;cursor:pointer}
    .pvbtn{display:inline-flex;align-items:center;gap:6px;width:auto!important;padding:0 10px!important}
    .pvbtn span{font-size:13.5px;font-weight:600}
    @media(max-width:600px){.pvbtn span{display:none}.pvbtn{padding:0!important;width:36px!important;min-width:36px!important;justify-content:center}
      .nbin>*{flex-shrink:0}.nbin:has(#pvBtn) .brand span{display:none}
      .nbin .rf{margin-inline-end:4px;min-width:36px;padding:0}.nbin .orgs button{padding:4px 8px}}
    .acctm b{color:var(--ink,#111)}.acctm small{color:var(--mut,#666);margin-bottom:4px}
    .acctm a,.acctm button{display:block;text-align:start;padding:9px 10px;border-radius:8px;color:var(--ink,#111);text-decoration:none;background:var(--soft,#f3f4f6);border:0;font:inherit;cursor:pointer}
    .role-keeper #ceApply,.role-keeper [data-apply],.role-keeper #addItem,.role-keeper [data-qa=newItem],.role-keeper #cardFix,.role-keeper #toCosts,
    .role-keeper [data-qa=costs],.role-keeper #nav a[href="#costs"],.role-keeper #nav a[href="#setup"],.role-keeper #moreGrid a[href="#costs"],.role-keeper #moreGrid a[href="#setup"]{display:none!important}
    .role-viewer #ceApply,.role-viewer [data-apply],.role-viewer #cardFix,.role-viewer #cardEd,.role-viewer #cardMv,.role-viewer #addItem,.role-viewer #toCosts,
    .role-viewer #qa,.role-viewer #scanBtn,.role-viewer #newCount,.role-viewer #ceSave,.role-viewer #ceDel{display:none!important}`;
  css.textContent += '.nocost #toCosts,.nocost [data-qa=costs],.nocost #nav a[href="#costs"],.nocost #moreGrid a[href="#costs"],.nocost label.fl:has(input[name=cost]),.nocost #costKg{display:none!important}';
  css.textContent += ['orki', 'gw'].filter((o) => !ORGS.includes(o)).map((o) => '.orgs [data-org=' + o + ']{display:none!important}').join('');
  document.head.appendChild(css);
  // A preview button in the top bar, for the general manager.
  function previewButton() {
    if (ME.realRole !== 'admin' || ME.previewing || document.getElementById('pvBtn')) return;
    const ref = document.getElementById('refresh'); if (!ref) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'pvBtn'; b.className = 'rf pvbtn'; b.title = 'شوف البرنامج زي موظف'; b.setAttribute('aria-label', 'شوف البرنامج زي موظف');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><span>معاينة</span>';
    b.addEventListener('click', openPreviewPicker);
    ref.after(b);
  }
  // Direct link for warehouse staff: https://.../#upload opens the stocktake upload right away.
  function uploadLink() {
    if (location.hash !== '#upload') return;
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      // The app copies its warehouse list into the stocktake screen's selector (#cWh).
      const sel = document.getElementById('cWh');
      const opts = sel ? [...sel.options].filter((o) => o.value) : [];
      if ((typeof openScan === 'function' && opts.length) || tries > 40) {
        clearInterval(t);
        if (typeof openScan !== 'function') return;
        const mine = opts.length === 1 ? opts[0].value : undefined;
        location.hash = 'count';
        setTimeout(() => openScan(mine), 150);
      }
    }, 250);
  }
  const boot = () => { accountMenu(); previewBanner(); previewButton(); uploadLink(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
