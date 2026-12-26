// Printing: what a page looks like on paper, from the browser's own print engine.
//
// The PDF is made by the browser that has the page open (Edge on Windows): the same layout engine, print
// stylesheets, page breaks and fonts as its print preview, with the preview's default settings unless told
// otherwise (US Letter, default margins, headers and footers on, background graphics off, 100% scale).
// Each page is then drawn to an image with pdf.js so an AI can look at the pages, and the text of each page is
// read back out of the PDF.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PAPER = { letter: [8.5, 11], legal: [8.5, 14], tabloid: [11, 17], a3: [11.69, 16.54], a4: [8.27, 11.69], a5: [5.83, 8.27] };
const on = (v) => v !== undefined && v !== null && v !== false && v !== 0 && v !== '0' && v !== 'false' && v !== 'off' && v !== 'no';

export function printSettings(opts = {}) {
  const paper = String(opts.paper || 'letter').toLowerCase();
  if (!PAPER[paper]) throw new Error(`Unknown paper "${opts.paper}". Use ${Object.keys(PAPER).join(' | ')}.`);
  const margins = String(opts.margins || 'default').toLowerCase();
  if (!['default', 'none', 'minimum'].includes(margins)) throw new Error('margins must be default | none | minimum');
  const scale = Math.min(200, Math.max(10, Number(opts.scale) || 100));
  return {
    paper, landscape: on(opts.landscape), background: on(opts.background), headers: opts.headers === undefined ? true : on(opts.headers),
    margins, scale, pages: opts.pages ? String(opts.pages) : null,
  };
}

// Draws the PDF's pages in a blank browser page with pdf.js (served to it from node_modules; nothing is fetched).
async function rasterize(tp, pdf, { maxPages, width }) {
  const dist = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const origin = 'https://pdf.bridge.invalid';
  await tp.route(`${origin}/**`, async (route) => {
    const name = new URL(route.request().url()).pathname;
    if (name === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><script type="module">import * as lib from '/pdf.min.mjs'; lib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'; window.pdfjsLib = lib;</script>` });
    if (name === '/pdf.min.mjs' || name === '/pdf.worker.min.mjs') return route.fulfill({ contentType: 'text/javascript', body: await fs.readFile(path.join(dist, 'build', name.slice(1))) });
    return route.fulfill({ status: 404, body: '' });
  });
  await tp.goto(`${origin}/`);
  await tp.waitForFunction(() => !!window.pdfjsLib, null, { timeout: 20000 });
  return tp.evaluate(async ({ b64, maxPages, width }) => {
    const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const doc = await window.pdfjsLib.getDocument({ data }).promise;
    const out = { count: doc.numPages, pages: [] };
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      const base = p.getViewport({ scale: 1 });
      const text = (await p.getTextContent()).items.map((t) => t.str + (t.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
      const rec = { widthPt: Math.round(base.width * 10) / 10, heightPt: Math.round(base.height * 10) / 10, text, jpeg: null };
      if (i <= maxPages) {
        const vp = p.getViewport({ scale: width / base.width });
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(vp.width), height: Math.round(vp.height) });
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await p.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
        rec.jpeg = canvas.toDataURL('image/jpeg', 0.86).split(',')[1];
      }
      out.pages.push(rec);
    }
    return out;
  }, { b64: pdf.toString('base64'), maxPages, width });
}

const paperName = (wPt, hPt) => {
  const w = Math.min(wPt, hPt) / 72, h = Math.max(wPt, hPt) / 72;
  for (const [name, [pw, ph]] of Object.entries(PAPER)) if (Math.abs(pw - w) < 0.06 && Math.abs(ph - h) < 0.06) return name === 'letter' ? 'US Letter' : name === 'legal' ? 'US Legal' : name[0].toUpperCase() + name.slice(1);
  return `${(wPt / 72).toFixed(2)} x ${(hPt / 72).toFixed(2)} in`;
};

