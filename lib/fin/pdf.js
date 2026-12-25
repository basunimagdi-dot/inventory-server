// Takes the text of a PDF out, in a thread of its own: a file that takes too long or too much memory is given up
// without the app noticing. Returns pages of {s, x, y, w}.
// The library is Mozilla's pdfjs-dist 6.5.438 (legacy build), kept here as it is: only two of its files are needed, and its npm
// package brings 100 MB more with a native drawing library that this app must not run.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const MAX_PAGES = 400;
if (!isMainThread && workerData?.pdf) {
  const warn = console.warn; console.warn = () => {}; // it only reads text; the pieces for drawing are not installed
  try {
    const { getDocument, GlobalWorkerOptions } = await import('./vendor/pdf.min.mjs');
    GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
    const doc = await getDocument({ data: workerData.pdf, verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false }).promise;
    if (doc.numPages > MAX_PAGES) throw Object.assign(new Error('pages'), { code: 'pages' });
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const pg = await doc.getPage(p), { items } = await pg.getTextContent();
      pages.push(items.filter((i) => i.str?.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width })));
      pg.cleanup();
    }
    parentPort.postMessage({ pages });
  } catch (e) { parentPort.postMessage({ error: e.code === 'pages' ? 'pages' : e.name === 'PasswordException' ? 'password' : 'broken' }); }
  console.warn = warn;
}
export function pdfPages(bytes, { ms = 60000 } = {}) {
  return new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { pdf: new Uint8Array(bytes) }, resourceLimits: { maxOldGenerationSizeMb: 384 } });
    const fail = (code) => { clearTimeout(t); w.terminate(); no(Object.assign(new Error(code), { code })); }, t = setTimeout(() => fail('slow'), ms);
    w.on('message', (m) => { clearTimeout(t); w.terminate(); m.error ? no(Object.assign(new Error(m.error), { code: m.error })) : ok(m.pages); });
    w.on('error', () => fail('broken')); w.on('exit', () => fail('broken'));
  });
}
