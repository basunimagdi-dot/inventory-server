// The invoice as a PDF, made in the browser. Each page is drawn on a canvas (so the Arabic letters join the way
// they do on the screen) and put in the file as a picture.
(function (root) {
  // ---------- the amount in words ----------
  const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const HUND = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];
  const under1000 = (n) => {
    const h = Math.floor(n / 100), r = n % 100, out = [];
    if (h) out.push(HUND[h]);
    if (r && r < 20) out.push(ONES[r]);
    else if (r) out.push([r % 10 ? ONES[r % 10] : '', TENS[Math.floor(r / 10)]].filter(Boolean).join(' و'));
    return out.join(' و');
  };
  // the counted word follows the last two digits: 1 جنيه · 2 جنيهان · 3-10 جنيهات · 11-99 جنيهاً · 100 جنيه
  const noun = (n, [one, two, few, many]) => { const r = n % 100; return n === 2 ? two : r >= 3 && r <= 10 ? few : r >= 11 ? many : one; };
  const SCALE = [[1e9, ['مليار', 'ملياران', 'مليارات', 'ملياراً']], [1e6, ['مليون', 'مليونان', 'ملايين', 'مليوناً']], [1e3, ['ألف', 'ألفان', 'آلاف', 'ألفاً']]];
  function count(n, unit) { // n: a whole number above zero
    const out = [];
    let r = n;
    for (const [v, w] of SCALE) {
      const k = Math.floor(r / v);
      r %= v;
      if (k) out.push(k === 1 ? w[0] : k === 2 ? w[1] : (k === 200 ? 'مائتا' : under1000(k)) + ' ' + noun(k, w));
    }
    if (r > 2 || (r && out.length)) out.push(under1000(r));
    // before the counted word itself: ألفا جنيه (not ألفان), أحد عشر ألف جنيه (not ألفاً)
    const txt = r % 100 ? out.join(' و') : out.join(' و').replace(/ان$/, 'ا').replace(/اً$/, '');
    if (n === 1) return unit[0];
    if (n === 2) return unit[1];
    return txt + ' ' + (r ? noun(r === 2 ? 102 : r, unit) : unit[0]);
  }
  function words(amount) {
    const p = Math.round(Math.abs(Number(amount) || 0) * 100), g = Math.floor(p / 100), q = p % 100;
    if (!p) return 'صفر جنيه مصري';
    if (g >= 1e12) return '';
    return 'فقط ' + [g ? count(g, ['جنيه', 'جنيهان', 'جنيهات', 'جنيهاً']) + ' ' + (g === 2 ? 'مصريان' : g % 100 >= 3 && g % 100 <= 10 ? 'مصرية' : g % 100 >= 11 ? 'مصرياً' : 'مصري') + (g === 1 ? ' واحد' : '') : '', q ? count(q, ['قرش', 'قرشان', 'قروش', 'قرشاً']) + (q === 1 ? ' واحد' : '') : ''].filter(Boolean).join(' و') + ' لا غير';
  }

  // ---------- a PDF file from the pages' pictures ----------
  // pages: [{w, h, jpeg: Uint8Array}] in pixels. Every page is A4.
  function pdf(pages, title) {
    const te = new TextEncoder(), parts = [], at = [];
    let len = 0;
    const put = (x) => { const u = typeof x === 'string' ? te.encode(x) : x; parts.push(u); len += u.length; };
    const obj = (n, head, data) => { at[n] = len; put(n + ' 0 obj\n' + head); if (data) { put('\nstream\n'); put(data); put('\nendstream'); } put('\nendobj\n'); };
    const hex = 'FEFF' + [...String(title || '')].map((c) => { const u = c.codePointAt(0); return u < 0x10000 ? u.toString(16).padStart(4, '0') : ''; }).join('').toUpperCase();
    put('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>');
    obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, k) => 4 + k * 3 + ' 0 R').join(' ')}] >>`);
    obj(3, `<< /Title <${hex}> >>`);
    pages.forEach((p, k) => {
      const n = 4 + k * 3, draw = 'q 595.28 0 0 841.89 0 0 cm /I Do Q';
      obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /I ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
      obj(n + 1, `<< /Length ${draw.length} >>`, draw);
      obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
    });
    const x = len, n = at.length;
    put(`xref\n0 ${n}\n0000000000 65535 f \n` + at.slice(1).map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join(''));
    put(`trailer\n<< /Size ${n} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${x}\n%%EOF\n`);
    const out = new Uint8Array(len);
    let i = 0;
    for (const u of parts) { out.set(u, i); i += u.length; }
    return out;
  }

  // ---------- drawing ----------
  // m: { title, off, co: {name, line, phone, address, tax, reg, foot}, logo: image | null, meta: [[label, value]], who: [[label, value]],
  //      rows: [[n, name, code, pack, qty, price, total]], sums: [[label, value, strong]], words, pays: [text], acc: [[label, value, strong]], note, signs: [text] }
  const W = 1240, H = 1754, M = 70, K = 4 / 3, C = { brand: '#6b4662', gold: '#a8730a', ink: '#111827', mut: '#5b6270', line: '#d5d7dc', soft: '#f5f2f5', off: '#c0261c' };
  const COLS = [['م', 50], ['الصنف', 420], ['العبوة', 150], ['الكمية', 160], ['سعر الوحدة', 155], ['الإجمالي', 165]];
  const ltr = (t) => '\u2066' + t + '\u2069'; // numbers with dashes keep their order inside Arabic
  // phones: every number stays on one line and in its own order
  const lat = (t) => String(t ?? '').replace(/[٠-٩۰-۹]/g, (d) => d.charCodeAt(0) & 15);
  const tel = (t) => lat(t).replace(/\+?\d+(?:[ -]\d+)*/g, (n) => ltr(n.replace(/ /g, '\u00a0')));
  function draw(m, font) {
    const pages = [];
    let c, y;
    const f = (px, w = 400) => { c.font = w + ' ' + px + 'px ' + font; };
    const right = (t, x, yy) => { c.textAlign = 'right'; c.fillText(t, x, yy); }, left = (t, x, yy) => { c.textAlign = 'left'; c.fillText(t, x, yy); }, mid = (t, x, yy) => { c.textAlign = 'center'; c.fillText(t, x, yy); };
    const rule = (yy, col = C.line, h = 1, x = M, w = W - 2 * M) => { c.fillStyle = col; c.fillRect(x, yy, w, h); };
    const wrap = (t, width) => {
      const out = [];
      for (const para of String(t || '').split('\n')) {
        let line = '';
        for (let word of para.split(/[ \t]+/).filter(Boolean)) {
          if (c.measureText(line ? line + ' ' + word : word).width <= width) { line = line ? line + ' ' + word : word; continue; }
          if (line) out.push(line);
          while (c.measureText(word).width > width && word.length > 1) { let k = word.length - 1; while (k > 1 && c.measureText(word.slice(0, k)).width > width) k--; out.push(word.slice(0, k)); word = word.slice(k); }
          line = word;
        }
        if (line) out.push(line);
      }
      return out;
    };
    // the largest font, from px down to low, in which the text fits the width
    const shrink = (t, width, px, low, w = 400) => { let k = px; f(k, w); while (k > low && c.measureText(String(t)).width > width) f(--k, w); return k; };
    const page = () => {
      const cv = document.createElement('canvas');
      cv.width = Math.round(W * K); cv.height = Math.round(H * K);
      c = cv.getContext('2d'); c.scale(K, K); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.direction = 'rtl'; c.textBaseline = 'alphabetic';
      pages.push(cv); y = M;
      if (pages.length > 1) { c.fillStyle = C.mut; f(20); right([m.title, ...m.meta.map((x) => x.join(' ')), m.who[0]?.[1]].filter(Boolean).join(' · '), W - M, y + 6); y += 24; }
    };
    let low = 0; // the height of the second and third line of the foot
    const need = (h) => { if (y + h > H - M - 40 - low) { page(); return true; } return false; };
    const R = W - M;

    page();
    f(19); const foot = wrap(m.co.foot, W - 2 * M - 220).slice(0, 3); low = Math.max(0, foot.length - 1) * 26;
    // the company
    let x0 = R;
    const top = y;
    if (m.logo) { const k = Math.min(130 / m.logo.width, 130 / m.logo.height), w = m.logo.width * k, h = m.logo.height * k; c.drawImage(m.logo, R - w, y, w, h); x0 = R - w - 24; }
    c.fillStyle = C.brand; const np = shrink(m.co.name, 640, 46, 34, 700); let cy = y + 44;
    wrap(m.co.name, 640).slice(0, 2).forEach((t, k) => { if (k) cy += np + 10; right(t, x0, cy); });
    cy += 4;
    c.fillStyle = C.mut; f(22);
    for (const t of [m.co.line, m.co.address, m.co.phone && 'تليفون: ' + tel(m.co.phone), [m.co.tax && 'رقم ضريبي: ' + ltr(lat(m.co.tax)), m.co.reg && 'سجل تجاري: ' + ltr(lat(m.co.reg))].filter(Boolean).join(' · ')].filter(Boolean)) for (const l of wrap(t, 640).slice(0, 2)) { cy += 32; right(l, x0, cy); }
    c.fillStyle = C.ink; f(34, 700); left(m.title, M, y + 40);
    let my = y + 46;
    for (const [l, v] of m.meta) { my += 36; f(24, 700); c.fillStyle = C.ink; left(v, M, my); const w = c.measureText(v).width; f(24); c.fillStyle = C.mut; left(l + ': ', M + w + 8, my); }
    y = Math.max(cy, my, top + (m.logo ? 130 : 0)) + 24;
    rule(y, C.gold, 4); y += 40;
    if (m.off) { c.strokeStyle = C.off; c.lineWidth = 3; c.strokeRect(M, y - 14, W - 2 * M, 60); c.fillStyle = C.off; f(30, 700); mid(m.off, W / 2, y + 27); y += 84; }
    // the customer
    for (const [l, v] of m.who) { f(26); c.fillStyle = C.mut; right(l + ':', R, y + 8); const w = c.measureText(l + ': ').width; f(26, 700); c.fillStyle = C.ink; const ls = wrap(v, W - 2 * M - w - 10); ls.forEach((t, k) => { if (k) y += 36; right(t, R - w - 6, y + 8); }); y += 40; }
    y += 4;
    // the items
    const head = () => { c.fillStyle = C.brand; c.fillRect(M, y, W - 2 * M, 48); c.fillStyle = '#fff'; f(22, 700); let x = R; COLS.forEach(([t, w], k) => { if (k < 3) right(t, x - 12, y + 32); else left(t, x - w + 12, y + 32); x -= w; }); y += 48; };
    head();
    m.rows.forEach((r, ix) => {
      f(23, 600); const nm = wrap(r[1], COLS[1][1] - 24); f(23); const pk = wrap(r[3], COLS[2][1] - 24), qt = wrap(r[4], COLS[3][1] - 20), n = Math.max(nm.length + (r[2] ? 0.8 : 0), pk.length, qt.length), h = 18 + n * 31;
      if (need(h)) head();
      if (ix % 2) { c.fillStyle = C.soft; c.fillRect(M, y, W - 2 * M, h); }
      let x = R; c.fillStyle = C.mut; f(22); right(String(r[0]), x - 12, y + 32); x -= COLS[0][1];
      c.fillStyle = C.ink; f(23, 600); nm.forEach((t, k) => right(t, x - 12, y + 32 + k * 31));
      if (r[2]) { c.fillStyle = C.mut; f(18); right(r[2], x - 12, y + 27 + nm.length * 31); }
      x -= COLS[1][1]; c.fillStyle = C.ink; f(23); pk.forEach((t, k) => right(t, x - 12, y + 32 + k * 31)); x -= COLS[2][1];
      qt.forEach((t, k) => left(t, x - COLS[3][1] + 12, y + 32 + k * 31)); x -= COLS[3][1];
      shrink(r[5], COLS[4][1] - 24, 23, 14); left(r[5], x - COLS[4][1] + 12, y + 32); x -= COLS[4][1]; shrink(r[6], COLS[5][1] - 24, 23, 14, 700); left(r[6], x - COLS[5][1] + 12, y + 32);
      y += h; rule(y);
    });
    // the totals: one block, never split between two pages
    const box = (list, x, w) => { for (const [l, v, strong] of list) { if (strong) { c.fillStyle = C.soft; c.fillRect(x, y + 4, w, 46); } c.fillStyle = strong ? C.ink : C.mut; f(strong ? 25 : 23, strong ? 700 : 400); right(l, x + w - 12, y + 36); c.fillStyle = C.ink; f(strong ? 27 : 23, strong ? 700 : 600); left(v, x + 12, y + 36); y += strong ? 54 : 42; } };
    y += 14; need(m.sums.length * 48 + 20);
    const sw = 520; box(m.sums, M, sw);
    f(24, 600); const ws = m.words ? wrap(m.words, W - 2 * M - 30) : [];
    if (ws.length) { need(ws.length * 34 + 40); y += 12; c.fillStyle = C.soft; c.fillRect(M, y, W - 2 * M, ws.length * 34 + 22); c.fillStyle = C.ink; f(24, 600); ws.forEach((t, k) => right(t, R - 14, y + 38 + k * 34)); y += ws.length * 34 + 34; }
    if (m.pays.length) { need(60 + m.pays.length * 34); y += 34; c.fillStyle = C.brand; f(24, 700); right('طريقة الدفع', R, y); c.fillStyle = C.ink; f(23); for (const p of m.pays) for (const l of wrap(p, W - 2 * M)) { need(40); y += 34; c.fillStyle = C.ink; f(23); right(l, R, y); } y += 10; }
    if (m.acc.length) { need(m.acc.length * 48 + 70); y += 34; c.fillStyle = C.brand; f(24, 700); right('الحساب', R, y); y += 6; box(m.acc, M, W - 2 * M); }
    if (m.note) { f(23); const l = wrap('ملاحظة: ' + m.note, W - 2 * M); need(l.length * 34 + 30); y += 30; c.fillStyle = C.ink; f(23); for (const t of l) { y += 32; right(t, R, y); } }
    // the signatures
    if (m.signs.length) { need(180); y += 110; const w = (W - 2 * M - (m.signs.length - 1) * 60) / m.signs.length; m.signs.forEach((t, k) => { const x = R - k * (w + 60) - w; rule(y, '#333', 1.5, x, w); c.fillStyle = C.mut; shrink(t, w, 22, 17); wrap(t, w).slice(0, 2).forEach((l, n) => mid(l, x + w / 2, y + 32 + n * 28)); }); y += 40; }
    // the foot of every page
    pages.forEach((cv, k) => {
      c = cv.getContext('2d'); c.direction = 'rtl'; rule(H - M - 6 - low); c.fillStyle = C.mut; f(19);
      foot.forEach((t, n) => right(t, R, H - M + 26 - low + n * 26));
      left('صفحة ' + (k + 1) + ' من ' + pages.length, M, H - M + 26);
    });
    return pages;
  }
  const jpeg = (cv) => new Promise((res, rej) => cv.toBlob((b) => (b ? b.arrayBuffer().then((a) => res({ w: cv.width, h: cv.height, jpeg: new Uint8Array(a) })) : rej(new Error('canvas'))), 'image/jpeg', 0.9));
  async function make(m) {
    const font = getComputedStyle(document.body).fontFamily;
    try { await Promise.all([400, 600, 700].map((w) => document.fonts.load(w + ' 24px "Noto Sans Arabic"', 'عربي'))); } catch (e) {}
    const out = [];
    for (const cv of draw(m, font)) { out.push(await jpeg(cv)); cv.width = cv.height = 0; }
    return pdf(out, m.title);
  }
  const api = { words, pdf, draw, make, tel };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.InvoicePDF = api;
})(typeof window === 'undefined' ? globalThis : window);
