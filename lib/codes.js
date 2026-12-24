// Item codes for Orkim warehouses: R-001 raw materials, F- finished goods, P- packs, C- cartons,
// S- stickers, B- bags and sacks. A warehouse that already has codes keeps its own prefix and continues it.
const enD = (s) => String(s ?? '').replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0);
const norm = (s) => enD(s).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase().replace(/\s+/g, ' ').trim();

export function defaultPrefix(w, index = 0) {
  const id = String(w?.id || ''), n = String(w?.name || '');
  if (id === 'raw' || /خام/.test(n)) return 'R-';
  if (id === 'fin' || /تام/.test(n)) return 'F-';
  if (id === 'pack' || /عبو/.test(n)) return 'P-';
  if (id === 'carton' || /كرتون|كراتين/.test(n)) return 'C-';
  if (id === 'sticker' || /ستيكر/.test(n)) return 'S-';
  if (/شكاير|شكائر|أكياس|اكياس/.test(n)) return 'B-';
  return 'W' + (index + 1) + '-';
}

// warehouses: [{id, name}] in display order; items: [{id, type, code, name, size}] (all items, any company).
// Returns [{id, code}] for the Orkim items of those warehouses that have no code.
export function fillCodes(warehouses, items) {
  const used = new Set(items.map((i) => String(i.code || '').trim()).filter(Boolean));
  const out = [];
  warehouses.forEach((w, ix) => {
    const mine = items.filter((i) => i.type === w.id);
    const missing = mine.filter((i) => !String(i.code || '').trim());
    if (!missing.length) return;
    const cs = mine.map((i) => String(i.code || '').trim().match(/^(.*?)(\d+)$/)).filter(Boolean);
    let pre = defaultPrefix(w, ix), width = 3, next = 1;
    if (cs.length) {
      const count = {};
      cs.forEach((m) => { count[m[1]] = (count[m[1]] || 0) + 1; });
      pre = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
      const same = cs.filter((m) => m[1] === pre);
      width = Math.max(...same.map((m) => m[2].length));
      next = Math.max(...same.map((m) => +m[2])) + 1;
    }
    missing.sort((a, b) => norm(a.name).localeCompare(norm(b.name), 'ar', { numeric: true })
      || String(a.size || '').localeCompare(String(b.size || ''), 'ar', { numeric: true }));
    for (const it of missing) {
      let code;
      do { code = pre + String(next++).padStart(width, '0'); } while (used.has(code));
      used.add(code);
      out.push({ id: it.id, code, wh: w.id });
    }
  });
  return out;
}

// The next n free codes in a category, following the codes already used there (R-117 -> R-118).
// Orkim categories with no codes yet start their own series; Golden Wave ones stay without codes.
// items: [{id, type, code}] of the same company, hidden ones included.
export function nextCodes(type, w, n, items, org = 'orki') {
  const used = new Set(items.map((i) => String(i.code || '').trim()).filter(Boolean)), out = [];
  const cs = items.filter((i) => i.type === type).map((i) => String(i.code || '').trim().match(/^(.*?)(\d+)$/)).filter(Boolean);
  let pre, width = 3, next = 1;
  if (cs.length) {
    const count = {};
    cs.forEach((m) => { count[m[1]] = (count[m[1]] || 0) + 1; });
    pre = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const same = cs.filter((m) => m[1] === pre);
    width = Math.max(...same.map((m) => m[2].length));
    next = Math.max(...same.map((m) => +m[2])) + 1;
  } else if (org !== 'orki' || !w) return out;
  else pre = defaultPrefix({ id: type, name: w.name }, num(w.order) - 1);
  while (out.length < n) { const c = pre + String(next++).padStart(width, '0'); if (!used.has(c)) out.push(c); }
  return out;
}
const num = (v) => Number(v) || 1;
