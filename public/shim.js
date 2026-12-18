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
    e.status = status;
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
  function query(col, where, order, lim) {
    const run = async () => {
      const r = await post('/api/db/query', { collection: col, where, orderBy: order, limit: lim });
      const docs = r.docs.map((d) => snapDoc(d.id, d.data));
      return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false }, forEach: (f) => docs.forEach(f) };
    };
    return {
      where: (f, op, v) => query(col, where.concat([[f, op, v]]), order, lim),
      orderBy: (f, dir) => query(col, where, [f, dir || 'asc'], lim),
      limit: (n) => query(col, where, order, n),
      get: run,
      doc: (id) => docRef(col, id || genId()),
      add: async (data) => { const r = await post('/api/db/write', { op: 'add', collection: col, data }); return docRef(col, r.id); },
      onSnapshot(next, error) {
        let alive = true, busy = false, again = false, timer = null;
        const refresh = async () => {
          if (!alive) return;
          if (busy) { again = true; return; }
          busy = true;
          try { const s = await run(); if (alive) next(s); }
          catch (e) { if (alive && error) error(e); }
          finally { busy = false; if (again && alive) { again = false; refresh(); } }
        };
        const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 120); };
        if (!subs.has(col)) subs.set(col, new Set());
        subs.get(col).add(soon);
        refresh();
        return () => { alive = false; clearTimeout(timer); subs.get(col).delete(soon); };
      },
    };
  }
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

  const services = { db, downloads, assets, sample };
  window.claude = { use: async (name) => services[name] || null };

  // ---------- account menu (name, password, users page, sign out) ----------
  function accountMenu() {
    const bar = document.querySelector('.nbin');
    if (!bar || document.getElementById('acct')) return;
    const d = document.createElement('details');
    d.id = 'acct'; d.className = 'acct';
    d.innerHTML = '<summary aria-label="الحساب"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg></summary>' +
      '<div class="acctm"><b></b><small></small>' + (ME.role === 'admin' ? '<a href="/admin">المستخدمين والنسخ الاحتياطي</a>' : '') +
      '<a href="/admin#password">تغيير كلمة السر</a><button type="button" id="acctOut">تسجيل خروج</button></div>';
    d.querySelector('b').textContent = ME.name || ME.username;
    d.querySelector('small').textContent = ME.username + ' · ' + (ME.roleName || '');
    bar.appendChild(d);
    d.querySelector('#acctOut').addEventListener('click', async () => { await post('/api/logout', {}).catch(() => {}); location.href = '/login'; });
    document.addEventListener('click', (e) => { if (!d.contains(e.target)) d.open = false; });
  }
  const css = document.createElement('style');
  css.textContent = `
    .acct{position:relative;margin-inline-start:4px}.acct summary{list-style:none;cursor:pointer;display:grid;place-items:center;width:38px;height:38px;border-radius:8px;background:#ffffff1f;color:#fff}
    .acct summary::-webkit-details-marker{display:none}
    .acctm{position:absolute;inset-inline-end:0;top:44px;z-index:50;min-width:220px;background:var(--card,#fff);color:var(--txt,#222);border-radius:12px;box-shadow:0 12px 32px #0003;padding:12px;display:grid;gap:6px}
    .acctm b{color:var(--ink,#111)}.acctm small{color:var(--mut,#666);margin-bottom:4px}
    .acctm a,.acctm button{display:block;text-align:start;padding:9px 10px;border-radius:8px;color:var(--ink,#111);text-decoration:none;background:var(--soft,#f3f4f6);border:0;font:inherit;cursor:pointer}
    .role-keeper #ceApply,.role-keeper [data-apply],.role-keeper #addItem,.role-keeper [data-qa=newItem],.role-keeper #cardFix,.role-keeper #toCosts,
    .role-keeper [data-qa=costs],.role-keeper #nav a[href="#costs"],.role-keeper #nav a[href="#setup"],.role-keeper #moreGrid a[href="#costs"],.role-keeper #moreGrid a[href="#setup"]{display:none!important}
    .role-viewer #ceApply,.role-viewer [data-apply],.role-viewer #cardFix,.role-viewer #cardEd,.role-viewer #cardMv,.role-viewer #addItem,.role-viewer #toCosts,
    .role-viewer #qa,.role-viewer #scanBtn,.role-viewer #newCount,.role-viewer #ceSave,.role-viewer #ceDel{display:none!important}`;
  css.textContent += '.nocost #toCosts,.nocost [data-qa=costs],.nocost #nav a[href="#costs"],.nocost #moreGrid a[href="#costs"],.nocost label.fl:has(input[name=cost]),.nocost #costKg{display:none!important}';
  css.textContent += ['orki', 'gw'].filter((o) => !ORGS.includes(o)).map((o) => '.orgs [data-org=' + o + ']{display:none!important}').join('');
  document.head.appendChild(css);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', accountMenu); else accountMenu();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
