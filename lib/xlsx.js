// A small .xlsx writer (one sheet, right-to-left), the same layout the app uses for its template.
const T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (u) => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function zipStore(files) {
  const parts = [], cen = []; let off = 0;
  for (const [name, txt] of files) {
    const nb = Buffer.from(name, 'utf8'), d = Buffer.from(txt, 'utf8'), c = crc32(d), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt32LE(c, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(nb.length, 26);
    parts.push(h, nb, d);
    const ce = Buffer.alloc(46);
    ce.writeUInt32LE(0x02014b50, 0); ce.writeUInt16LE(20, 4); ce.writeUInt16LE(20, 6); ce.writeUInt16LE(0x800, 8); ce.writeUInt32LE(c, 16); ce.writeUInt32LE(d.length, 20); ce.writeUInt32LE(d.length, 24); ce.writeUInt16LE(nb.length, 28); ce.writeUInt32LE(off, 42);
    cen.push(ce, nb); off += 30 + nb.length + d.length;
  }
  const cs = cen.reduce((a, x) => a + x.length, 0), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cs, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, ...cen, e]);
}

// rows: arrays of strings/numbers. boldRows get the header look.
export function xlsxBook(rows, widths, hidden = [], boldRows = [0], sheet = 'الجرد') {
  const X = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = (i) => String.fromCharCode(65 + i);
  const sd = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => v === '' || v == null ? '' : typeof v === 'number'
    ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>`
    : `<c r="${col(ci)}${ri + 1}" t="inlineStr"${boldRows.includes(ri) ? ' s="1"' : ''}><is><t>${X(v)}</t></is></c>`).join('')}</row>`).join('');
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${hidden.includes(i) ? ' hidden="1"' : ''}/>`).join('');
  const x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zipStore([
    ['[Content_Types].xml', x + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', x + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${X(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', x + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3E9F0"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ['xl/worksheets/sheet1.xml', x + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${sd}</sheetData></worksheet>`],
  ]);
}

// The stocktake template: one row per item, then a place to write items that are not in the list.
const enD = (s) => String(s ?? '').replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0);
const norm = (s) => enD(s).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase().replace(/\s+/g, ' ').trim();
const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
export const NEW_ITEMS_ROW = '↓ أصناف جديدة مش موجودة فوق: اكتب اسم الصنف والحجم والعدد والوحدة في الصفوف اللي تحت';
// The raw-materials warehouse is counted by weight, so its template has no package-size column.
export const isRawWarehouse = (w) => w && (w.id === 'raw' || /خام/.test(String(w.name || '')));
// The packs, cartons, stickers and bags warehouses count pieces only, so their templates have no unit column.
export const isPiecesWarehouse = (w) => w && (['pack', 'carton', 'sticker'].includes(w.id) || /عبو|كرتون|كراتين|ستيكر|استيكر|شكاير|شكائر|أكياس|اكياس/.test(String(w.name || '')));
export const templateColumns = (w) => ({ size: !isRawWarehouse(w), unit: !isPiecesWarehouse(w) });
export function stocktakeTemplate(items, { size = true, unit = true } = {}) {
  const rs = items.map((i) => ({ ...i, name: enD(i.name), size: enD(i.size) }))
    .sort((a, b) => norm(a.name).localeCompare(norm(b.name), 'ar', { numeric: true }) || String(a.size || '').localeCompare(String(b.size || ''), 'ar', { numeric: true }));
  // «الوحدة» says what the number counts (كجم، عدد، كيس...). Its header must not contain «عدد» or «جرد»,
  // or the import would take it for the count column.
  const sz = (i) => i.size || (Number(i.pkgSize) > 0 ? fmt(i.pkgSize) + ' ' + (i.pkgUnit || 'كجم') : '');
  const cols = [['اسم الصنف', 34, (i) => i.name || ''], size && ['حجم العبوة', 16, sz], ['العدد', 12, () => ''],
    unit && ['الوحدة', 12, (i) => i.unit || ''], ['الكود', 12, (i) => enD(i.code) || ''], ['المعرف', 24, (i) => i.id]].filter(Boolean);
  let note = NEW_ITEMS_ROW;
  if (!size) note = note.replace('والحجم ', '');
  if (!unit) note = note.replace('والعدد والوحدة', 'والعدد');
  const rows = [cols.map((c) => c[0]), ...rs.map((i) => cols.map((c) => c[2](i))), [], [note]];
  return xlsxBook(rows, cols.map((c) => c[1]), [cols.length - 1], [0, rows.length - 1]);
}
