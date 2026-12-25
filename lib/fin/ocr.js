// Reads the words of a photo with Tesseract, on this server: nothing is sent anywhere. It runs in a process of its own, with a low
// priority and a time limit, so a heavy or a broken photo can't slow the app or take it down.
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPhoto } from './photo.js';
import { decode, clean as tidy, scale, png } from './pixels.js';

const ME = fileURLToPath(import.meta.url), CHILD = 'read-photos', clean = (s) => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
if (process.argv[2] === CHILD && process.send) {
  try { writeFileSync('/proc/self/oom_score_adj', '1000'); } catch { /* not Linux */ } // a server short of memory drops this reading, not the app or its neighbours
  const { createWorker } = await import('tesseract.js'); let langPath;
  const open = async (langs, set) => { const w = await createWorker(langs, 1, { langPath, cacheMethod: 'none', errorHandler: () => {} }); await w.setParameters(set); return w; };
  const read = async (w, im, how) => { const { data: d } = await w.recognize(im, how, { text: false, blocks: true }); return { turn: d.rotateRadians || 0, lines: (d.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => l.words.map((x) => ({ t: clean(x.text), c: x.confidence, x0: x.bbox.x0, x1: x.bbox.x1, y0: x.bbox.y0, y1: x.bbox.y1 })).filter((x) => x.t)).filter((l) => l.length) }; };
  // One way of reading: everything, then the names once more in another size, by the reader that knows only Arabic, and the amounts by
  // the one that knows only figures. What two readings agree on is sure; where they differ the owner is asked to look.
  const attempt = async (images, set) => {
    const pages = []; let w = await open(['ara', 'eng'], set); for (const im of images) pages.push(await read(w, im.file, { rotateAuto: true })); await w.terminate();
    if (pages.flatMap((p) => p.lines.flat()).filter((x) => x.c > 40 && /^[-(]?[\d,]{3,}(\.\d+)?\)?$/.test(x.t)).length < 2) return pages.map((p) => ({ ...p, names: [], figures: [] }));
    w = await open(['ara'], set);
    for (const [i, im] of images.entries()) { const hs = pages[i].lines.flat().filter((x) => /[\u0621-\u064a]{3}/.test(x.t)).map((x) => x.y1 - x.y0).sort((x, y) => x - y), h = hs[hs.length >> 1] || 28; let k = Math.max(0.6, Math.min(2, 48 / h)); if (Math.abs(k - 1) < 0.25) k = 1.35; pages[i].names = (await read(w, png(scale(im.pic, k)), { rotateRadians: pages[i].turn })).lines.map((l) => l.map((x) => ({ ...x, x0: x.x0 / k, x1: x.x1 / k, y0: x.y0 / k, y1: x.y1 / k }))); }
    await w.terminate(); w = await open(['eng'], { ...set, tessedit_char_whitelist: '0123456789.,-()' }); for (const [i, im] of images.entries()) pages[i].figures = (await read(w, im.file, { rotateRadians: pages[i].turn })).lines.flat(); await w.terminate();
    return pages;
  };
  // As one block, as a column, as scattered words. The total on the photo tells whether a reading is right, so the ways are tried until
  // the lines add up to it, or for a minute; then the fullest one.
  const WAYS = ['6', '4', '11', '3'], score = (r) => r.rows.reduce((n, x) => n + (x.v == null || !x.name ? -1 : x.sure ? 1.2 : 1), 0) + (r.total == null ? 0 : 2);
  process.once('message', async ({ images, known, dir }) => {
    langPath = dir;
    try {
      const t = Date.now(), pics = images.map((b) => { const pic = tidy(decode(b)); return { pic, file: png(pic) }; }); let best = null;
      for (const psm of WAYS) {
        const r = readPhoto(await attempt(pics, { tessedit_pageseg_mode: psm }), known), n = score(r); if (!best || n > best.n) best = { r, n };
        if (r.rows.length && r.total != null && r.rows.every((x) => x.v != null && x.name) && r.rows.reduce((m, x) => m + x.v, 0) === r.total) { best = { r, n }; break; }
        if (Date.now() - t > 60000 || (r.rows.length > 2 && r.total == null && r.rows.every((x) => x.sure))) break;
      }
      process.send({ result: best.r }, () => process.exit(0));
    } catch (e) { process.send({ error: String(e?.message || e).slice(0, 200) }, () => process.exit(0)); }
  });
  process.send({ ready: true });
}
// the library looks for its languages in one folder, and their packages keep each in its own
function languages() { const need = createRequire(import.meta.url), at = ['ara', 'eng'].map((l) => [l, need.resolve(`@tesseract.js-data/${l}/4.0.0/${l}.traineddata.gz`)]), dir = mkdtempSync(path.join(os.tmpdir(), 'photo-')); for (const [l, f] of at) symlinkSync(f, path.join(dir, l + '.traineddata.gz')); return dir; }
// images: JPEG files, the pages of one list. known: { all: names we already have, suppliers: those of the lists before }. Returns what readPhoto returns.
export function readImages(images, known = {}, { ms = 240000 } = {}) {
  if (os.freemem() < 480 * 1048576) return Promise.reject(Object.assign(new Error('memory'), { code: 'memory' })); // it takes about 350 MB while it reads
  let dir; try { dir = languages(); } catch (e) { console.error('Reading a photo:', e.message); return Promise.reject(Object.assign(new Error('packages'), { code: 'packages' })); }
  return new Promise((ok, no) => {
    const p = fork(ME, [CHILD], { serialization: 'advanced', cwd: os.tmpdir(), env: { PATH: process.env.PATH || '', MALLOC_ARENA_MAX: '2', MALLOC_MMAP_THRESHOLD_: '131072', MALLOC_TRIM_THRESHOLD_: '131072' }, execArgv: ['--max-old-space-size=512'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    let over = false; const end = (f) => { if (over) return; over = true; clearTimeout(t); p.kill('SIGKILL'); f(); }, fail = (code) => end(() => no(Object.assign(new Error(code), { code }))), t = setTimeout(() => fail('slow'), ms);
    try { os.setPriority(p.pid, 10); } catch { /* it reads at the usual priority */ }
    p.on('message', (m) => { if (m.ready) p.send({ images, known, dir }); else if (m.error) { console.error('Reading a photo:', m.error); fail('broken'); } else end(() => ok(m.result)); }); p.on('error', () => fail('broken')); p.on('exit', () => fail('broken'));
  }).finally(() => rmSync(dir, { recursive: true, force: true }));
}
