// Replaces Claude's page services (database, downloads, pictures, photo reading)
// with calls to this server, so the same app page runs on its own site.
(function () {
  const ME = window.__ME || { role: 'viewer' };
  const MINE = ME.key ? { 'X-Account': ME.key } : {}; // whose page this is: the server refuses it when the browser's account isn't this one any more
  const H = { 'Content-Type': 'application/json', 'X-App': '1', ...MINE };

  // Account roles: each user sees only the companies he works in.
  document.documentElement.classList.add('role-' + ME.role);
  if (ME.role !== 'admin') document.documentElement.classList.add('nocost');
  const ORGS = Array.isArray(ME.orgs) ? (ME.orgs.length ? ME.orgs : ['orki']) : ['orki', 'gw'];
  try { if (!ORGS.includes(localStorage.getItem('org') || 'orki')) localStorage.setItem('org', ORGS[0]); } catch (e) {}

  const OUT = 'اتسجل خروجك من البرنامج. اللي كتبته لسه قدامك: افتح البرنامج في صفحة تانية وسجّل دخول، وارجع احفظ من هنا.';
  let signedOut = false;
  const READ = { limit: 25000 };
  function apiError(status, body) {
    // Signed out. Once: with an unsaved invoice the browser asks before leaving, and he may stay and sign in from another page.
    if (status === 401 && !signedOut) {
      signedOut = true;
      if (unsure()) outBar(); else { location.href = '/login'; setTimeout(() => showNote(OUT), 400); }
    }
    const e = new Error((body && body.message) || 'request failed');
    // The app shows «مش مسموح بالحفظ من الحساب ده» for invalid_argument.
    e.code = status === 403 ? 'invalid_argument' : (body && body.code) || 'unavailable';
    e.status = status; e.body = body || {};
    if (status === 401) e.msg = OUT; else if (body && body.message) e.msg = body.message;
    if (e.code === 'account_changed') sameAccount();
    return e;
  }
  // limit: given up when nothing at all has arrived on this page for so long. On a phone that wakes up an old connection can be dead
  // without a word; on a slow line a list may wait long behind the others, and that isn't given up.
  let lastByte = 0;
  window.lastByte = () => lastByte;
  async function post(url, data, { limit, ...opts } = {}) {
    let t = null, r, body = null, cut = false, own = 0;
    if (limit) {
      const stop = new AbortController(), t0 = Date.now(); opts.signal = stop.signal;
      // its own connection may be dead while others go on: twice as long once it has begun, much longer while it may still be waiting its turn
      t = setInterval(() => { const now = Date.now(); if (now - Math.max(t0, lastByte) > limit || now - (own || t0) > limit * (own ? 2 : 8)) stop.abort(); }, 1000);
    }
    try {
      r = await fetch(url, Object.assign({ method: 'POST', headers: H, body: JSON.stringify(data), credentials: 'same-origin' }, opts));
      own = lastByte = Date.now();
      try {
        if (limit && r.body && r.body.getReader) {
          const rd = r.body.getReader(), dec = new TextDecoder(); let x = '';
          for (;;) { const { done, value } = await rd.read(); if (done) break; own = lastByte = Date.now(); x += dec.decode(value, { stream: true }); }
          body = JSON.parse(x + dec.decode());
        } else { body = await r.json(); lastByte = Date.now(); }
      } catch (e) { cut = true; }
    } finally { clearInterval(t); }
    if (!r.ok) throw apiError(r.status, body);
    if (cut) throw new Error('cut reply'); // the line went down half way through the answer: the same as no answer
    signedOut = false;
    return body;
  }
  function showNote(msg) {
    if (window.appToast) return window.appToast(msg); // the page's own message, above any open window; it isn't there yet while the page loads
    const t = document.getElementById('toast');
    if (t) { if (t.showPopover) try { t.showPopover(); } catch (e) {} t.textContent = msg; t.classList.add('on'); clearTimeout(showNote.t); showNote.t = setTimeout(() => t.classList.remove('on'), 4000); }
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
    const run = async (opts) => {
      const r = await post('/api/db/query', Object.assign({ collection: col, where, orderBy: order, limit: lim }, more), opts);
      const docs = r.docs.map((d) => snapDoc(d.id, d.data));
      return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false }, forEach: (f) => docs.forEach(f) };
    };
    return {
      where: (f, op, v) => query(col, where.concat([[f, op, v]]), order, lim, more),
      orderBy: (f, dir) => query(col, where, [f, dir || 'asc'], lim, more),
      limit: (n) => query(col, where, order, n, more),
      org: (o) => query(col, where, order, lim, Object.assign({}, more, { org: o })),
      recent: (n) => query(col, where, order, lim, Object.assign({}, more, { recent: n })),
      get: () => run(),
      doc: (id) => docRef(col, id || genId()),
      add: async (data) => { const r = await post('/api/db/write', { op: 'add', collection: col, data }); return docRef(col, r.id); },
      onSnapshot: (next, error) => watch([col], run, next, error),
    };
  }
  // Runs a read now, and again whenever one of these collections changes. Returns the function that stops it.
  function watch(cols, run, next, error) {
    let alive = true, busy = false, again = false, timer = null;
    const refresh = async () => {
      if (!alive || other) return;
      if (busy) { again = true; return; }
      busy = true;
      try { const s = await run(READ); if (alive) next(s); }
      catch (e) {
        if (e && e.code === 'account_changed') return; // what was read stays on the screen
        if (alive && error) error(e);
        // asked again, unless the server refused it: a lost reply must not leave old numbers on the screen
        if (alive && !(e && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429)) { clearTimeout(timer); timer = setTimeout(refresh, 5000); }
      }
      finally { busy = false; if (again && alive) { again = false; refresh(); } }
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 120); };
    for (const c of cols) { if (!subs.has(c)) subs.set(c, new Set()); subs.get(c).add(soon); }
    refresh();
    return () => { alive = false; clearTimeout(timer); for (const c of cols) subs.get(c).delete(soon); };
  }
  // Golden Wave's figures over all its invoices and payments: worked out on the server (lib/gw.js).
  const gw = {
    read: (what, data, opts) => post('/api/gw', Object.assign({ what }, data), opts),
    watch: (what, data, cols, next) => watch(cols, (opts) => gw.read(what, data(), opts), next),
  };
  const db = { collection: (c) => query(c, [], null, 0), doc: (p) => { const [c, id] = String(p).split('/'); return docRef(c, id); } };

  // The browser has one signed-in account for all its tabs. When another tab signs in as someone else, or starts or leaves
  // the preview, this page would go on with the old account's screens over the new one's answers, and look as if everything
  // was deleted. It opens again as the new account; if something was typed here, it says so and waits, and goes on
  // by itself when the first account is back.
  let other = false, typed = false;
  addEventListener('input', () => { typed = true; }, true);
  async function sameAccount() {
    let m = null;
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 8000);
    try { const r = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store', signal: stop.signal }); if (r.ok) m = await r.json(); } catch (e) {} // no connection, or signed out: the reads say so
    clearTimeout(t);
    if (!m) return !other;
    let bar = document.getElementById('pvbar');
    // an older server (the program went back to an earlier version) says no key
    if (m.key ? m.key === ME.key : m.username === ME.username && m.role === ME.role && !m.previewing === !ME.previewing) {
      try { sessionStorage.removeItem('openedAs'); } catch (e) {}
      if (other || out) { other = out = false; if (bar) bar.remove(); previewBanner(); window.dispatchEvent(new Event('account-back')); }
      return true;
    }
    if (other) { otherBar(m); return false; }
    other = true;
    let again = false; // it opened again for this and is still the same account: don't go round in circles
    try { again = sessionStorage.getItem('openedAs') === ME.key; sessionStorage.setItem('openedAs', ME.key); } catch (e) {}
    if (!typed && !again) { location.reload(); return false; }
    otherBar(m);
    return false;
  }
  function otherBar(m) {
    const me = m.username === ME.username, pv = !!(me && m.previewing && !ME.previewing), k = [me, pv, typed].join();
    let bar = document.getElementById('pvbar');
    if (bar && bar.dataset.k === k) return;
    if (!bar) { bar = document.createElement('div'); bar.id = 'pvbar'; document.body.prepend(bar); }
    bar.dataset.k = k;
    bar.setAttribute('role', 'alert');
    bar.innerHTML = '<span></span><button type="button"></button>';
    bar.firstChild.textContent = (pv ? 'المعاينة شغالة دلوقتي على المتصفح ده، فالصفحة دي واقفة لحد ما ترجع لحسابك.'
      : !me ? 'الحساب اتغيّر من صفحة تانية على نفس المتصفح.' : ME.previewing ? 'المعاينة دي خلصت أو اتغيّرت من صفحة تانية.' : 'صلاحيات حسابك اتغيّرت.')
      + (typed && !pv ? ' لو كاتب هنا حاجة متحفظتش، انسخها الأول.' : '');
    bar.lastChild.textContent = pv ? 'رجوع لحسابي' : 'حدّث الصفحة';
    bar.lastChild.addEventListener('click', async () => { if (!pv) return location.reload(); await endPreview(); readAll(true); });
    fitBar(bar);
  }
  // Signed out, and the last save has had no answer: he is told before the page goes to the sign-in, or he would save it again.
  let out = false;
  function outBar() {
    out = true;
    const bar = document.getElementById('pvbar') || document.createElement('div');
    bar.id = 'pvbar'; bar.dataset.k = 'out'; bar.setAttribute('role', 'alert');
    bar.innerHTML = '<span>اتسجل خروجك من البرنامج، وآخر حفظ مجاش رده، فممكن يكون اتسجل. بعد ما تدخل، بص في السجل قبل ما تسجّله تاني.</span><button type="button">تسجيل الدخول</button>';
    bar.lastChild.addEventListener('click', () => { location.href = '/login'; });
    if (!bar.parentNode) document.body.prepend(bar);
    fitBar(bar);
  }
  async function readAll(only) { const was = other; if (await sameAccount() && (!only || was)) subs.forEach((set) => set.forEach((f) => f())); }
  // every page that opens tells the others, so they don't wait until someone looks at them
  let ch = null;
  const tellTabs = () => { try { ch.postMessage(1); } catch (e) {} };
  try { ch = new BroadcastChannel('account'); ch.onmessage = () => { readAll(true); }; } catch (e) {}
  tellTabs();

  // Live updates from other phones and computers.
  let es = null, wasDown = false;
  function listen() {
    es = new EventSource('/api/events' + (ME.key ? '?a=' + ME.key : ''));
    es.onmessage = (ev) => { try { const { c } = JSON.parse(ev.data); (subs.get(c) || []).forEach((f) => f()); } catch (e) {} };
    es.onopen = async () => { if (wasDown) { wasDown = false; await readAll(); window.dispatchEvent(new Event('live-up')); } };
    // The page checks the connection on this and says so. After an error reply (a server restart) the browser gives up by itself.
    es.onerror = () => { wasDown = true; window.dispatchEvent(new Event('live-down')); if (es.readyState === 2) setTimeout(listen, 5000); };
  }
  listen();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) readAll(); });

  // ---------- actions (an invoice, a payment, a stocktake...) ----------
  // Every press of «حفظ» gets its own number. If the reply is lost, the same number is sent again, and the
  // server answers with what it already saved instead of saving twice.
  const OFFLINE = 'النت قطع قبل ما الرد يوصل. دوس تاني لما النت يرجع، ومش هتتسجل مرتين.';
  const NOWORD = 'السيرفر مردّش رد واضح، فالحفظ ممكن يكون اتسجل. دوس حفظ تاني بعد شوية، ومش هيتسجل مرتين.'; // 502 while the server starts again
  const MAYBE = 'الحساب المفتوح على المتصفح ده اتغيّر. الحفظ اللي فات ممكن يكون وصل: ارجع لحسابك ودوس حفظ تاني، ومش هيتسجل مرتين.';
  // which form -> {id, json} of a save that isn't settled. lost: a reply to it never came, so it may have been saved; at: when
  const pending = new Map();
  const unsure = () => [...pending.values()].some((p) => p.lost && Date.now() - p.at < 36e5);
  const maybe = (p) => (e) => { if (e.code === 'account_changed' && p.lost) e.msg = MAYBE; throw e; };
  const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
  async function sure(url, data, p) { // p: its place in pending
    const t0 = Date.now();
    for (let k = 0; ; k++) {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 30000);
      // late: sent again after this many ms. «How long ago» in the data was true at the first try.
      try { return await post(url, k ? { ...data, late: Date.now() - t0 } : data, { signal: stop.signal }); }
      catch (e) {
        if (e.status && e.status < 500) { e.again = k > 0; throw e; } // the server answered: refused. Again: an earlier try may have been saved
        if (p) { p.lost = true; p.at = Date.now(); }
        if (k < 2) { await nap(k ? 2500 : 800); continue; }
        if (e.status) e.msg = NOWORD; else { e.code = 'unavailable'; e.msg = OFFLINE; }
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
        const was = await sure('/api/op/settle', { opId: p.id }).catch(maybe(p));
        pending.delete(key); p = null;
        if (was.done) { const e = new Error('saved before'); e.code = 'saved_before'; e.msg = 'الحفظ اللي فات كان وصل واتسجل فعلاً قبل ما النت يقطع، بالبيانات القديمة. راجع السجل الأول، ولو لسه عاوز تسجّل الجديد دوس حفظ تاني.'; e.result = was.result; throw e; }
      }
      if (!p) { p = { id: genId() + genId(), json }; pending.set(key, p); }
      const before = p.lost;
      try {
        const r = await sure('/api/op', { op, opId: p.id, data }, p); pending.delete(key);
        // old: this is what an earlier press had saved, and nothing was saved now
        return before && r.repeat ? { ...r, old: true } : r;
      } catch (e) {
        // Refused because of who is asking, not because of what was sent: the number stays, so that the next press can't save it twice.
        const who = e.code === 'account_changed' || e.status === 401;
        const count = /^[cl]s\d+$/.test(key); // the numbers of a stocktake go again by themselves, as a new save
        if ((!e.unknown && !who) || count) pending.delete(key);
        if (count && e.msg === NOWORD) e.msg = '';
        if (e.code === 'account_changed' && p.lost) e.msg = MAYBE;
        throw e;
      }
    },
    // a save whose reply never came: the page asks before it is left (signed out: the bar has said so already)
    unsure: () => !out && unsure(),
    read: (op, data) => { const stop = new AbortController(), t = setTimeout(() => stop.abort(), 30000); return post('/api/op', { op, data }, { signal: stop.signal }).finally(() => clearTimeout(t)); },
    // Was there a save from this form whose reply never came? Asks the server, and closes it if it never arrived.
    settle: async (key) => {
      const p = pending.get(key); if (!p) return null;
      const r = await sure('/api/op/settle', { opId: p.id }).catch(maybe(p));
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
      const r = await fetch('/api/assets', { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg', 'X-App': '1', ...MINE }, body: blob, credentials: 'same-origin' });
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

  // Without the pictures service the page doesn't offer to add or change a picture: the viewer would be refused.
  const services = { db, ops, gw: ORGS.includes('gw') ? gw : null, downloads, assets: ME.role === 'viewer' ? null : assets, sample };
  window.claude = { use: async (name) => services[name] || null };

  // ---------- preview: the general manager sees the app as someone else ----------
  // Said without whose page this is: also a page that waits for its account may end the preview.
  async function endPreview() {
    await fetch('/api/preview/stop', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': '1' }, body: '{}', credentials: 'same-origin' }).catch(() => {});
    try { const o = localStorage.getItem('orgBeforePreview') || sessionStorage.getItem('orgBeforePreview'); sessionStorage.removeItem('orgBeforePreview'); if (o) localStorage.setItem('org', o); localStorage.removeItem('orgBeforePreview'); } catch (e) {}
    tellTabs();
  }
  const unsaved = () => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; };
  async function stopPreview() { await endPreview(); location.reload(); }
  // a general manager of one company: 'orki' or 'gw' (nothing for the one who has both)
  const one = (u) => (u.role === 'admin' && u.scope && Array.isArray(u.scope.companies) && u.scope.companies.length === 1 ? u.scope.companies[0] : '');
  async function openPreviewPicker() {
    let users = [];
    try { const r = await fetch('/api/users', { credentials: 'same-origin' }); if (r.ok) users = (await r.json()).users.filter((u) => u.active && (u.role !== 'admin' || one(u))); } catch (e) {}
    const names = { wh_manager: 'مدير مخازن', keeper: 'أمين مخزن', viewer: 'متابع' };
    const roles = [...Object.entries(names).map(([k, v]) => [k, '', v, k === 'keeper' ? 'كل مخازن أوركيم' : 'أوركيم']), ['admin', 'orki', 'مدير عام', 'أوركيم بس'], ['admin', 'gw', 'مدير عام', 'جولدن ويف بس']];
    const dlg = document.createElement('dialog'); dlg.className = 'pvdlg';
    dlg.innerHTML = '<h3>شوف البرنامج زي...</h3><p>هيتفتح البرنامج عندك بالظبط زي ما الشخص ده شايفه، ما عدا «التحليل المالي»: مبيتفتحش في المعاينة. ومفيش أي حاجة بتتحفظ وانت في المعاينة.</p>' +
      (users.length ? '<b>مستخدم معيّن</b><div class="pvl">' + users.map((u) => '<button type="button" data-u="' + u.id + '"><span></span><small>' + (names[u.role] || (one(u) === 'gw' ? 'مدير عام · جولدن ويف بس' : 'مدير عام · أوركيم بس')) + '</small></button>').join('') + '</div>' : '') +
      '<b>دور عام</b><div class="pvl">' + roles.map(([k, o, v, t]) => '<button type="button" data-r="' + k + '" data-o="' + o + '"><span>' + v + '</span><small>' + t + '</small></button>').join('') + '</div>' +
      '<p class="pverr"></p><div class="pvx"><button type="button" data-x>إلغاء</button></div>';
    dlg.querySelectorAll('[data-u] span').forEach((sp, i) => { sp.textContent = users[i].name || users[i].username; });
    document.body.appendChild(dlg); dlg.showModal();
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-x')) return dlg.close();
      try {
        try { if (!ME.previewing) localStorage.setItem('orgBeforePreview', localStorage.getItem('org') || 'orki'); } catch (er) {}
        await post('/api/preview', b.dataset.u ? { userId: b.dataset.u } : { role: b.dataset.r, ...(b.dataset.o ? { orgs: [b.dataset.o] } : {}) });
        location.reload();
        // Something isn't saved, and he may choose to stay on the page: then it says how to come back.
        if (unsaved()) { typed = true; setTimeout(() => { dlg.close(); readAll(true); }, 700); }
      } catch (er) { dlg.querySelector('.pverr').textContent = er.message; }
    });
  }
  function previewBanner() {
    if (!ME.previewing || document.getElementById('pvbar')) return;
    const bar = document.createElement('div'); bar.id = 'pvbar'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>وضع المعاينة: انت شايف البرنامج زي <b></b><i></i>. مفيش أي حاجة بتتحفظ.</span><button type="button">رجوع لحسابي</button>';
    bar.querySelector('b').textContent = ME.previewing.name || '';
    bar.querySelector('i').textContent = ME.roleName && ME.roleName !== ME.previewing.name ? ' (' + ME.roleName + ')' : '';
    bar.querySelector('button').addEventListener('click', stopPreview);
    document.body.prepend(bar);
    fitBar(bar);
  }
  function fitBar(bar) {
    const fit = () => document.documentElement.style.setProperty('--pvH', bar.offsetHeight + 'px');
    fit(); if (window.ResizeObserver) new ResizeObserver(fit).observe(bar);
  }

  // ---------- what this role would be refused anyway isn't shown ----------
  const VIEWER = ME.role === 'viewer', NOT_MINE = new Set([...(ME.role === 'admin' ? [] : ['#costs']), ...(VIEWER || ME.role === 'keeper' ? ['#setup'] : [])]);
  const stayHome = () => { if (NOT_MINE.has(location.hash)) location.replace('#home'); };
  stayHome(); addEventListener('hashchange', stayHome);
  if (VIEWER) {
    // A warehouse row on the home screen opens the upload form, and a draft has boxes to type in: for a viewer they are only text.
    document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-wscan]')) { e.preventDefault(); e.stopPropagation(); } }, true);
    document.addEventListener('focusin', (e) => { if (e.target.matches('#ceTable input,#ceExtra input')) e.target.blur(); });
  }

  // ---------- change my password ----------
  const PREVIEW = 'ده وضع المعاينة، ومفيش أي حاجة بتتحفظ فيه. ارجع لحسابك علشان تعدّل.';
  function openPassword() {
    if (ME.previewing) return showNote(PREVIEW);
    const dlg = document.createElement('dialog'); dlg.className = 'pvdlg'; dlg.id = 'myPw';
    dlg.innerHTML = '<form><h3>تغيير كلمة السر</h3><input name="username" autocomplete="username" hidden>' +
      '<label>كلمة السر الحالية<input name="current" type="password" dir="ltr" autocomplete="current-password" required></label>' +
      '<label>كلمة السر الجديدة (8 حروف أو أرقام على الأقل)<input name="next" type="password" dir="ltr" autocomplete="new-password" minlength="8" maxlength="200" required></label>' +
      '<label>اكتب الجديدة تاني<input name="again" type="password" dir="ltr" autocomplete="new-password" required></label>' +
      '<label class="pvs"><input type="checkbox" data-see>ورّيني اللي بكتبه</label><p class="pverr" role="alert"></p>' +
      '<div class="pvx"><button type="button" data-x>إلغاء</button><button type="submit" class="pvp">حفظ</button></div></form>';
    const f = dlg.querySelector('form'), err = dlg.querySelector('.pverr'), go = dlg.querySelector('.pvp'), el = f.elements;
    el.username.value = ME.username; f.noValidate = true;
    document.body.appendChild(dlg); dlg.showModal();
    dlg.addEventListener('close', () => dlg.remove());
    dlg.querySelector('[data-x]').addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-see]').addEventListener('change', (e) => { for (const k of ['current', 'next', 'again']) el[k].type = e.target.checked ? 'text' : 'password'; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (go.disabled) return;
      const say = (t, k) => { err.textContent = t; if (k) el[k].focus(); };
      if (!el.current.value) return say('اكتب كلمة السر الحالية.', 'current');
      if (el.next.value.length < 8) return say('كلمة السر الجديدة لازم تبقى 8 حروف أو أرقام على الأقل.', 'next');
      if (el.next.value !== el.again.value) return say('الكلمة الجديدة مش زي بعضها في الخانتين. اكتبها تاني.', 'again');
      go.disabled = true; say('');
      try { await post('/api/me/password', { current: el.current.value, next: el.next.value }); dlg.close(); showNote('كلمة السر اتغيّرت. لو فاتح البرنامج على جهاز تاني هيطلب منك الكلمة الجديدة.'); }
      catch (x) { say(x.status ? x.message : 'مفيش اتصال بالسيرفر. اتأكد من النت وجرّب تاني.', x.body && x.body.code === 'bad_password' ? 'current' : null); } finally { go.disabled = false; }
    });
  }

  // ---------- account menu (name, password, users page, sign out) ----------
  function accountMenu() {
    const bar = document.querySelector('.nbin');
    if (!bar || document.getElementById('acct')) return;
    const d = document.createElement('details');
    d.id = 'acct'; d.className = 'acct';
    d.innerHTML = '<summary aria-label="الحساب"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg></summary>' +
      '<div class="acctm"><b></b><small></small>' + (ME.owner ? '<a href="/admin">المستخدمين والنسخ الاحتياطي</a>' : '') +
      (ME.owner && !ME.previewing ? '<button type="button" id="acctPreview">شوف البرنامج زي...</button>' : '') +
      (ME.previewing ? '<button type="button" id="acctPreviewStop">رجوع لحسابي</button>' : '') +
      '<button type="button" id="acctPw">تغيير كلمة السر</button><button type="button" id="acctOut">تسجيل خروج</button></div>';
    d.querySelector('b').textContent = ME.name || ME.username;
    d.querySelector('small').textContent = ME.username + ' · ' + (ME.roleName || '');
    bar.appendChild(d);
    d.querySelector('#acctOut').addEventListener('click', async () => { await post('/api/logout', {}).catch(() => {}); location.href = '/login'; });
    d.querySelector('#acctPw').addEventListener('click', () => { d.open = false; openPassword(); });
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
    .pvdlg form label{display:grid;gap:4px;margin:0 0 10px;font-size:14px;font-weight:500}.pvdlg form label.pvs{display:flex;align-items:center;gap:8px;font-weight:400}
    .pvdlg form input:not([type=checkbox]){font:inherit;font-size:16px;min-height:44px;width:100%;box-sizing:border-box;padding:0 12px;border:1px solid var(--line,#d8dadd);border-radius:10px;background:var(--card,#fff);color:var(--ink,#111)}
    .pvdlg form input[type=checkbox]{width:18px;height:18px;margin:0}.pvdlg form .pverr{min-height:1.5em;margin:0 0 6px}.pvdlg form .pvx{gap:8px}.pvx .pvp{background:#714B67;color:#fff}.pvx button:disabled{opacity:.6}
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
    .role-viewer #qa,.role-viewer #v-count>.tb,.role-viewer #scanBtn,.role-viewer #newCount,.role-viewer #ceSave,.role-viewer #ceDel,.role-viewer #ceRevBar,.role-viewer :is(#ceExtra,#ceTable) :is(button,select),
    .role-viewer #nav a[href="#setup"],.role-viewer #moreGrid a[href="#setup"],.role-viewer #v-setup,.role-keeper #v-setup,.nocost #v-costs,.role-keeper #delItem{display:none!important}
    .role-viewer [data-wscan]:has(.dot.none) small{display:none!important}
    .role-viewer [data-wscan],.role-viewer :is(#ceExtra,#ceTable) input{pointer-events:none}
    .role-viewer :is(#ceExtra,#ceTable) input{border-color:transparent!important;background:transparent!important}`;
  css.textContent += '.nocost #toCosts,.nocost [data-qa=costs],.nocost #nav a[href="#costs"],.nocost #moreGrid a[href="#costs"],.nocost #costKg{display:none!important}.nocost label.fl:has(input[name=cost]){display:none!important}';
  if (ORGS.length < 2) css.textContent += '.orgs{display:none!important}#moreDlg .secT:has(+.orgs){display:none!important}'; // one company: nothing to switch between. A rule with :has() stands alone: a browser that doesn't know it drops the whole rule
  document.head.appendChild(css);
  // A preview button in the top bar, for the general manager.
  function previewButton() {
    if (!ME.owner || ME.previewing || document.getElementById('pvBtn')) return;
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
    if (VIEWER) { location.hash = 'count'; return; }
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