// cdp: a Chromium-family protocol session for the page. pdfOf: for a browser without one, a function that has it make
// the PDF from Playwright's settings (Firefox; its print engine takes no headers and footers from a tool). toolPage: () => a blank page in a separate browser context.
// scrub: applied to any text written to disk (keeps secrets out). Returns a summary and the files written in `dir`.
export async function printPage({ cdp, pdfOf = null, dir, toolPage, opts = {}, scrub = (s) => s, browserName = 'the browser' }) {
  if (!cdp && !pdfOf) throw new Error('Printing to PDF needs a Chromium-family browser (chromium, chrome or edge), or Firefox on Windows.');
  const s = printSettings(opts);
  if (!cdp && opts.headers === undefined) s.headers = false;
  if (!cdp && s.headers) throw new Error('Firefox does not add headers and footers when a tool prints: leave headers out.');
  const [pw, ph] = PAPER[s.paper];
  const params = {
    landscape: s.landscape, printBackground: s.background, displayHeaderFooter: s.headers, scale: s.scale / 100,
    paperWidth: pw, paperHeight: ph, preferCSSPageSize: true,
    ...(s.margins === 'none' ? { marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 } : s.margins === 'minimum' ? { marginTop: 0.17, marginBottom: 0.17, marginLeft: 0.17, marginRight: 0.17 } : {}),
    ...(s.pages ? { pageRanges: s.pages } : {}),
  };
  const m = { none: 0, minimum: 0.17, default: 0.5 }[s.margins];   // half an inch: the default of Firefox's own print dialog
  // Playwright hands these on to Firefox in inches, and Firefox reads centimetres (WebDriver BiDi's unit): so they are
  // multiplied here. A picture of the sheet's size is in the result, and the self-test compares it.
  const cm = (inches) => `${inches * 2.54}in`;
  const pdf = cdp ? Buffer.from((await cdp.send('Page.printToPDF', params)).data, 'base64') : await pdfOf({
    width: cm(pw), height: cm(ph), landscape: s.landscape, printBackground: s.background, scale: s.scale / 100,
    margin: { top: cm(m), bottom: cm(m), left: cm(m), right: cm(m) }, ...(s.pages ? { pageRanges: s.pages } : {}),
  });
  const said = cdp ? [] : ['Firefox prints the page\'s address, title and page numbers in the margins unless a person switches them off; printed by a tool it leaves them out'];
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'print.pdf'), pdf);
  const files = ['print.pdf'];
  const summary = {
    by: `${browserName}'s own print engine (the one behind its print preview and "Save as PDF")`,
    settings: { paper: s.paper, orientation: s.landscape ? 'landscape' : 'portrait', margins: s.margins, scale: s.scale, headersAndFooters: s.headers, backgroundGraphics: s.background, pages: s.pages || 'all' },
    bytes: pdf.length, pages: null, sheet: null, shown: 0, text: [], notes: said,
  };
  const maxPages = Math.min(Math.max(Number(opts.max) || 12, 1), 40);
  let tp;
  try {
    tp = await toolPage();
    const r = await rasterize(tp, pdf, { maxPages, width: Math.min(Math.max(Number(opts.width) || 1000, 400), 2000) });
    summary.pages = r.count;
    if (r.pages[0]) summary.sheet = `${paperName(r.pages[0].widthPt, r.pages[0].heightPt)}, ${r.pages[0].widthPt > r.pages[0].heightPt ? 'landscape' : 'portrait'}`;
    await fs.mkdir(path.join(dir, 'print'), { recursive: true });
    const textParts = [];
    for (const [i, p] of r.pages.entries()) {
      const text = scrub(p.text);
      textParts.push(`--- page ${i + 1} of ${r.count} ---\n${text}\n`);
      summary.text.push(text.replace(/\s+/g, ' ').slice(0, 160));
      if (!p.jpeg) continue;
      const name = `print/page-${String(i + 1).padStart(2, '0')}.jpg`;
      await fs.writeFile(path.join(dir, name), Buffer.from(p.jpeg, 'base64'));
      files.push(name);
      summary.shown++;
    }
    await fs.writeFile(path.join(dir, 'print.txt'), textParts.join('\n'));
    files.push('print.txt');
    if (r.count > summary.shown) summary.notes.push(`page images made for the first ${summary.shown} of ${r.count} pages (max=${maxPages}); print.pdf and print.txt have all of them`);
    if (r.pages[0] && s.paper && paperName(r.pages[0].widthPt, r.pages[0].heightPt).toLowerCase().replace('us ', '') !== s.paper) summary.notes.push(`the page's own CSS (@page size) chose the paper size, as it does in the print preview`);
  } catch (e) {
    summary.notes.push(`the PDF was saved, but its pages could not be drawn as images: ${String(e.message || e).split('\n')[0]}`);
  } finally { if (tp) await tp.close().catch(() => {}); }
  summary.notes.push('page images are drawn from the PDF with pdf.js; the PDF itself is exactly what the browser produced');
  return { summary, files };
}
